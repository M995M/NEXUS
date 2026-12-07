import {test} from 'node:test';
import assert from 'node:assert/strict';
import {publicationTime,comparePublished} from '../app/src/catalog/publication-date.js';
import {fetchWordPressMetadata} from '../app/src/catalog/wordpress.js';
import {validateCatalog,validateEntry} from '../app/src/catalog/schema.js';

test('strict date conversion, independent of host timezone or Date constructor',()=>{
  const values=['2024-02-29T23:59:59','2026-12-07T10:00:00Z','2000-02-29T01:00:00+02:00','2025-01-02T03:04:05.6-03:30','2099-12-31T23:59:59','2100-03-01T00:00:00'];
  for(const s of values)assert.equal(publicationTime(s),Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(s)?s:s+'Z'));
  for(const s of [null,'','0000-00-00T00:00:00','2026-02-29T00:00:00','2100-02-29T12:00:00','2025-04-31T10:20:30','2026-01-01T24:00:00','2026-01-01T10:00:00+00:99','nonsense'])assert.equal(publicationTime(s),null);
  const old=globalThis.Date;
  try{globalThis.Date=undefined;assert.equal(publicationTime('2026-12-07T10:00:00'),1796637600000);}finally{globalThis.Date=old;}
});
test('public WordPress post dates and modification dates independent through validated catalog/cache',async()=>{
  let posts=[
    {id:100,title:{rendered:'A old, recently edited'},date_gmt:'2024-03-01T12:00:00',modified_gmt:'2026-12-07T10:00:00',featured_media:0},
    {id:101,title:{rendered:'Z new'},date_gmt:'2026-11-25T12:00:00',modified_gmt:'2026-11-25T12:00:00',cover_url:'https://example.org/cover.jpg',featured_media:0},
    {id:102,title:{rendered:'B missing publication date'},modified_gmt:'2026-12-07T11:00:00',featured_media:0},
    {id:103,title:{rendered:'Y local fallback'},date:'2025-10-10T12:00:00',modified:'2025-11-11T12:00:00',featured_media:0}
  ];
  const source={url:'https://example.org/wp-json/wp/v2/posts?categories=7',name:'test',category:'ps5',format:'wordpress-metadata'};
  const Http={request:async(url,opts)=>{
    assert.equal(opts.method,'GET');
    const req=new URL(url);
    const fields=req.searchParams.get('_fields').split(',');
    for(const f of ['date','date_gmt','modified','modified_gmt','featured_media','_embedded'])assert.ok(fields.includes(f));
    assert.equal(req.searchParams.get('orderby'),'id');
    assert.equal(req.searchParams.get('order'),'asc');
    assert.equal(req.searchParams.get('categories'),'7');
    assert.equal(req.searchParams.has('content'),false);
    return {ok:true,status:200,headers:{'x-wp-totalpages':'1'},json:async()=>posts};
  }};
  const raw=await fetchWordPressMetadata(Http,source);
  const result=validateCatalog(raw);
  assert.equal(result.rejected.length,0);
  assert.equal(result.entries.length,4);
  const entries=JSON.parse(JSON.stringify(result.entries));
  assert.deepEqual(entries.sort(comparePublished).map(x=>x.id),['wp-101','wp-103','wp-100','wp-102']);
  assert.deepEqual(entries.sort((a,b)=>(b.updated||0)-(a.updated||0)).map(x=>x.id),['wp-102','wp-100','wp-101','wp-103']);
  assert.equal(entries.find(x=>x.id==='wp-101').cover,'https://example.org/cover.jpg');
  assert.ok(entries.every(x=>x.metadataOnly&&x.downloadUrl===null));
  // A date is not a download permission. The old guard remains.
  assert.ok(validateEntry({id:'invalid',title:'x',metadataOnly:true,downloadUrl:'https://example.org/file.zip',publishedAt:'2026-12-07T12:00:00'}).errors);
});
test('old cached entries without dates stay at the bottom, alphabetical tie break',()=>{
  const old=[{title:'Zoo',updated:999999},{title:'Alpha',publishedAt:null},{title:'New',publishedAt:1000},{title:'Also New',publishedAt:1000}];
  assert.deepEqual(old.sort(comparePublished).map(e=>e.title),['Also New','New','Alpha','Zoo']);
});
