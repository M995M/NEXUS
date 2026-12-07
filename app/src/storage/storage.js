// Drive discovery and safe-path helpers. Native APIs injected.
import {sanitizeFilename} from '../utils/format.js';
import {displayDownloadPath,isDownloadRoot} from './destination.js';

const MIN_FREE = 1024 * 1024 * 1024; // drives with less than 1 GiB free are never offered
const BLOCKED_EXACT = new Set(['/', '/system', '/system_ex']);
const BLOCKED_PREFIX = ['/dev', '/proc', '/app0', '/preinst', '/temp0'];

export function createStorage({FileSystem, now = Date.now}) {
  const verified = new Map(); // path -> {ok, error}

  function isCandidate(path) {
    if (BLOCKED_EXACT.has(path)) return false;
    return !BLOCKED_PREFIX.some(p => path === p || path.startsWith(`${p}/`));
  }

  // Lists mounted filesystems with free space. "usable" means a plausible download target;
  // it is NOT proof that writing works: call verifyWritable() before the first download.
  function listDrives() {
    const out = [];
    const seen = new Set();
    for (const m of FileSystem.mounts()) {
      if (!m || typeof m.path !== 'string' || seen.has(m.path)) continue;
      seen.add(m.path);
      let usage;
      try { usage = FileSystem.diskUsage(m.path); } catch (e) { continue; }
      if (!usage || !(usage.total > 0)) continue;
      out.push({
        path: m.path,
        type: m.type,
        device: m.device,
        total: usage.total,
        free: usage.free,
        kind: m.path === '/data' || m.path === '/user' ? 'internal' : 'other',
        usable: isCandidate(m.path) && usage.free >= MIN_FREE,
      });
    }
    return out;
  }

  // Creates, renames, reads back and removes a tiny file below <path>/homebrew. Result is cached per session.
  function verifyWritable(path, {force = false} = {}) {
    if (!force && verified.has(path)) return verified.get(path);
    let result;
    try {
      if (!isDownloadRoot(path) || !listDrives().some(d=>d.path===path && d.usable)) throw new Error('Destination mount unavailable');
      const dir = displayDownloadPath(path);
      FileSystem.mkdir(dir, {recursive: true});
      const a = `${dir}/.write-test-${now().toString(36)}.a`;
      const b = `${a}.b`;
      const text = `nexus ${now()}`;
      FileSystem.writeFile(a, text, {sync: true});
      FileSystem.rename(a, b);
      const back = FileSystem.readFile(b);
      FileSystem.remove(b);
      if (back !== text) throw new Error('read-back mismatch');
      result = {ok: true, error: null};
    } catch (e) {
      result = {ok: false, error: e && e.message ? e.message : String(e)};
    }
    verified.set(path, result);
    return result;
  }

  function downloadDir(root, folder = '') {
    if (!isDownloadRoot(root) || !listDrives().some(d=>d.path===root && d.usable)) throw new Error('Destination mount unavailable');
    const dir = displayDownloadPath(root, folder);
    FileSystem.mkdir(dir, {recursive: true});
    return dir;
  }

  // Free space check with a safety margin; unknown sizes only need MIN_FREE.
  function hasSpace(root, bytes, margin = 1.1) {
    const {free} = FileSystem.diskUsage(root);
    const need = bytes && bytes > 0 ? Math.ceil(bytes * margin) : MIN_FREE;
    return {ok: free >= need, free, need};
  }

  function safeJoin(dir, filename) {
    return `${dir}/${sanitizeFilename(filename)}`;
  }

  return {listDrives, verifyWritable, downloadDir, hasSpace, safeJoin, isCandidate};
}
