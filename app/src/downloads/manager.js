// Download queue on top of the documented Downloads API (enqueue / task.cancel / task.done /
// task.subscribe / task.snapshot). Native APIs injected.
//
// The native API has no pause call, so "pause" = task.cancel() while KEEPING the .part/.resume
// sidecars, and "resume" = enqueue again with resume:true. Whether bytes survive depends on the
// native layer ("resume depends on provider support and file identity"); if they do not, the
// file simply starts over. Downloads stop when the app exits, so on start any item that was
// active becomes "paused" and waits for the user.
import {PAGE_TEST_ID,isPageTestFile} from './page-test.js';
import {checkUrl} from '../catalog/schema.js';
import {djb2, filenameFromUrl, sanitizeFilename} from '../utils/format.js';
import {classifyDownloadError} from './download-response.js';
import {displayMetadata} from './presentation.js';

export const STATES = ['queued', 'active', 'paused', 'done', 'failed', 'canceled'];
const MAX_AUTO_RETRIES = 2;
const MiB=1024*1024;
// Native checkpoints retain complete ranges, not arbitrary progress.
// Persist the range size once per NEW job: changing it on an existing
// checkpoint would invalidate a compatible partial download.
// For unknown lengths keep the native default.
export function chooseRangeBytes(size) {
  if(!Number.isSafeInteger(size)||size<=0)return null;
  const min=size<=1024*MiB?2:8;
  return Math.min(256,Math.max(min,Math.ceil(size/(65536*MiB))))*MiB;
}

