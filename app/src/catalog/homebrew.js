// NEXUS Homebrew source. Independent of existing catalog adapters and caches.
// Public API: https://github.com/darkxex/ps5-homebrew-catalog/blob/main/docs/api.md
import {sanitizeFilename} from '../utils/format.js';
const BASE='https://prosperostore.net/api/v1/';
export const HOMEBREW_SOURCE_ID='nexus-prospero-homebrew';
const ID=/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/;
const SHA=/^[a-f0-9]{64}$/i;
const MAX=3000;
const text=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const size=v=>Number.isSafeInteger(v)&&v>0?v:null;
// Embedded runtimes can expose a reduced Date API. Missing or invalid dates
// are optional metadata and must never fail the entire catalog refresh.
function date(v){
  if(typeof v!=='string'||!v)return null;
  try{
    const d=typeof Date.parse==='function'?Date.parse(v):new Date(v).getTime();
    return typeof d==='number'&&isFinite(d)?d:null;
  }catch(e){return null;}
}
function errorMessage(e){return String(e&&e.message||e);}
function stageError(stage,e){
  const message=stage+': '+errorMessage(e);
  console.log('[NEXUS Homebrew] '+message);
  if(e&&e.stack)console.log('[NEXUS Homebrew] '+String(e.stack));
  return new Error(message);
}
// Only clearly licensed developer release files; unknown licenses stay metadata-only.
const LICENSE=/^(?:0BSD|MIT|ISC|Zlib|Unlicense|CC0-1\.0|Apache-2\.0|BSD-[23]-Clause|(?:A?GPL|LGPL)-(?:2\.0|2\.1|3\.0)(?:-only|-or-later)?|MPL-2\.0)$/i;
const categories=[{id:'hb-games',title:'Homebrew games'},{id:'hb-apps',title:'Homebrew apps'},{id:'hb-tools',title:'Homebrew tools'}];
function icon(value,id){
  if(typeof value!=='string')return null;
  const prefix=BASE+'icons/'+id;
  if(!value.startsWith(prefix))return null;
  return /^(?:-256)?\.png(?:\?v=[a-f0-9]{1,64})?$/i.test(value.slice(prefix.length))?value:null;
}
function appId(a){return a&&text(a.id||a.titleid,96);}
export function mapHomebrewIndex(raw){
  if(!raw||![1,2,3].includes(raw.schema)||!Array.isArray(raw.apps)||raw.shared!=null&&!Array.isArray(raw.shared))throw new Error('Unsupported Homebrew index');
  const all=raw.apps.concat(raw.shared||[]);
  if(all.length>MAX)throw new Error('Homebrew index too large');
  const seen=new Set(),out=[];
  for(const a of all){
    const id=appId(a);
    if(!a||!ID.test(id)||seen.has(id)||a.status!=='available'||!text(a.name,120))continue;
    if(!['app','game','tool'].includes(a.kind))continue;
    seen.add(id);
    out.push({id,key:HOMEBREW_SOURCE_ID+':'+id,sourceId:HOMEBREW_SOURCE_ID,sourceName:'Homebrew',
      title:text(a.name,120),description:text(a.description,3000),author:text(a.author,120),
      version:text(a.version,64),owner:text(a.owner,100),category:a.kind==='game'?'hb-games':a.kind==='tool'?'hb-tools':'hb-apps',
      platform:'PS5',cover:icon(a.icon_small,id)||icon(a.icon,id),size:size(a.size),updated:date(a.updated),metadataOnly:true});
  }
  if(all.length&&!out.length&&all.some(a=>a&&a.status==='available'))throw new Error('No usable Homebrew entries');
  return out;
}
function releaseFile(a){
  if(!LICENSE.test(text(a.license,100))||!SHA.test(a.sha256||'')||!size(a.size))return null;
  if(!['zip','ffpkg','ffpfsc'].includes(a.format))return null;
  const repo=text(a.source_repo,500).replace(/\/$/,'');
  if(!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)||repo.includes('/../')||repo.endsWith('/..'))return null;
  const url=a.artifact_url;
  if(typeof url!=='string'||url.length>2048||!url.toLowerCase().startsWith(repo.toLowerCase()+'/releases/download/')||/[\s@\\?#]/.test(url))return null;
  const suffix=url.slice(repo.length+'/releases/download/'.length);
  const parts=suffix.split('/');
  if(parts.length<2||parts.some(p=>{try{const d=decodeURIComponent(p);return !d||d==='.'||d==='..'||/[\\/\x00-\x1f]/.test(d);}catch(e){return true;}}))return null;
  const filename=text(a.artifact_name,121);
  if(!filename||filename.length>120||sanitizeFilename(filename)!==filename||!filename.toLowerCase().endsWith('.'+a.format))return null;
  let basename;try{basename=decodeURIComponent(parts[parts.length-1]);}catch(e){return null;}
  if(basename!==filename)return null;
  return {downloadUrl:url,filename,checksum:a.sha256.toLowerCase(),size:a.size,metadataOnly:false,source:'GitHub Releases'};
}
export function mapHomebrewDetail(raw,entry){
  if(!raw||![1,2,3].includes(raw.schema)||appId(raw)!==entry.id||raw.status!=='available')throw new Error('Homebrew release is unavailable or changed');
  if(entry.owner && !String(raw.source_repo||'').toLowerCase().startsWith('https://github.com/'+entry.owner.toLowerCase()+'/'))throw new Error('Release publisher changed; sync the catalog again');
  const description=text(raw.description,4000)||entry.description;
  const cover=icon(raw.icon,entry.id)||entry.cover;
  const file=releaseFile(raw);
  const resolved={...entry,description,cover,version:text(raw.version,64)||entry.version,author:text(raw.author,120)||entry.author,
    license:text(raw.license,100),size:size(raw.size),internalOnly:raw.internalOnly===true,
    metadataOnly:true,downloadUrl:null,filename:null,checksum:null,...(file||{})};
  return {description,images:cover?[cover]:[],partial:false,entry:resolved};
}
async function readJson(Http,url){
  const kind=url===BASE+'index.json'?'index':'details';
  let response;
  try{
    if(!Http||typeof Http.request!=='function')throw new Error('Http.request is unavailable');
    response=await Http.request(url,{method:'GET',maxBytes:4*1024*1024});
  }catch(e){throw stageError('Homebrew '+kind+' HTTP',e);}
  if(!response||!response.ok)throw new Error('Homebrew '+kind+' HTTP '+(response&&response.status||'failed'));
  try{
    if(typeof response.json==='function')return await response.json();
    if(typeof response.body==='string')return JSON.parse(response.body);
    if(typeof response.text==='function')return JSON.parse(await response.text());
    throw new Error('HTTP response has no JSON or text reader');
  }catch(e){throw stageError('Homebrew '+kind+' JSON',e);}
}
export function withHomebrewRuntime(rt,{Http,FileSystem,now=Date.now}){
  const base=rt.catalog;
  const dir=FileSystem.dataDir+'/nexus';
  const path=dir+'/homebrew-index.json';
  let entries=[],cachedAt=null,status=null,enabled=true,syncing=false,detailPending=false;
  try{
    if(FileSystem.exists(path)){
      const saved=JSON.parse(FileSystem.readFile(path));
      enabled=saved.enabled!==false;
      if(saved.raw){entries=mapHomebrewIndex(saved.raw);cachedAt=saved.cachedAt||null;}
    }
  }catch(e){entries=[];cachedAt=null;}
  let lastRaw=null;
  try{if(cachedAt)lastRaw=JSON.parse(FileSystem.readFile(path)).raw;}catch(e){}
  function persist(){
    try{
      const tmp=path+'.tmp';
      FileSystem.writeFile(tmp,JSON.stringify({enabled,cachedAt,raw:lastRaw}),{sync:true});
      if(FileSystem.exists(path))FileSystem.remove(path);
      FileSystem.rename(tmp,path);
    }catch(e){console.log('[NEXUS Homebrew] unable to save cache');}
  }
  function isSyncing(){return syncing||detailPending||(typeof base.isSyncing==='function'&&base.isSyncing());}
  function sources(){return [...base.sources(),{id:HOMEBREW_SOURCE_ID,name:'Homebrew',url:BASE+'index.json',format:'prospero-homebrew',enabled,cachedAt,status}];}
  async function sync(id){
    if(isSyncing()||rt.downloads.isBusy())throw new Error('Wait for current network operation');
    if(id!=null&&id!==HOMEBREW_SOURCE_ID||!enabled){
      syncing=true;try{return id===HOMEBREW_SOURCE_ID?[]:await base.sync(id);}finally{syncing=false;}
    }
    syncing=true;
    let results=[];
    try{
      if(id==null)results=await base.sync();
      const raw=await readJson(Http,BASE+'index.json');
      let mapped;
      try{mapped=mapHomebrewIndex(raw);}catch(e){throw stageError('Homebrew index format',e);}
      entries=mapped;lastRaw=raw;cachedAt=now();persist();
      status={ok:true,at:cachedAt,count:entries.length,rejected:0,error:null,usingCache:false};
    }catch(e){status={ok:false,at:now(),count:entries.length,error:String(e.message||e),usingCache:cachedAt!=null};}
    finally{syncing=false;}
    return [...results,{id:HOMEBREW_SOURCE_ID,...status}];
  }
  async function loadHomebrewDetail(entry){
    if(!enabled||entry.sourceId!==HOMEBREW_SOURCE_ID||!ID.test(entry.id)||!entries.some(e=>e.id===entry.id))throw new Error('Homebrew entry unavailable');
    if(isSyncing()||rt.downloads.isBusy())throw new Error('Network busy; try again');
    detailPending=true;
    try{
      const raw=await readJson(Http,BASE+'apps/'+encodeURIComponent(entry.id)+'.json');
      try{return mapHomebrewDetail(raw,entry);}catch(e){throw stageError('Homebrew details format',e);}
    }finally{detailPending=false;}
  }
  function search(opts={}){
    const tokens=String(opts.query||'').toLowerCase().split(/\s+/).filter(Boolean);
    const own=enabled?entries.filter(e=>(!opts.category||e.category===opts.category)&&tokens.every(t=>(e.title+' '+e.description+' '+e.author+' '+e.category+' Homebrew').toLowerCase().includes(t))):[];
    const rows=[...base.search(opts),...own];
    return rows.sort(opts.sort==='size'?(a,b)=>(b.size||0)-(a.size||0):opts.sort==='updated'?(a,b)=>(b.updated||0)-(a.updated||0):(a,b)=>a.title.localeCompare(b.title));
  }
  const catalog={...base,sources,sync,isSyncing,search,loadHomebrewDetail,
    entries:()=>[...base.entries(),...(enabled?entries:[])],
    categories:()=>[...base.categories(),...categories.filter(c=>!base.categories().some(b=>b.id===c.id))],
    setEnabled(id,value){if(id!==HOMEBREW_SOURCE_ID)return base.setEnabled(id,value);enabled=!!value;persist();return true;},
  };
  return {...rt,catalog};
}
