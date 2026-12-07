// Small pure helpers shared by core and UI. No native APIs here.

export function fmtBytes(n) {
  if (n == null || !isFinite(n)) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
}

export function fmtSpeed(bps) {
  if (!bps || !isFinite(bps) || bps < 0) return '0.0 MB/s';
  return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function fmtEta(seconds) {
  if (seconds == null || !isFinite(seconds) || seconds < 0) return '--';
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Makes a safe single path component from untrusted text (catalog titles, URLs).
export function sanitizeFilename(name, fallback = 'download.bin') {
  let s = String(name == null ? '' : name);
  s = s.replace(/[\u0000-\u001f\u007f]/g, '');
  s = s.replace(/[\\/]+/g, '_');
  s = s.replace(/[^A-Za-z0-9._ ()\-]/g, '_');
  s = s.replace(/^[.\s]+/, '').replace(/[\s.]+$/, '');
  if (s.length > 120) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 10 ? s.slice(dot) : '';
    s = s.slice(0, 120 - ext.length) + ext;
  }
  return s || fallback;
}

export function filenameFromUrl(url, fallback = 'download.bin') {
  const m = /^https?:\/\/[^\/?#]+([^?#]*)/i.exec(String(url));
  const path = m ? m[1] : '';
  const last = path.split('/').filter(Boolean).pop() || '';
  let decoded = last;
  try { decoded = decodeURIComponent(last); } catch (e) { /* keep raw */ }
  return sanitizeFilename(decoded, fallback);
}

export function djb2(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(16);
}