export function createDownloadManager({
  FileSystem, Downloads, dir, getSettings, now = Date.now,
  sleep = ms => new Promise(r => setTimeout(r, ms)), allowHttp = false,
}) {
  const path = `${dir}/downloads.json`;
  let items = [];
  const tasks = new Map();      // itemId -> native task
  const live = new Map();       // itemId -> latest snapshot
  const intent = new Map();     // itemId -> 'pause' | 'cancel' while cancelling
  const listeners = new Set();
  const elapsedClocks = new Map(); // active interval only; never counts time while app is closed
  let running = false;
  let counter = 0;

  const emit = () => { for (const l of listeners) { try { l(); } catch (e) { /* listener bugs must not stop downloads */ } } };

  function persist() {
    const tmp = `${path}.tmp`;
    FileSystem.writeFile(tmp, JSON.stringify(items), {sync: true});
    if (FileSystem.exists(path)) FileSystem.remove(path);
    FileSystem.rename(tmp, path);
  }
  const touch = () => { persist(); emit(); };
  const find = id => items.find(i => i.id === id);

  function elapsedAt(item, at=now()) {
    if (!Number.isFinite(item.elapsedMs) || item.elapsedMs<0) return null;
    const start=elapsedClocks.get(item.id);
    return item.elapsedMs+(typeof start==='number' && Number.isFinite(at)?Math.max(0,at-start):0);
  }
  function beginElapsedClock(item) {
    // Older rows have no reliable historical duration. Count new active
    // sessions, marking the result as partial instead of inventing history.
    if (!Number.isFinite(item.elapsedMs) || item.elapsedMs<0) {
      item.elapsedMs=0;
      item.elapsedPartial=true;
    }
    elapsedClocks.set(item.id,now());
  }
  function endElapsedClock(item) {
    if(!elapsedClocks.has(item.id))return;
    item.elapsedMs=elapsedAt(item);
    elapsedClocks.delete(item.id);
  }
  function checkpointElapsedClock(item) {
    const start=elapsedClocks.get(item.id);
    const at=now();
    if(typeof start!=='number' || at-start<15000)return;
    item.elapsedMs=elapsedAt(item,at);
    elapsedClocks.set(item.id,at);
    // Keep best-effort crash recovery bounded without writing per progress event.
    try {persist();} catch(e) { /* do not interrupt a native transfer */ }
  }

  function init() {
    FileSystem.mkdir(dir, {recursive: true});
    items = [];
    elapsedClocks.clear();
    try {
      if (FileSystem.exists(path)) {
        const saved = JSON.parse(FileSystem.readFile(path));
        if (Array.isArray(saved)) items = saved.filter(i => i && i.id && i.url && i.destination);
      }
    } catch (e) { items = []; }
    for (const i of items) if (i.state === 'active') i.state = 'paused';
    persist();
  }

  function uniqueDestination(dirPath, filename) {
    let candidate = `${dirPath}/${filename}`;
    const taken = p => FileSystem.exists(p) || FileSystem.exists(`${p}.part`) || items.some(i => i.destination === p && !['canceled', 'failed'].includes(i.state));
    if (!taken(candidate)) return candidate;
    const dot = filename.lastIndexOf('.');
    const base = dot > 0 ? filename.slice(0, dot) : filename;
    const ext = dot > 0 ? filename.slice(dot) : '';
    for (let n = 1; n < 1000; n++) {
      candidate = `${dirPath}/${base} (${n})${ext}`;
      if (!taken(candidate)) return candidate;
    }
    throw new Error('could not find a free file name');
  }

  // entry: catalog entry or {title, downloadUrl, checksum?, size?}; root: drive path; dirPath: target folder.
  function add(entry, dirPath) {
    const problem = checkUrl(entry.downloadUrl, {allowHttp});
    if (problem) throw new Error(problem);
    const key = entry.key || `url:${djb2(entry.downloadUrl)}`;
    const dup = items.find(i => i.key === key && ['queued', 'active', 'paused'].includes(i.state));
    if (dup) return dup;
    const filename = sanitizeFilename(entry.filename || filenameFromUrl(entry.downloadUrl));
    const item = {
      id: `d${now().toString(36)}${(counter++).toString(36)}`,
      key,
      title: entry.title || filename,
      ...displayMetadata(entry),
      elapsedMs:0,
      url: entry.downloadUrl,
      sourceLabel: entry.source || entry.sourceName || null,
      destination: uniqueDestination(dirPath, filename),
      sha256: entry.checksum || null,
      expectedBytes: entry.size || null,
      rangeBytes: chooseRangeBytes(entry.size),
      state: 'queued',
      error: null,
      retries: 0,
      received: 0,
      total: entry.size || null,
      addedAt: now(),
      finishedAt: null,
    };
    item.storageRoot = getSettings().downloadRoot || null;
    items.push(item);
    touch();
    pump();
    return item;
  }

  // All parts are planned and persisted together before starting any transfer.
  // A separate folder keeps exact volume names, even on a repeated download.
  function addBatch(plan, dirPath, root) {
    if (!plan || !Array.isArray(plan.files) || !plan.files.length) throw new Error('Empty package');
    const previous = items.filter(i => i.packageId === plan.id);
    if (previous.some(i => ['active','paused','queued'].includes(i.state))) {
      throw new Error('This package is already in the queue');
    }
    const names = new Set();
    for (const f of plan.files) {
      const problem = checkUrl(f.downloadUrl,{allowHttp: plan.demo === true && (plan.id===PAGE_TEST_ID ? isPageTestFile(f.downloadUrl) : plan.id==='nexus-demo' && /^http:\/\/127\.0\.0\.1:8766\//.test(f.downloadUrl))});
      if (problem || sanitizeFilename(f.filename) !== f.filename || names.has(f.filename.toLowerCase()) ||
          !Number.isSafeInteger(f.size) || f.size <= 0 || (f.checksum != null && f.checksum !== '' && (typeof f.checksum !== 'string' || !/^[a-f0-9]{64}$/i.test(f.checksum)))) {
        throw new Error('Invalid package part');
      }
      names.add(f.filename.toLowerCase());
    }
    const groupId = 'p'+now().toString(36)+(counter++).toString(36);
    let folder = dirPath+'/'+sanitizeFilename(plan.id)+'-'+groupId;
    while (FileSystem.exists(folder) || items.some(i=>i.destination.startsWith(folder+'/'))) folder += '-1';
    FileSystem.mkdir(folder,{recursive:true});
    const rows = plan.files.map((f,i)=>({
      id: 'd'+now().toString(36)+(counter++).toString(36),
      key: groupId+':'+i, title: plan.title+' ['+(i+1)+'/'+plan.files.length+']',
      ...displayMetadata(plan), elapsedMs:0,
      url:f.downloadUrl,destination:folder+'/'+f.filename,
      sha256:f.checksum ? f.checksum.toLowerCase() : null,expectedBytes:f.size,rangeBytes:chooseRangeBytes(f.size),state:'queued',error:null,
      retries:0,received:0,total:f.size,addedAt:now(),finishedAt:null,storageRoot:root,
      packageId:plan.id,packageGroup:groupId,packageTitle:plan.title,sourceLabel:plan.mirror.label,
      partNumber:i+1,partCount:plan.files.length
    }));
    items.push(...rows);
    try { touch(); } catch (e) { items = items.filter(i=>i.packageGroup!==groupId); throw e; }
    pump();
    return {folder, groupId, count:rows.length};
  }

  function removeSidecars(dest, {keepPartial = false} = {}) {
    const targets = keepPartial ? [] : [`${dest}.part`, `${dest}.resume`];
    for (const p of targets) { try { if (FileSystem.exists(p)) FileSystem.remove(p); } catch (e) { /* best effort */ } }
  }

  async function runItem(item) {
    const s = getSettings();
    item.state = 'active';
    item.error = null;
    beginElapsedClock(item);
    touch();
    let unsub = null;
    try {
      const opts = {
        url: item.url,
        destination: item.destination,
        connections: s.connections,
        adaptive: s.adaptive,
        resume: true,
        rejectHtml: true,
      };
      // Legacy saved jobs must keep their original native default.
      if(Number.isSafeInteger(item.rangeBytes)&&item.rangeBytes>=MiB&&item.rangeBytes<=256*MiB)opts.rangeBytes=item.rangeBytes;
      if (item.sha256) opts.sha256 = item.sha256;
      if (item.expectedBytes) opts.expectedBytes = item.expectedBytes;
      const root = item.storageRoot || s.downloadRoot;
      if (root) opts.storageRoot = root;
      if (item.packageGroup) {
        const usage = FileSystem.diskUsage(root);
        if (!usage || usage.free < Math.max(0,item.expectedBytes-item.received)) {
          throw new Error('Not enough free space for package part');
        }
      }
      const task = Downloads.enqueue(opts);
      tasks.set(item.id, task);
      unsub = task.subscribe(snap => {
        live.set(item.id, snap);
        if (snap && snap.total) item.total = snap.total;
        if (snap && typeof snap.written === 'number') item.received = snap.written;
        else if (snap && typeof snap.received === 'number') item.received = snap.received;
        checkpointElapsedClock(item);
        emit();
      });
      await task.done;
      endElapsedClock(item);
      item.state = 'done';
      item.finishedAt = now();
      if (item.total) item.received = item.total;
    } catch (e) {
      endElapsedClock(item);
      const why = intent.get(item.id);
      if (why === 'pause') {
        item.state = 'paused';
      } else if (why === 'cancel') {
        item.state = 'canceled';
        removeSidecars(item.destination);
      } else if (e && e.name === 'AbortError') {
        item.state = 'paused';
      } else {
        const failure = classifyDownloadError(e);
        item.error = failure.message;
        if (item.retries < MAX_AUTO_RETRIES && !failure.stopRetry) {
          item.retries++;
          item.state = 'queued';
          touch();
          await sleep(2000 * item.retries);
          // Aborted while waiting for the retry?
          if (item.state !== 'queued') { intent.delete(item.id); tasks.delete(item.id); live.delete(item.id); return; }
        } else {
          item.state = 'failed';
          // Hash mismatch / HTML error pages must not be resumed from bad data.
          if (failure.discardPartial) removeSidecars(item.destination);
        }
      }
    } finally {
      endElapsedClock(item);
      if (unsub) { try { unsub(); } catch (e) { /* ignore */ } }
      intent.delete(item.id);
      tasks.delete(item.id);
      live.delete(item.id);
    }
    touch();
  }

  // Native layer runs one task at a time, so the queue does too.
  async function pump() {
    if (running) return;
    running = true;
    try {
      for (;;) {
        const next = items.find(i => i.state === 'queued');
        if (!next) break;
        await runItem(next);
      }
    } finally {
      running = false;
    }
  }

  function pause(id) {
    const item = find(id);
    if (!item) return false;
    if (item.state === 'queued') { item.state = 'paused'; touch(); return true; }
    if (item.state !== 'active') return false;
    intent.set(id, 'pause');
    const t = tasks.get(id);
    if (t) t.cancel();
    return true;
  }

  function resume(id) {
    const item = find(id);
    if (!item || item.state !== 'paused') return false;
    item.state = 'queued';
    touch();
    pump();
    return true;
  }

  function cancel(id) {
    const item = find(id);
    if (!item) return false;
    if (item.state === 'active') {
      intent.set(id, 'cancel');
      const t = tasks.get(id);
      if (t) t.cancel();
      return true;
    }
    if (['queued', 'paused', 'failed'].includes(item.state)) {
      item.state = 'canceled';
      removeSidecars(item.destination);
      touch();
      return true;
    }
    return false;
  }

  function retry(id) {
    const item = find(id);
    if (!item || !['failed', 'canceled'].includes(item.state)) return false;
    // A canceled/failed item may have lost its target name to a newer file: pick a fresh one.
    if (FileSystem.exists(item.destination)) {
      if (item.packageGroup) { item.error = 'Part already exists; choose a fresh package folder'; touch(); return false; }
      const slash = item.destination.lastIndexOf('/');
      item.destination = uniqueDestination(item.destination.slice(0, slash), item.destination.slice(slash + 1));
    }
    item.state = 'queued';
    item.error = null;
    item.retries = 0;
    touch();
    pump();
    return true;
  }

  // Removes finished/failed/canceled rows from the list (never touches downloaded files).
  function clearFinished() {
    const activeGroups = new Set(items.filter(i=>i.packageGroup &&
      ['queued','active','paused','failed'].includes(i.state)).map(i=>i.packageGroup));
    items = items.filter(i => activeGroups.has(i.packageGroup) || !['done', 'failed', 'canceled'].includes(i.state));
    touch();
  }

  function view(item) {
    const snap = live.get(item.id);
    const total = (snap && snap.total) || item.total || null;
    const received = snap && typeof snap.written === 'number' ? snap.written : item.received;
    const speed = snap && item.state === 'active' ? snap.bytesPerSecond || 0 : 0;
    const eta = speed > 0 && total ? Math.max(0, (total - received) / speed) : null;
    const elapsedMs=elapsedAt(item);
    return {
      ...item,
      elapsedSeconds:elapsedMs===null?null:Math.floor(elapsedMs/1000),
      received,
      total,
      percent: total ? Math.min(100, (received / total) * 100) : null,
      speed,
      eta,
      connections: snap ? snap.connections : null,
      status: snap ? snap.status : null,
    };
  }

  return {
    init, add, addBatch, pause, resume, cancel, retry, clearFinished,
    list: () => items.map(view),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    isBusy: () => items.some(i => i.state === 'active'),
  };
}
