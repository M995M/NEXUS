// Generic direct-file transport for authorized downloads. Provider labels
// select independently supplied final file offers; they do not imply a
// provider-specific share-page resolver, API account or access bypass.
import {checkUrl} from '../catalog/schema.js';
import {sanitizeFilename,filenameFromUrl,djb2} from '../utils/format.js';
import {FILEHOST_LINKS} from './filehosts.config.js';

export const FILEHOSTS = Object.freeze([
  {id:'akirabox',label:'AkiraBox / Akia'},
  {id:'rootz',label:'Rootz'},
  {id:'data',label:'Data'},
  {id:'vikingfile',label:'VikingFile / Viki'},
  {id:'mediafire',label:'MediaFire'},
  {id:'1file',label:'1File'},
  {id:'gofile',label:'GoFile'},
  {id:'mirror',label:'Mirror'},
  {id:'dith',label:'Dith'},
  {id:'lets',label:'Lets'},
  {id:'buzz',label:'Buzz'}
]);
const HASH=/^[a-f0-9]{64}$/i;
const badName=/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)|\.(?:part|resume|html?|php|aspx?)$/i;
const official={id:'official-test',label:'Official HTTPS test'};
const testFile=Object.freeze({
  url:'https://downloads.scummvm.org/frs/extras/Dreamweb/dreamweb-uk-1.1.zip',
  filename:'dreamweb-uk-1.1.zip',
  size:10198532
});

export function validateFilehostLink(raw) {
  if(!raw || typeof raw.url!=='string') throw new Error('Provide an authorized direct HTTPS file link');
  const url=raw.url.trim();
  if(!/^https:\/\//i.test(url)||checkUrl(url)||/[\x00-\x20\x7f\\]/.test(url)) throw new Error('A direct HTTPS URL is required');
  // Do not transform share/landing pages into file links. Known containers &
  // article pages are refused. Native rejectHtml handles unknown landing pages.
  const m=/^https:\/\/([^/?#]+)([^?#]*)/i.exec(url);
  if(!m) throw new Error('Invalid HTTPS URL');
  const host=m[1].toLowerCase().replace(/:\d+$/,'');
  const path=m[2];
  if(!/^[a-z0-9.-]+$/.test(host)||!host.includes('.')||/^[0-9.]+$/.test(host)) throw new Error('A public HTTPS provider is required');
  if (/(^|\.)dlpsgames?\.(com|net|org)$/.test(host) ||
      /(^|\.)filecrypt\.[a-z.]+$/.test(host) ||
      /(^|\.)mediafire\.com$/.test(host) && /^\/(?:file|folder|view)(?:\/|$)/i.test(path) ||
      /(^|\.)buzzheavier\.com$/.test(host) && /^\/f(?:\/|$)/i.test(path) ||
      /(^|\.)gofile\.io$/.test(host) && /^\/d(?:\/|$)/i.test(path) ||
      /\.(?:html?|php|aspx?)$/i.test(path)) throw new Error('This is a page/container, not a direct file offer');
  const filename=typeof raw.filename==='string'?raw.filename.trim():filenameFromUrl(url);
  if(!filename || filename.length>120 || sanitizeFilename(filename)!==filename || badName.test(filename) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._ ()-]*$/.test(filename)) throw new Error('Enter a safe file name (for example test.zip)');
  const size=raw.size==null||raw.size===''?null:raw.size;
  if(size!==null && (!Number.isSafeInteger(size)||size<=0)) throw new Error('Size must be a positive integer in bytes');
  const checksum=raw.checksum==null||raw.checksum===''?null:raw.checksum;
  if(checksum!==null&&(typeof checksum!=='string'||!HASH.test(checksum)))throw new Error('Invalid optional SHA-256');
  return {url,filename,size,checksum:checksum?checksum.toLowerCase():null};
}
export function buildFilehostOption(provider,raw) {
  const base={id:'filehost-'+provider.id,providerId:provider.id,resource:provider.label,edition:'Direct HTTPS file', editable:provider.id!==official.id};
  if(!raw)return {...base,names:['No direct link configured'],size:null,unavailable:true,note:'Use Set direct link or filehosts.config.js for a file you may download.'};
  try {
    const f=validateFilehostLink(raw);
    return {...base,names:[f.filename],size:f.size,
      entry:{key:'filehost:'+provider.id+':'+djb2(f.url+'|'+f.filename),title:f.filename,filename:f.filename,
        source:provider.label,sourceName:provider.label,downloadUrl:f.url,size:f.size,checksum:f.checksum,metadataOnly:false},
      note:(provider.id===official.id?'Original DreamWeb DOS freeware archive; not a PS4/PS5 PKG. ':'')+
        (f.checksum?'SHA-256 supplied.':'No SHA-256 supplied; file integrity will not be hash-verified.')+
        (f.size===null?' Size will be reported by the server.':'')
    };
  } catch(e) { return {...base,names:['Invalid direct link'],size:null,unavailable:true,note:e.message||String(e)}; }
}
export function filehostOptions(overrides={}) {
  return [buildFilehostOption(official,testFile),...FILEHOSTS.map(p=>buildFilehostOption(p,
    Object.prototype.hasOwnProperty.call(overrides,p.id)?overrides[p.id]:FILEHOST_LINKS[p.id]))];
}
export function filehostDraft(providerId,overrides={}) {
  return Object.prototype.hasOwnProperty.call(overrides,providerId)?overrides[providerId]:FILEHOST_LINKS[providerId];
}
