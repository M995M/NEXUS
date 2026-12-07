import {test} from 'node:test';
import assert from 'node:assert/strict';
import {coverFromHtml} from '../app/src/catalog/post-cover.js';
import {fetchWordPressMetadata} from '../app/src/catalog/wordpress.js';
import {validateCatalog} from '../app/src/catalog/schema.js';

const BASE='https://dlpsgame.com/wp-json/wp/v2/posts';
const SOURCE={name:'DLPSGames PS4',url:BASE+'?categories=101',category:'ps4',format:'wordpress-metadata'};
const art='https://images.example.org/game.jpg';

test('ordinary image with decoding async; attribute order and quoted angle brackets',()=>{
  assert.equal(coverFromHtml('<img decoding="async" alt="A > B" src="'+art+'">',BASE),art);
  assert.equal(coverFromHtml("<IMG SRC='"+art+"' DECODING='async'/>",BASE),art);
  assert.equal(coverFromHtml('<img decoding=async src='+art+'>',BASE),art);
});
test('lazy sources, entities, relative addresses and srcset',()=>{
  assert.equal(coverFromHtml('<img src="data:image/gif;base64,abc" data-src="//images.example.org/game.png?size=400&amp;v=1">',BASE),'https://images.example.org/game.png?size=400&v=1');
  assert.equal(coverFromHtml('<img src="" data-lazy-src="/wp-content/uploads/game.jpg">',BASE),'https://dlpsgame.com/wp-content/uploads/game.jpg');
  assert.equal(coverFromHtml('<img decoding="async" src="" srcset="https://images.example.org/small.jpg 150w, https://images.example.org/large.jpg 1000w, https://images.example.org/medium.jpg 480w">',BASE),'https://images.example.org/medium.jpg');
  assert.equal(coverFromHtml('<img src="https://images.example.org/game.webp" srcset="https://images.example.org/game.jpg 400w">',BASE),art);
});
test('only actual supported image URLs, never anchor href, tiny images or resource badges',()=>{
  const html='<a href="https://example.org/archive.zip">File</a>'+
    '<!-- <img src="https://example.org/comment.jpg"> -->'+
    '<script>var x=\'<img src="https://example.org/script.jpg">\';</script>'+
    '<div class="secure-data"><div><img src="https://example.org/resource.jpg"></div></div>'+
    '<img src="https://example.org/icon.png" width="32" height="32">'+
    '<img src="https://example.org/download-button.png">'+
    '<img data-src="javascript:alert(1)" src="https://example.org/file.zip">'+
    '<img decoding="async" src="'+art+'">';
  assert.equal(coverFromHtml(html,BASE),art);
  for(const s of ['<img src="">','<img src="http://example.org/a.jpg">','<img src="https://example.org/a.webp">','<img src="https://example.org/a.avif">','<a href="'+art+'">image</a>','<img src="https://example.org/a.png#bad">','<img alt="Download button" src="'+art+'">','<img src="https://user@example.org/a.jpg">']){
    assert.equal(coverFromHtml(s,BASE),null,s);
  }
  assert.equal(coverFromHtml('x'.repeat(769*1024)+'<img src="'+art+'">',BASE),null);
});
test('first meaningful image, but an explicitly marked cover wins',()=>{
  const html='<img src="https://images.example.org/screenshot.jpg"><figure><img class="wp-post-image" src="'+art+'"></figure>';
  assert.equal(coverFromHtml(html,BASE),art);
  assert.equal(coverFromHtml('<div><img src="'+art+'"><img src="https://images.example.org/screenshot.jpg"></div>',BASE),art);
});
const post=(id,extra={})=>({id,title:{rendered:'Game '+id},featured_media:0,date_gmt:'2026-04-04T12:00:00',...extra});
const response=(rows,status=200)=>({ok:status===200,status,headers:{'x-wp-totalpages':'1'},json:async()=>rows});
test('fallback only requests missing PS4 covers after media lookup, retains metadata restrictions',async()=>{
  const calls=[];
  const Http={request:async(url,opts)=>{
    const u=new URL(url);calls.push(u);
    assert.equal(opts.method,'GET');
    if(u.pathname.endsWith('/media'))return response([{id:88,media_type:'image',mime_type:'image/jpeg',source_url:'https://example.org/media.jpg'}]);
    if(u.searchParams.has('include')){
      assert.equal(u.searchParams.get('include'),'3,4');
      assert.equal(u.searchParams.get('categories'),'101');
      assert.equal(u.searchParams.get('_fields'),'id,content.rendered');
      return response([{id:3,content:{rendered:'<img decoding="async" src="'+art+'"><a href="https://example.org/game.zip">Download</a>'}},{id:4,content:{rendered:'<img src="">'}}]);
    }
    assert.ok(!u.searchParams.get('_fields').includes('content'));
    return response([post(1,{cover_url:'https://example.org/cached.jpg'}),post(2,{featured_media:88}),post(3),post(4)]);
  }};
  const result=validateCatalog(await fetchWordPressMetadata(Http,SOURCE));
  assert.equal(calls.length,3);
  assert.deepEqual(result.entries.map(e=>e.cover||null),['https://example.org/cached.jpg','https://example.org/media.jpg',art,null]);
  assert.ok(result.entries.every(e=>e.metadataOnly&&e.downloadUrl===null));
  assert.equal(result.entries[2].publishedAt,Date.parse('2026-04-04T12:00:00Z'));
});
test('PS5 keeps old request behavior',async()=>{
  let calls=0;
  const r=await fetchWordPressMetadata({request:async()=>{calls++;return response([post(1)]);}}, {...SOURCE,name:'DLPSGames',category:'ps5'});
  assert.equal(calls,1);assert.equal(r.entries[0].cover,null);
});
test('HTML access failure does not discard published metadata or retry optional requests',async()=>{
  let htmlCalls=0;
  const Http={request:async(url)=>{
    const u=new URL(url);
    if(u.searchParams.has('include')){htmlCalls++;return response([],429);}
    return response(Array.from({length:25},(_,i)=>post(i+1)));
  }};
  const result=await fetchWordPressMetadata(Http,SOURCE);
  assert.equal(htmlCalls,1);assert.equal(result.entries.length,25);
  assert.ok(result.entries.every(e=>!e.cover&&e.metadataOnly&&e.downloadUrl===null));
});
test('content queries stay bounded at 12 IDs; never import unmatched posts',async()=>{
  const batches=[];
  const Http={request:async url=>{
    const u=new URL(url);
    if(!u.searchParams.has('include'))return response(Array.from({length:25},(_,i)=>post(i+1)));
    const ids=u.searchParams.get('include').split(',').map(Number);
    batches.push(ids);
    // Replace one requested row with an unrelated post.
    return response([...ids.slice(0,-1).map(id=>({id,content:{rendered:'<img src="'+art+'">'}})),{id:999,content:{rendered:'<img src="'+art+'">'}}]);
  }};
  const r=await fetchWordPressMetadata(Http,SOURCE);
  assert.deepEqual(batches.map(x=>x.length),[12,12,1]);assert.equal(r.entries.length,25);
  assert.equal(r.entries.filter(e=>e.cover).length,22);
});
