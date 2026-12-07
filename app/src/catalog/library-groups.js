// Treat PS4 and PS5 as one UI library but keep their separate source caches.
export const PS4_SOURCE_NAME='DLPSGames PS4';
const DLPS_BASE='https://dlpsgame.com/wp-json/wp/v2/posts';
export function isPs4Source(s) {
  return !!s && s.name===PS4_SOURCE_NAME && s.category==='ps4' &&
    s.format==='wordpress-metadata' && typeof s.url==='string' &&
    s.url.split('?')[0].replace(/\/$/,'')===DLPS_BASE;
}
export function librarySources(sources,tab) {
  return sources.filter(s=>s.name===tab || (tab==='DLPSGames'&&isPs4Source(s)));
}
export function librarySyncTargets(group,tab,category) {
  return group.filter(s=>s.enabled && (tab!=='DLPSGames'||!group.some(isPs4Source)||!category||
    (isPs4Source(s)?'ps4':s.category||'ps5')===category));
}
export function libraryCategories(group,tab,entries,categories) {
  if(tab==='DLPSGames'&&group.some(isPs4Source)) {
    const out=[{id:'ps5',title:'PS5'},{id:'ps4',title:'PS4'}];
    return out;
  }
  const ids=new Set(entries.map(e=>e.category));
  return categories.filter(c=>ids.has(c.id));
}
export function libraryRows(rows,group) {
  const ids=new Set(group.filter(s=>s.enabled).map(s=>s.id));
  return rows.filter(e=>ids.has(e.sourceId));
}
export function libraryStamp(group,now=Date.now()) {
  const enabled=group.filter(s=>s.enabled);
  if(!enabled.length || enabled.some(s=>!s.cachedAt))return 'never';
  return Math.max(0,Math.floor((now-Math.min(...enabled.map(s=>s.cachedAt)))/60000))+' min ago';
}
