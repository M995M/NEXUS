import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {downloadCover,displayMetadata,downloadCoverIndex,resolveDownloadCover,formatDownloadTime} from '../app/src/downloads/presentation.js';
import {queueDesktopPreview} from '../app/src/downloads/preview-download.js';
import {dreamwebSourceOptions,dreamwebTestEntry} from '../app/src/downloads/dreamweb.js';
import {enqueuePackage} from '../app/src/downloads/packages.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const cover='https://example.test/cover.png';
const f={title:'Open game',key:'test:game',cover,downloadUrl:'https://example.test/open.zip',size:2000,filename:'open.zip'};
function rig(seed=1000){
 const fs=makeFS({usage:{'/data':{free:1e9,total:2e9},'/download0':{free:1e9,total:2e9}}});fs.dataDir='/download0';
 const native=makeDownloads(fs),setting={connections:4,downloadRoot:'/data',adaptive:true};
 let clock=seed;
 let releaseSleep=null;
 const managerOptions={FileSystem:fs,Downloads:native,dir:'/test-q',getSettings:()=>setting,now:()=>clock,
 sleep:()=>new Promise(resolve=>{releaseSleep=resolve;})};
 const create=()=>{const m=createDownloadManager(managerOptions);m.init();return m;};
 const manager=create();
 return {fs,native,manager,create,step:n=>{clock+=n;},retry:()=>releaseSleep?.(),setting};
}
test('elapsed measures active intervals, excludes queue and pause, persists completed time',async()=>{
 const {manager,native,step,fs,create}=rig();
 const a=manager.add(f,'/data/homebrew'),b=manager.add({...f,key:'test:second',filename:'second.zip'},'/data/homebrew');
 assert.equal(a.cover,cover);assert.equal(a.catalogKey,f.key);
 step(5500);native.last.progress(500,500);
 let rows=manager.list();
 assert.equal(rows[0].elapsedSeconds,5);assert.equal(rows[0].eta,3);assert.equal(rows[1].elapsedSeconds,0);
 manager.pause(a.id);await tick();
 // Queue starts the next download; first remains paused.
 step(6000);assert.equal(manager.list()[0].elapsedSeconds,5);
 assert.equal(manager.list()[1].elapsedSeconds,6);
 manager.pause(b.id);await tick();
 manager.resume(a.id);await tick();
 step(2500);native.last.finish();await tick();
 assert.equal(manager.list()[0].state,'done');
 assert.equal(manager.list()[0].elapsedSeconds,8);
 step(100000);assert.equal(manager.list()[0].elapsedSeconds,8);
 const restarted=create();assert.equal(restarted.list()[0].elapsedSeconds,8);assert.equal(restarted.list()[0].cover,cover);
 const saved=JSON.parse(fs.readFile('/test-q/downloads.json'));assert.equal(saved[0].elapsedMs,8000);
});
test('automatic retry backoff is not active elapsed time',async()=>{
 const {manager,native,step,retry}=rig();
 manager.add(f,'/data/homebrew');step(3000);native.last.fail('temporary network error');await tick();
 assert.equal(manager.list()[0].state,'queued');assert.equal(manager.list()[0].elapsedSeconds,3);
 step(10000);assert.equal(manager.list()[0].elapsedSeconds,3);
 retry();await tick();assert.equal(manager.list()[0].state,'active');
 step(2000);native.last.finish();await tick();
 assert.equal(manager.list()[0].elapsedSeconds,5);
});
test('checkpoint survives app restart without counting offline time',()=>{
 const {manager,native,step,create}=rig();
 manager.add(f,'/data/homebrew');step(16000);native.last.progress(500,1000);
 step(999000);
 const restarted=create();assert.equal(restarted.list()[0].state,'paused');assert.equal(restarted.list()[0].elapsedSeconds,16);
});
test('legacy downloads have unknown duration until new active session, not fabricated',async()=>{
 const {fs,native,manager,create,step}=rig();
 manager.add(f,'/data/homebrew');step(1000);manager.pause(manager.list()[0].id);await tick();
 const saved=JSON.parse(fs.readFile('/test-q/downloads.json'));delete saved[0].elapsedMs;delete saved[0].cover;
 fs.writeFile('/test-q/downloads.json',JSON.stringify(saved));
 const restarted=create();assert.equal(restarted.list()[0].elapsedSeconds,null);
 restarted.resume(saved[0].id);step(2000);native.last.finish();await tick();
 assert.equal(restarted.list()[0].elapsedSeconds,2);assert.equal(restarted.list()[0].elapsedPartial,true);
});
test('desktop dreamweb keeps game cover and key for batch preview',async()=>{
 const {manager,native,fs,setting}=rig();
 const source={id:'dlps4',name:'DLPSGames PS4',category:'ps4',enabled:true,format:'wordpress-metadata',url:'https://dlpsgame.com/wp-json/wp/v2/posts?categories=123'};
 const game=dreamwebTestEntry([],source);
 const entry=dreamwebSourceOptions(game,source)[0].entry;
 const rt={downloads:manager,catalog:{isSyncing:()=>false}};
 queueDesktopPreview(rt,{Platform:{OS:'desktop'},FileSystem:fs},{...entry,...displayMetadata({...game,cover})});
 const item=manager.list()[0];
 assert.equal(item.cover,cover);assert.equal(item.catalogKey,game.key);
 assert.equal(native.log[0].sha256,entry.checksum);assert.equal(setting.downloadRoot,'/data');
 native.last.finish();await tick();
});
test('batch packages share cover and catalog identity without altering transfer',async()=>{
 const {manager,native,step}=rig();
 const plan={id:'test-batch',title:'Open package',mirror:{label:'Developer'},catalogKey:'abc',cover,
 files:[{downloadUrl:'https://example.test/one.zip',filename:'one.zip',size:100}]};
 manager.addBatch(plan,'/data/homebrew','/data');
 assert.equal(manager.list()[0].cover,cover);assert.equal(manager.list()[0].catalogKey,'abc');
 step(3000);native.last.finish();await tick();assert.equal(manager.list()[0].elapsedSeconds,3);
});
test('legacy cover fallback is exact, with DreamWeb identity; reject invalid image URLs',()=>{
 const index=downloadCoverIndex([{title:'Open game',key:'test:game',cover},{title:'DreamWeb PS4',key:'ds:wp-168217',id:'wp-168217',sourceName:'DLPSGames PS4',cover:'https://example.test/dreamweb.jpg'},
 {title:'Ambiguous',key:'other1',cover},{title:'Ambiguous',key:'other2',cover:null}]);
 assert.equal(resolveDownloadCover({title:'Wrong title',catalogKey:'test:game'},index),cover);
 assert.equal(resolveDownloadCover({title:'Open game [1/1]'},index),cover);
 assert.equal(resolveDownloadCover({title:'DreamWeb (DOS freeware) [1/1]',sha256:'0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3'},index),'https://example.test/dreamweb.jpg');
 assert.equal(resolveDownloadCover({title:'Ambiguous'},index),null);
 assert.equal(resolveDownloadCover({cover:'file:///etc/passwd'},index),null);
 assert.equal(downloadCover('https://example.test/a\\b.png'),null);
 assert.equal(downloadCover('https://example.test/a\x00.png'),null);
});
test('duration formatting keeps zero, unknown, and long files correct',()=>{
 assert.equal(formatDownloadTime(0),'00:00:00');assert.equal(formatDownloadTime(3661.9),'01:01:01');
 assert.equal(formatDownloadTime(360000),'100:00:00');assert.equal(formatDownloadTime(null),'--');assert.equal(formatDownloadTime(-1),'--');
});
