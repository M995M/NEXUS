// Catalog sources, sync and local cache. Native APIs are injected, so this runs in Node tests too.
import {checkUrl, validateCatalog, DEFAULT_CATEGORIES} from './schema.js';
import {djb2} from '../utils/format.js';
import {fetchWordPressMetadata} from './wordpress.js';

const MAX_SOURCES = 8;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_CACHE_BYTES = 8 * 1024 * 1024;

export function createCatalog({FileSystem, Http, dir, now = Date.now, allowHttp = false}) {
  const sourcesPath = `${dir}/sources.json`;
  const cacheDir = `${dir}/cache`;
  let sources = [];
  let syncing = false;
  const caches = new Map(); // sourceId -> {fetchedAt, name, categories, entries, rejected}
  const status = new Map(); // sourceId -> {ok, at, count, rejected, error, usingCache}
  const opts = () => ({allowHttp});

  function readJson(path) {
    try {
      if (!FileSystem.exists(path)) return null;
      return JSON.parse(FileSystem.readFile(path));
    } catch (e) {
      return null;
    }
  }

  // Write to a temporary name first so a crash never leaves a half-written file under the real name.
  function writeJson(path, value) {
    const tmp = `${path}.tmp`;
    FileSystem.writeFile(tmp, JSON.stringify(value), {sync: true});
    if (FileSystem.exists(path)) FileSystem.remove(path);
    FileSystem.rename(tmp, path);
  }

  const cachePath = id => `${cacheDir}/${id}.json`;

  function init() {
    FileSystem.mkdir(cacheDir, {recursive: true});
    const saved = readJson(sourcesPath);
    sources = Array.isArray(saved) ? saved.filter(s => s && s.id && checkUrl(s.url, opts()) === null).slice(0, MAX_SOURCES) : [];
    caches.clear();
    for (const s of sources) {
      const c = readJson(cachePath(s.id));
      if (c && Array.isArray(c.entries)) caches.set(s.id, c);
    }
  }

  function addSource({name, url, format, category, replaceUrl}) {
    const problem = checkUrl(url, opts());
    if (problem) throw new Error(problem);
    // Explicit migration from a previous configured feed; keep its saved cache.
    if (format === 'wordpress-metadata' && typeof replaceUrl === 'string') {
      const prior = sources.find(s => s.name === name && s.url === replaceUrl);
      const target = sources.find(s => s.url === url);
      if (target && target.name !== name) throw new Error('Configured URL already belongs to another source');
      if (prior || (target && (target.format !== format || target.category !== category))) {
        const updated = {...(target || prior), name, url, format, category: category || 'other', enabled: true};
        const next = sources.map(s => {
          if (target && prior && target.id !== prior.id && s.id === prior.id)
            return {...s, name: name + ' (preview)', enabled: false};
          if (s.id === updated.id) return updated;
          return s;
        });
        writeJson(sourcesPath, next);
        sources = next;
        return updated;
      }
    }
    const existing = sources.find(s => s.url === url);
    if (existing && existing.name === name && format === 'wordpress-metadata' &&
        (existing.format !== format || existing.category !== (category || 'other'))) {
      const updated = {...existing, format, category: category || 'other'};
      const next = sources.map(s => s.id === existing.id ? updated : s);
      writeJson(sourcesPath, next);
      sources = next;
      return updated;
    }
    if (sources.length >= MAX_SOURCES) throw new Error(`at most ${MAX_SOURCES} sources`);
    if (sources.some(s => s.url === url)) throw new Error('this source is already added');
    const source = {
      id: `s${djb2(url)}`,
      name: (typeof name === 'string' && name.trim() ? name.trim() : url).slice(0, 60),
      url,
      enabled: true,
      ...(format === 'wordpress-metadata' ? {format, category: category || 'other'} : {}),
    };
    sources.push(source);
    writeJson(sourcesPath, sources);
    return source;
  }

  function removeSource(id) {
    const before = sources.length;
    sources = sources.filter(s => s.id !== id);
    if (sources.length === before) return false;
    writeJson(sourcesPath, sources);
    caches.delete(id);
    status.delete(id);
    try { if (FileSystem.exists(cachePath(id))) FileSystem.remove(cachePath(id)); } catch (e) { /* ignore */ }
    return true;
  }

  function setEnabled(id, enabled) {
    const s = sources.find(x => x.id === id);
    if (!s) return false;
    s.enabled = !!enabled;
    writeJson(sourcesPath, sources);
    return true;
  }

  async function syncOne(source) {
    try {
      let raw;
      if (source.format === 'wordpress-metadata') {
        raw = await fetchWordPressMetadata(Http, source);
      } else {
        const res = await Http.request(source.url, {method: 'GET', maxBytes: MAX_BYTES});
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        raw = await res.json();
      }
      const parsed = validateCatalog(raw, opts());
      if (parsed.error) throw new Error(parsed.error);
      const cache = {
        fetchedAt: now(),
        name: parsed.name,
        categories: parsed.categories,
        entries: parsed.entries,
        rejected: parsed.rejected.length,
      };
      // Avoid replacing a valid cache with a file too large for the native reader.
      let bytes = 0;
      for (const ch of JSON.stringify(cache)) {
        const n = ch.codePointAt(0);
        bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
        if (bytes >= MAX_CACHE_BYTES) throw new Error('Catalog cache exceeds safe size');
      }
      writeJson(cachePath(source.id), cache);
      caches.set(source.id, cache);
      status.set(source.id, {ok: true, at: cache.fetchedAt, count: cache.entries.length, rejected: cache.rejected, error: null, usingCache: false});
    } catch (e) {
      // A failed sync never throws away the last good cache: offline mode keeps working.
      status.set(source.id, {
        ok: false,
        at: now(),
        count: caches.has(source.id) ? caches.get(source.id).entries.length : 0,
        rejected: 0,
        error: e && e.message ? e.message : String(e),
        usingCache: caches.has(source.id),
      });
    }
    return {id: source.id, ...status.get(source.id)};
  }

  // Sources are fetched one after another: on the console a large download blocks Http.request,
  // so callers should sync before queuing downloads or between them.
  async function sync(id) {
    if (syncing) throw new Error('Catalog sync already running');
    syncing = true;
    try {
      const targets = sources.filter(s => s.enabled && (id == null || s.id === id));
      const results = [];
      for (const s of targets) results.push(await syncOne(s));
      return results;
    } finally { syncing = false; }
  }

  function entries() {
    const out = [];
    for (const s of sources) {
      if (!s.enabled) continue;
      const c = caches.get(s.id);
      if (!c) continue;
      for (const e of c.entries) out.push({...e, sourceId: s.id, sourceName: s.name, key: `${s.id}:${e.id}`});
    }
    return out;
  }

  function categories() {
    const map = new Map(DEFAULT_CATEGORIES.map(c => [c.id, c.title]));
    for (const s of sources) {
      const c = s.enabled ? caches.get(s.id) : null;
      if (c && Array.isArray(c.categories)) for (const k of c.categories) map.set(k.id, k.title);
    }
    for (const e of entries()) if (!map.has(e.category)) map.set(e.category, e.category);
    return [...map].map(([id, title]) => ({id, title}));
  }

  function search({query = '', category = null, sort = 'title'} = {}) {
    const tokens = String(query).toLowerCase().split(/\s+/).filter(Boolean);
    let list = entries().filter(e => {
      if (category && e.category !== category) return false;
      const hay = `${e.title} ${e.description} ${e.category} ${e.sourceName}`.toLowerCase();
      return tokens.every(t => hay.includes(t));
    });
    const by = {
      title: (a, b) => a.title.localeCompare(b.title),
      size: (a, b) => (b.size || 0) - (a.size || 0),
      updated: (a, b) => (b.updated || 0) - (a.updated || 0),
    }[sort] || ((a, b) => a.title.localeCompare(b.title));
    list = list.sort(by);
    return list;
  }

  return {
    init, addSource, removeSource, setEnabled, sync, entries, categories, search,
    isSyncing: () => syncing,
    sources: () => sources.map(s => ({...s, status: status.get(s.id) || null, cachedAt: caches.has(s.id) ? caches.get(s.id).fetchedAt : null})),
  };
}
