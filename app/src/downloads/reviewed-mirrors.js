// Optional mirrors of the exact authorized release bytes. No page extraction.
import {FILEHOSTS, validateFilehostLink} from './filehosts.js';
import {REVIEWED_MIRRORS} from './reviewed-mirrors.config.js';
import {HOMEBREW_SOURCE_ID} from '../catalog/homebrew.js';

const SHA=/^[a-f0-9]{64}$/i;
const DREAMWEB_URL='https://downloads.scummvm.org/frs/extras/Dreamweb/dreamweb-uk-1.1.zip';
function isApprovedFile(e) {
  return !!e && !e.metadataOnly && SHA.test(e.checksum||'') &&
    Number.isSafeInteger(e.size) && e.size>0 && typeof e.filename==='string' &&
    ((e.sourceId===HOMEBREW_SOURCE_ID && e.source==='GitHub Releases') ||
      (e.downloadUrl===DREAMWEB_URL && e.checksum==='0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3'));
}
// Generic mirror records retain their existing provider ID and URL.
function resourceLabel(provider, url) {
  if (provider.id!=='mirror') return provider.label;
  const match=/^https:\/\/([^/?#]+)/i.exec(url);
  if (!match) return provider.label;
  const host=match[1].toLowerCase().replace(/:\d+$/,'').replace(/\.$/,'');
  if (/(^|\.)dropbox\.com$/.test(host) || /(^|\.)dropboxusercontent\.com$/.test(host)) return 'Dropbox';
  return host.replace(/^www\./,'').slice(0,80) || provider.label;
}
export function mirrorOptions(options, records=REVIEWED_MIRRORS, now=Date.now()) {
  const out=[],seen=new Set();
  for(const opt of options) {
    const e=opt.entry;
    if(!isApprovedFile(e))continue;
    for(const row of records) {
      if(!row || row.checksum!==e.checksum.toLowerCase() || row.filename!==e.filename || row.size!==e.size)continue;
      const provider=FILEHOSTS.find(p=>p.id===row.provider);
      if(!provider || seen.has(provider.id+':'+row.checksum))continue;
      const expiry=row.expiresAt;
      if(expiry!=null && (!Number.isSafeInteger(expiry)||expiry<=0))continue;
      try {
        const f=validateFilehostLink(row);
        if(f.url===e.downloadUrl)continue;
        // For GoFile accept only the provider's documented direct-link format.
        if(provider.id==='gofile'&&!/^https:\/\/(?:[a-z0-9-]+\.)+gofile\.io\/download\/direct\/[a-f0-9-]+\/[^?#]+$/i.test(f.url))continue;
        const id='reviewed-'+provider.id+'-'+row.checksum.slice(0,16);
        const expired=expiry!=null && expiry*1000<=now;
        const label=resourceLabel(provider,f.url);
        out.push({id,resource:label,edition:'Mirror of original release',
          names:[e.filename],size:e.size,expiresAt:expiry,
          ...(expired ? {unavailable:true,note:'Link expired. Refresh the mirror locally.'} :
            {entry:{...e,downloadUrl:f.url,source:label},
              note:expiry==null?'Same licensed release; original size and checksum retained.':'Temporary direct link; may expire while paused.'})});
        seen.add(provider.id+':'+row.checksum);
      } catch(_) {} // malformed local config never hides the official source
    }
  }
  return out;
}
