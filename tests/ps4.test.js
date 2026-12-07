import {test} from 'node:test';
import assert from 'node:assert/strict';
import {librarySources,librarySyncTargets,libraryCategories,libraryRows,libraryStamp,isPs4Source} from '../app/src/catalog/library-groups.js';
import {fetchWordPressMetadata,MAX_PS4_ENTRIES} from '../app/src/catalog/wordpress.js';
import {validateCatalog} from '../app/src/catalog/schema.js';
import {comparePublished} from '../app/src/catalog/publication-date.js';
import {canFetchGameDetails} from '../app/src/catalog/details.js';
import {isDreamwebEntry,dreamwebSourceOptions} from '../app/src/downloads/dreamweb.js';
const BASE='https://dlpsgame.com/wp-json/wp/v2/posts';
// Synthetic category ID: NOT a claim about the live website.
const p5={id:'s5',name:'DLPSGames',url:BASE+'?categories=63019',category:'ps5',format:'wordpress-metadata',enabled:true,cachedAt:120000};
const p4={id:'s4',name:'DLPSGames PS4',url:BASE+'?categories=101',category:'ps4',format:'wordpress-metadata',enabled:true,cachedAt:null};
const other={id:'other',name:'Homebrew',enabled:true,cachedAt:180000};
const sources=[p5,p4,other];
test('DLPS tab contains PS4 and PS5, other tabs are unchanged',()=>{
  const group=librarySources(sources,'DLPSGames');
  assert.deepEqual(group,[p5,p4]);
  assert.deepEqual(librarySources(sources,'Homebrew'),[other]);
  assert.deepEqual(libraryCategories(group,'DLPSGames',[],[]).map(x=>x.id),['ps5','ps4']);
  assert.deepEqual(librarySyncTargets(group,'DLPSGames','ps4'),[p4]);
  assert.deepEqual(librarySyncTargets(group,'DLPSGames','ps5'),[p5]);
  assert.deepEqual(librarySyncTargets(group,'DLPSGames',null),[p5,p4]);
  assert.deepEqual(librarySyncTargets([p5,{...p4,enabled:false}],'DLPSGames','ps4'),[]);
  assert.equal(libraryStamp(group,240000),'never');
  assert.equal(libraryStamp([p5],240000),'2 min ago');
  assert.equal(isPs4Source({...p4,url:'https://example.org/wp-json/wp/v2/posts'}),false);
});
test('merged list preserves cache identity, platform filter and publication-date sorting',()=>{
  const rows=[{sourceId:'s5',id:'wp-1',title:'PS5 older',category:'ps5',publishedAt:100,key:'s5:wp-1'},{sourceId:'s4',id:'wp-1',title:'PS4 newer',category:'ps4',publishedAt:200,key:'s4:wp-1'},{sourceId:'other',id:'x',title:'Homebrew',category:'hb',publishedAt:300}];
  const group=librarySources(sources,'DLPSGames');
  const merged=libraryRows(rows,group).sort(comparePublished);
  assert.deepEqual(merged.map(e=>e.key),['s4:wp-1','s5:wp-1']);
  assert.deepEqual(merged.filter(e=>e.category==='ps4').map(e=>e.title),['PS4 newer']);
  assert.equal(libraryRows(rows,[p5,{...p4,enabled:false}]).length,1);
});
test('PS4 pagination, covers, publication dates and metadata-only records',async()=>{
  const calls=[];
  const posts=Array.from({length:53},(_,i)=>({id:100+i,title:{rendered:'Title '+i},date_gmt:'2026-10-10T12:00:00',modified_gmt:'2026-11-11T12:00:00',featured_media:0,cover_url:'https://example.org/cover.jpg'}));
  const Http={request:async(url,opts)=>{
    const u=new URL(url),page=Number(u.searchParams.get('page'));
    calls.push(page);assert.equal(u.searchParams.get('categories'),'101');
    assert.equal(opts.method,'GET');assert.ok(!u.searchParams.get('_fields').split(',').includes('content'));
    return {ok:true,status:200,headers:{'x-wp-totalpages':'2'},json:async()=>posts.slice((page-1)*50,page*50)};
  }};
  const result=validateCatalog(await fetchWordPressMetadata(Http,p4));
  assert.deepEqual(calls,[1,2]);assert.equal(result.entries.length,53);
  assert.equal(result.categories[0].id,'ps4');
  assert.ok(result.entries.every(e=>e.category==='ps4'&&e.metadataOnly&&e.downloadUrl===null&&e.cover&&e.publishedAt));
  assert.equal(canFetchGameDetails(p4,{...result.entries[0],sourceId:p4.id}),true);
  assert.equal(canFetchGameDetails(p5,{...result.entries[0],sourceId:p4.id}),false);
});
test('expanded capacity is limited to PS4 metadata, not arbitrary catalogs',()=>{
  const rows=Array.from({length:5001},(_,i)=>({id:'wp-'+(i+1),title:'Title '+i,metadataOnly:true,downloadUrl:null,category:'ps4'}));
  assert.equal(validateCatalog({name:p4.name,entries:rows}).entries.length,5001);
  assert.ok(validateCatalog({name:p5.name,entries:rows}).error);
  assert.ok(validateCatalog({name:p4.name,entries:[...rows.slice(1),{...rows[0],metadataOnly:false,downloadUrl:'https://example.org/a.zip'}]}).error);
  assert.ok(validateCatalog({name:p4.name,entries:Array(MAX_PS4_ENTRIES+1).fill(rows[0])}).error);
});
test('oversized page count fails safely before importing records',async()=>{
  const Http={request:async()=>({ok:true,status:200,headers:{'x-wp-totalpages':'241'},json:async()=>[]})};
  await assert.rejects(fetchWordPressMetadata(Http,p4),/exceeds NEXUS limit/);
});
test('DreamWeb in actual PS4 category keeps only its known original freeware archive',()=>{
  const dw={id:'wp-168217',key:'s4:wp-168217',sourceId:'s4',sourceName:p4.name,metadataOnly:true,category:'ps4'};
  assert.equal(isDreamwebEntry(dw,p4),true);
  const opts=dreamwebSourceOptions(dw,p4);
  assert.equal(opts.filter(o=>o.entry).length,1);
  assert.equal(opts[0].entry.platform,'DOS / ScummVM');
  assert.equal(isDreamwebEntry({...dw,sourceName:'DLPSGames'},p4),false);
});
