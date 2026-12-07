// Package planner, independent of the catalog metadata adapter.
import {checkUrl} from '../catalog/schema.js';
import {sanitizeFilename} from '../utils/format.js';
import {normalizeDownloadFolder,isDownloadRoot} from '../storage/destination.js';
import {PAGE_TEST_ID,isPageTestFile} from './page-test.js';
import {DEMO_PACKAGE} from './demo-package.js';
import {AUTHORIZED_PACKAGES} from './authorized-packages.js';
const ID = /^[A-Za-z0-9_-]{1,48}$/;
const HASH = /^[a-fA-F0-9]{64}$/;
const MAX_PARTS = 128;
function assert(ok, message) { if (!ok) throw new Error(message); }
export function validatePackage(raw, {demo = false} = {}) {
  assert(raw && typeof raw.id === 'string' && ID.test(raw.id) && typeof raw.title === 'string' && raw.title.length <= 120 && raw.title.trim(), 'Invalid package identity');
  assert(typeof raw.license === 'string' && raw.license.trim(), 'Package needs documented distribution rights');
  assert(Array.isArray(raw.parts) && raw.parts.length > 0 && raw.parts.length <= MAX_PARTS, 'Invalid package files');
  assert(Array.isArray(raw.mirrors) && raw.mirrors.length > 0 && raw.mirrors.length <= 12, 'Invalid mirrors');
  const names = new Set(), ids = new Set();
  let total = 0;
  for (const p of raw.parts) {
    assert(p && typeof p.filename === 'string' && p.filename.length <= 120 &&
      /^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(p.filename) && sanitizeFilename(p.filename) === p.filename &&
      !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p.filename) &&
      !/\.(?:part|resume)$/i.test(p.filename) && !names.has(p.filename.toLowerCase()), 'Invalid or duplicate part name');
    names.add(p.filename.toLowerCase());
    assert(Number.isSafeInteger(p.size) && p.size > 0, 'Part size is required');
    assert(p.checksum == null || p.checksum === '' || (typeof p.checksum === 'string' && HASH.test(p.checksum)), 'Invalid optional SHA-256');
    total += p.size;
  }
  assert(Number.isSafeInteger(total), 'Package too large');
  for (const m of raw.mirrors) {
    assert(m && typeof m.id === 'string' && ID.test(m.id) && !ids.has(m.id) && typeof m.label === 'string' && m.label.trim() && m.label.length <= 80, 'Invalid mirror identity');
    ids.add(m.id);
    assert(Array.isArray(m.urls) && m.urls.length === raw.parts.length, 'Mirror must contain every part');
    assert(new Set(m.urls).size === m.urls.length, 'Duplicate part URLs');
    for (const url of m.urls) {
      assert(typeof url === 'string', 'Invalid file URL');
      const allowedDemo = demo && (raw.id===PAGE_TEST_ID ? isPageTestFile(url) : raw.id===DEMO_PACKAGE.id && /^http:\/\/127\.0\.0\.1:8766\//.test(url));
      assert((allowedDemo || /^https:\/\//i.test(url)) && !checkUrl(url,{allowHttp:allowedDemo}), 'A direct HTTPS file URL is required');
    }
  }
  return {...raw, total, demo};
}
export function packageLibrary() {
  const valid = [validatePackage(DEMO_PACKAGE,{demo:true})], errors=[];
  for (const raw of AUTHORIZED_PACKAGES) {
    try {
      const p=validatePackage(raw);
      assert(!valid.some(x=>x.id===p.id),'Duplicate package ID');
      valid.push(p);
    } catch (e) { errors.push(String(e.message || e)); }
  }
  return {valid,errors};
}
// A provider adapter resolves an already authorized file offer. No scraping,
// access bypass or host-specific extraction. Future official API adapters can
// implement the same contract with appropriate authentication.
const adapters = {
  direct: (pkg, mirror) => pkg.parts.map((p,i)=>({...p, downloadUrl:mirror.urls[i]})),
};
export function planPackage(raw, mirrorId, opts={}) {
  const pkg=validatePackage(raw,opts);
  const mirror=pkg.mirrors.find(m=>m.id===mirrorId);
  assert(mirror,'Choose a mirror');
  return {...pkg, mirror, files:adapters.direct(pkg,mirror)};
}
function prepareDestination(rt, bytes, folder) {
  const sub = normalizeDownloadFolder(folder);
  const root=rt.settings.get().downloadRoot;
  assert(isDownloadRoot(root),'Choose a homebrew destination');
  assert(!rt.catalog.isSyncing(), 'Wait for catalog sync to finish');
  assert(rt.storage.listDrives().some(d=>d.path===root && d.usable),'Selected drive is unavailable');
  const writable=rt.storage.verifyWritable(root,{force:true});
  assert(writable.ok,'Selected drive is not writable: '+(writable.error||'unknown error'));
  const reserved=rt.downloads.list().filter(i=>['queued','active','paused'].includes(i.state) &&
    (i.storageRoot===root || (!i.storageRoot && (String(i.destination||'').startsWith(root+'/homebrew/') || String(i.destination||'').startsWith(root+'/nexus/downloads/')))))
    .reduce((n,i)=>n+Math.max(0,(i.expectedBytes||i.total||1024**3)-(i.received||0)),0);
  const size=Number.isSafeInteger(bytes) && bytes>0 ? bytes : 1024**3;
  const need=size+reserved;
  assert(Number.isSafeInteger(need),'Queue size exceeds safe limit');
  assert(rt.storage.hasSpace(root,need).ok,'Not enough free space for queued files');
  return {root,dir:rt.storage.downloadDir(root,sub)};
}
export function enqueuePackage(rt, raw, mirrorId, folder='') {
  const plan=planPackage(raw,mirrorId,{demo:raw.demo===true && (raw.id===DEMO_PACKAGE.id || raw.id===PAGE_TEST_ID)});
  const target=prepareDestination(rt,plan.total,folder);
  return rt.downloads.addBatch(plan,target.dir,target.root);
}
// Same existing direct-file catalog semantics, with an explicit destination.
// Never use a metadata page or an unverified listing as a downloadable URL.
export function enqueueDirectFile(rt,entry,folder='') {
  assert(entry && !entry.metadataOnly && entry.downloadUrl,'No direct file available');
  const target=prepareDestination(rt,entry.size,folder);
  return rt.downloads.add(entry,target.dir);
}

// Associate reviewed packages with an existing downloadable catalog record.
// Never infer file rights or source bindings from title or page metadata.
export function packagesForEntry(entry) {
  if (!entry || entry.metadataOnly || !entry.downloadUrl || typeof entry.key !== 'string') return [];
  return packageLibrary().valid.filter(p=>!p.demo && p.catalogKey === entry.key);
}
export function demoPackage() {
  return validatePackage(DEMO_PACKAGE,{demo:true});
}
