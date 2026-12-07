// Download a checked Homebrew or DreamWeb freeware release into the desktop sandbox. No PS5 paths
// are created or persisted as desktop settings; the normal queue is reused.
import {HOMEBREW_SOURCE_ID} from '../catalog/homebrew.js';
import {isVerifiedDreamwebFile} from './dreamweb.js';
import {validateFilehostLink} from './filehosts.js';
import {displayMetadata} from './presentation.js';

function getRoot(apis) {
  const root=apis?.FileSystem?.dataDir;
  if(apis?.Platform?.OS!=='desktop' || typeof root!=='string' || !root.startsWith('/') ||
      root==='/' || root.endsWith('/') || /[\\\x00-\x1f]/.test(root) ||
      root.split('/').slice(1).some(p=>!p||p==='.'||p==='..')) return null;
  return root;
}
function checkedFile(entry) {
  // A resolved developer artifact or the same reviewed mirror. Listing
  // metadata and unrestricted arbitrary URLs never become preview downloads.
  if(!entry || (entry.sourceId!==HOMEBREW_SOURCE_ID && !isVerifiedDreamwebFile(entry)) || entry.metadataOnly ||
      !/^[a-f0-9]{64}$/i.test(entry.checksum||'') ||
      !Number.isSafeInteger(entry.size) || entry.size<=0 ||
      typeof entry.filename!=='string' || !entry.filename) return null;
  try {
    const f=validateFilehostLink({url:entry.downloadUrl,filename:entry.filename,size:entry.size,checksum:entry.checksum});
    return {...f,downloadUrl:f.url};
  } catch(_) { return null; }
}
export function desktopPreviewTarget(apis,entry) {
  const root=getRoot(apis);
  const f=root?checkedFile(entry):null;
  if(!root || !f)return null;
  let free=0,usable=false;
  try {
    const usage=apis.FileSystem.diskUsage(root);
    free=usage && Number.isFinite(usage.free) ? Math.max(0,usage.free):0;
    usable=free>=Math.ceil(f.size*1.1);
  } catch(_) {}
  return {root,dir:root+'/nexus/preview-downloads',label:'Ubuntu preview',free,usable};
}
export function queueDesktopPreview(rt,apis,entry) {
  const f=checkedFile(entry);
  const target=desktopPreviewTarget(apis,entry);
  if(!f || !target)throw new Error('Desktop preview requires a checked Homebrew or original DreamWeb freeware release');
  if(rt.catalog.isSyncing())throw new Error('Wait for catalog sync to finish');
  const reserved=rt.downloads.list().filter(i=>i.storageRoot===target.root &&
    ['active','paused','queued'].includes(i.state))
    .reduce((n,i)=>n+Math.max(0,(i.expectedBytes||i.total||1024**3)-(i.received||0)),0);
  const need=Math.ceil((f.size+reserved)*1.1);
  if(!target.usable || !Number.isSafeInteger(need) || target.free<need)throw new Error('Not enough preview storage');
  // Same native verified transport as the earlier local preview test. Each
  // run gets its own folder; existing PS5 queue entries/settings are intact.
  apis.FileSystem.mkdir(target.dir,{recursive:true});
  const label=String(entry.source||entry.sourceName||'Homebrew').slice(0,80);
  const plan={id:'preview-'+f.checksum.slice(0,24),title:entry.title||f.filename,...displayMetadata(entry),
    mirror:{label},files:[{downloadUrl:f.url,filename:f.filename,size:f.size,checksum:f.checksum}]};
  return rt.downloads.addBatch(plan,target.dir,target.root);
}
