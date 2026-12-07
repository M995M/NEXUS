// Catalog format (schema 1) and validation. Pure functions, no native APIs.
//
// A catalog file is JSON:
// {
//   "schema": 1,
//   "name": "My catalog",
//   "updated": 1765000000000,
//   "categories": [{"id": "homebrew", "title": "Homebrew"}],   // optional
//   "entries": [{
//     "id": "example-001",            // required, [A-Za-z0-9._-]{1,64}, unique inside the file
//     "title": "Example",             // required, 1..120 chars
//     "downloadUrl": "https://...",   // required, https (http only for local-network addresses)
//     "description": "", "version": "1.0", "category": "homebrew",
//     "cover": "https://...jpg", "size": 123456789, "checksum": "<64 hex sha256>",
//     "source": "official", "updated": 1765000000000
//   }]
// }
// A bare array of entries is accepted too.

import {publicationTime} from './publication-date.js';

export const SCHEMA_VERSION = 1;
export const MAX_ENTRIES = 5000;
const MAX_PS4_METADATA = 12000;
export const MAX_URL = 2048;

export const DEFAULT_CATEGORIES = [
  {id: 'homebrew', title: 'Homebrew'},
  {id: 'tools', title: 'Tools'},
  {id: 'apps', title: 'Apps'},
  {id: 'opensource-games', title: 'Open-source games'},
  {id: 'public-domain', title: 'Public domain'},
  {id: 'other', title: 'Other'},
];

const ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const CAT_RE = /^[a-z0-9_-]{1,32}$/;
const SHA_RE = /^[0-9a-fA-F]{64}$/;
// scheme://host[:port][/path][?query]; no userinfo, no whitespace, no backslashes, no fragment.
const URL_RE = /^(https?):\/\/([^\/?#\s@\\]+)([\/?][^\s#]*)?$/i;

export function isPrivateHost(hostPort) {
  const host = String(hostPort).replace(/:\d+$/, '');
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

// Returns null when the URL is acceptable, otherwise a reason string.
export function checkUrl(url, {allowHttp = false} = {}) {
  if (typeof url !== 'string') return 'url must be a string';
  if (url.length > MAX_URL) return 'url is too long';
  const m = URL_RE.exec(url);
  if (!m) return 'url is not a plain http(s) address';
  if (m[1].toLowerCase() === 'http' && !allowHttp && !isPrivateHost(m[2])) {
    return 'plain http is only allowed for local network addresses';
  }
  return null;
}

function str(v, max) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

export function validateEntry(raw, opts = {}) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {errors: ['entry is not an object']};

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!ID_RE.test(id)) errors.push('id must be 1-64 characters of A-Z a-z 0-9 . _ -');

  const title = str(raw.title, 120);
  if (!title) errors.push('title is required');

  const metadataOnly = raw.metadataOnly === true;
  if (metadataOnly) {
    if (raw.downloadUrl != null) errors.push('metadata-only entry cannot contain a download URL');
  } else {
    const urlProblem = checkUrl(raw.downloadUrl, opts);
    if (urlProblem) errors.push(`downloadUrl: ${urlProblem}`);
  }

  let size = null;
  if (raw.size != null) {
    if (Number.isSafeInteger(raw.size) && raw.size >= 0) size = raw.size;
    else errors.push('size must be a non-negative integer (bytes) or null');
  }

  let checksum = null;
  if (raw.checksum != null) {
    if (typeof raw.checksum === 'string' && SHA_RE.test(raw.checksum)) checksum = raw.checksum.toLowerCase();
    else errors.push('checksum must be a 64-digit hex SHA-256 or null');
  }

  let category = 'other';
  if (raw.category != null) {
    const c = typeof raw.category === 'string' ? raw.category.trim().toLowerCase() : '';
    if (CAT_RE.test(c)) category = c;
    else errors.push('category must be 1-32 characters of a-z 0-9 _ -');
  }

  if (errors.length) return {errors};

  // Optional fields are cleaned instead of rejecting the whole entry.
  let cover = null;
  if (typeof raw.cover === 'string' && checkUrl(raw.cover, opts) === null) cover = raw.cover;

  let updated = null;
  if (Number.isSafeInteger(raw.updated) && raw.updated > 0) updated = raw.updated;

  return {
    entry: {
      id,
      title,
      description: str(raw.description, 2000),
      version: str(raw.version, 32),
      category,
      cover,
      size,
      source: str(raw.source, 64),
      downloadUrl: metadataOnly ? null : raw.downloadUrl,
      metadataOnly,
      checksum,
      updated,
      publishedAt: publicationTime(raw.publishedAt),
    },
  };
}

export function validateCategories(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const c of raw.slice(0, 64)) {
    if (!c || typeof c !== 'object') continue;
    const id = typeof c.id === 'string' ? c.id.trim().toLowerCase() : '';
    const title = str(c.title, 40);
    if (!CAT_RE.test(id) || !title || seen.has(id)) continue;
    seen.add(id);
    out.push({id, title});
  }
  return out;
}

// Returns {error} for an unusable file, otherwise {name, updated, categories, entries, rejected}.
export function validateCatalog(raw, opts = {}) {
  const obj = Array.isArray(raw) ? {entries: raw} : raw;
  if (!obj || typeof obj !== 'object') return {error: 'catalog is not a JSON object or array'};
  if (obj.schema != null && obj.schema !== SCHEMA_VERSION) return {error: `unsupported schema ${obj.schema}`};
  if (!Array.isArray(obj.entries)) return {error: 'catalog has no "entries" array'};
  if (obj.entries.length > MAX_ENTRIES && (obj.entries.length>MAX_PS4_METADATA ||
      obj.name!=='DLPSGames PS4' || !obj.entries.every(e=>e && e.category==='ps4' && e.metadataOnly===true && e.downloadUrl==null)))
    return {error: `too many entries (limit ${MAX_ENTRIES})`};

  const entries = [];
  const rejected = [];
  const ids = new Set();
  obj.entries.forEach((item, index) => {
    const r = validateEntry(item, opts);
    if (r.errors) { rejected.push({index, errors: r.errors}); return; }
    if (ids.has(r.entry.id)) { rejected.push({index, errors: ['duplicate id']}); return; }
    ids.add(r.entry.id);
    entries.push(r.entry);
  });
  return {
    name: str(obj.name, 80),
    updated: Number.isSafeInteger(obj.updated) ? obj.updated : null,
    categories: validateCategories(obj.categories),
    entries,
    rejected,
  };
}
