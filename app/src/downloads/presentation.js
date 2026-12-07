// Presentation only: never alters a URL, source identity, or transport policy.
import {checkUrl} from '../catalog/schema.js';
export function downloadCover(value) {
  return typeof value==='string' && !/[\\\x00-\x1f\x7f]/.test(value) && checkUrl(value)===null ? value : null;
}
export function displayMetadata(entry) {
  const key=entry && (entry.catalogKey || entry.key);
  return {cover:downloadCover(entry&&entry.cover),catalogKey:typeof key==='string'&&key.length<=256?key:null};
}
// Build once per catalog revision, not once per progress repaint.
export function downloadCoverIndex(entries) {
  const keys=new Map(),titles=new Map();
  let dreamweb=null;
  for(const entry of entries||[]) {
    const cover=downloadCover(entry&&entry.cover);
    if(!entry)continue;
    const title=String(entry.title||'').trim().toLowerCase();
    if(title)titles.set(title,titles.has(title)?null:cover);
    if(!cover)continue;
    if(entry.key)keys.set(entry.key,cover);
    if(entry.id==='wp-168217' && (entry.sourceName==='DLPSGames'||entry.sourceName==='DLPSGames PS4'))dreamweb=cover;
  }
  return {keys,titles,dreamweb};
}
export function resolveDownloadCover(item,index) {
  const saved=downloadCover(item.cover);
  if(saved)return saved;
  const byKey=index.keys.get(item.catalogKey)||index.keys.get(item.key);
  if(byKey)return byKey;
  // Older DreamWeb downloads did not store their catalog entry key.
  if(item.sha256==='0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3' && index.dreamweb)return index.dreamweb;
  const title=String(item.packageTitle||item.title||'').replace(/ \[\d+\/\d+\]$/,'').trim().toLowerCase();
  return index.titles.get(title)||null;
}
export function formatDownloadTime(seconds) {
  if(typeof seconds!=='number'||!Number.isFinite(seconds)||seconds<0)return '--';
  const s=Math.floor(seconds);
  const two=n=>String(n).padStart(2,'0');
  return two(Math.floor(s/3600))+':'+two(Math.floor(s/60)%60)+':'+two(s%60);
}
