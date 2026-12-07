// Reviewed, single-title test in the existing DLPSGames tab.
// The original DOS data archive is published with permission to redistribute.
// These options do not interpret, decrypt, or follow unverified repack links.
const POST_ID = 'wp-168217';
const BASE = 'https://dlpsgame.com/wp-json/wp/v2/posts';
const VERIFIED = Object.freeze({
  filename: 'dreamweb-uk-1.1.zip',
  size: 10198532,
  checksum: '0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3',
  downloadUrl: 'https://downloads.scummvm.org/frs/extras/Dreamweb/dreamweb-uk-1.1.zip',
  source: 'ScummVM (official)',
  license: 'DreamWeb freeware license (included in archive)'
});
// Only the existing DreamWeb DOS offer and its exact verified mirrors.
export function isVerifiedDreamwebFile(entry) {
  return !!entry && entry.id==='dreamweb-dos-uk11' &&
    entry.sourceName==='ScummVM' && entry.platform==='DOS / ScummVM' &&
    entry.metadataOnly===false && entry.filename===VERIFIED.filename &&
    entry.size===VERIFIED.size && entry.checksum===VERIFIED.checksum;
}
export function isDreamwebSource(source) {
  return !!(source && source.enabled && (source.name === 'DLPSGames' || (source.name === 'DLPSGames PS4' && source.category === 'ps4')) &&
    source.format === 'wordpress-metadata' && typeof source.id === 'string' &&
    typeof source.url === 'string' &&
    source.url.split('?')[0].replace(/\/$/,'') === BASE);
}
export function isDreamwebEntry(entry, source) {
  return isDreamwebSource(source) && !!entry && entry.id === POST_ID &&
    entry.sourceId === source.id && entry.sourceName === source.name &&
    entry.metadataOnly === true;
}
// DreamWeb is a PS4 listing; the user's existing PS5-only feed may not include it.
// Use the exact public post ID for the one test, not a bulk import of PS4.
export function dreamwebTestEntry(entries, source) {
  if (!isDreamwebSource(source)) return null;
  const existing = entries.find(e => isDreamwebEntry(e,source));
  return existing || {
    id: POST_ID, key: source.id + ':' + POST_ID, sourceId: source.id,
    sourceName: source.name, title: 'DreamWeb', category: 'ps4',
    platform: 'PS4 listing', metadataOnly: true, downloadUrl: null,
    description: 'Public DLPS catalog listing. The verified test download is the original DOS freeware archive, not a PS4 PKG.',
    license: VERIFIED.license, version: ''
  };
}
// Labels based on the one Game (EN) row supplied by the user. No guessed
// filenames, sizes, file URLs or server responses for the unverified sources.
export function dreamwebSourceOptions(entry,source) {
  if (!isDreamwebEntry(entry,source)) return [];
  const file = {
    ...VERIFIED, key: entry.key + ':dreamweb-dos-uk11', title: 'DreamWeb (DOS freeware)',
    id: 'dreamweb-dos-uk11', sourceName: 'ScummVM',
    metadataOnly: false, platform: 'DOS / ScummVM'
  };
  return [
    {id:'dreamweb-official',resource:VERIFIED.source,edition:'Game (EN UK) / DOS archive',
      names:[VERIFIED.filename],size:VERIFIED.size,entry:file,
      note:'Original freeware data files. Requires ScummVM; not a PS4/PS5 PKG.'},
    {id:'dreamweb-lets',resource:'Lets',edition:'Game (EN) / unverified source',
      names:['Filename not verified'],size:null,unavailable:true,note:'No verified direct file URL or size supplied.'},
    {id:'dreamweb-mediafire',resource:'MediaFire',edition:'Game (EN) / FileCrypt container',
      names:['Container, not a file'],size:null,unavailable:true,note:'FileCrypt is an intermediate page. No verified direct archive URL.'},
    {id:'dreamweb-buzz',resource:'Buzz',edition:'Game (EN) / file landing page',
      names:['Filename not verified'],size:null,unavailable:true,note:'The supplied landing page returned HTTP 403. File identity could not be verified.'},
    {id:'dreamweb-1file',resource:'1File',edition:'Game (EN) / unverified source',
      names:['Filename not verified'],size:null,unavailable:true,note:'No verified direct file URL or size supplied.'}
  ];
}
