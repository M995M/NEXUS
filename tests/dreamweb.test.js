import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dreamwebTestEntry,dreamwebSourceOptions,isDreamwebEntry} from '../app/src/downloads/dreamweb.js';
import {enqueueDirectFile} from '../app/src/downloads/packages.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const source={id:'dlps',name:'DLPSGames',format:'wordpress-metadata',url:'https://dlpsgame.com/wp-json/wp/v2/posts?categories=63019',enabled:true};
const entry=dreamwebTestEntry([],source);
const opts=dreamwebSourceOptions(entry,source);

test('one known public DLPS metadata record even in a PS5-only feed',()=>{
  assert.equal(entry.id,'wp-168217');
  assert.equal(entry.sourceName,'DLPSGames');
  assert.equal(entry.metadataOnly,true);
  assert.equal(entry.downloadUrl,null);
  assert.equal(dreamwebTestEntry([entry],source),entry);
  assert.equal(dreamwebTestEntry([],{...source,enabled:false}),null);
  assert.equal(dreamwebTestEntry([],{...source,url:'https://example.org/wp-json/wp/v2/posts'}),null);
  assert.equal(dreamwebTestEntry([],{...source,format:'json'}),null);
  assert.equal(isDreamwebEntry({...entry,id:'wp-168218'},source),false);
  assert.deepEqual(dreamwebSourceOptions({...entry,id:'wp-168218'},source),[]);
  assert.deepEqual(dreamwebSourceOptions({...entry,sourceId:'other'},source),[]);
  assert.deepEqual(dreamwebSourceOptions(entry,null),[]);
});
test('source labels and exact one approved artifact; unknown sources have no queueable file',()=>{
  assert.deepEqual(opts.map(x=>x.resource),['ScummVM (official)','Lets','MediaFire','Buzz','1File']);
  assert.equal(opts[0].entry.downloadUrl,'https://downloads.scummvm.org/frs/extras/Dreamweb/dreamweb-uk-1.1.zip');
  assert.equal(opts[0].entry.metadataOnly,false);
  assert.equal(opts[0].entry.size,10198532);
  assert.equal(opts[0].entry.checksum,'0f98e5fbeedfff5f5b904220d3bd3288da5a272f9192da03f2160c5edb8cdfb3');
  assert.equal(opts[0].entry.filename,'dreamweb-uk-1.1.zip');
  for(const x of opts.slice(1)) {
    assert.equal(x.unavailable,true);
    assert.equal(x.entry,undefined);
    assert.equal(x.pkg,undefined);
    assert.equal(x.size,null);
  }
  assert.match(opts[2].edition,/FileCrypt/);
  assert.match(opts[3].edition,/landing page/);
});
function fixture(root='/data',free=4*1024**3){
  const fs=makeFS();
  const native=makeDownloads(fs);
  const settings={downloadRoot:root,connections:4,adaptive:true};
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:'/nexus-test',getSettings:()=>settings,sleep:async()=>{}});
  manager.init();
  const rt={downloads:manager,settings:{get:()=>settings},catalog:{isSyncing:()=>false},storage:{
    listDrives:()=>[{path:root,usable:true}],
    verifyWritable:()=>({ok:true}),
    hasSpace:(p,n)=>({ok:n<=free}),
    downloadDir:r=>r+'/homebrew'
  }};
  return {rt,manager,native,fs};
}
for(const root of ['/data','/mnt/ext1'])test('queue, progress, pause/resume and completion via '+root,async()=>{
  const {rt,manager,native,fs}=fixture(root);
  const x=enqueueDirectFile(rt,opts[0].entry);
  assert.equal(x.destination,root+'/homebrew/dreamweb-uk-1.1.zip');
  assert.equal(x.sourceLabel,'ScummVM (official)');
  assert.equal(native.log[0].url,opts[0].entry.downloadUrl);
  assert.equal(native.log[0].sha256,opts[0].entry.checksum);
  assert.equal(native.log[0].expectedBytes,10198532);
  assert.equal(native.log[0].rejectHtml,true);
  assert.equal(native.log[0].storageRoot,root);
  native.last.progress(5099266,1024*1024);
  assert.equal(manager.list()[0].percent,50);
  assert.equal(manager.list()[0].speed,1048576);
  assert.equal(manager.pause(x.id),true);
  await tick();
  assert.equal(manager.list()[0].state,'paused');
  assert.equal(manager.resume(x.id),true);
  assert.equal(native.log[1].resume,true);
  native.last.finish(); await tick();
  assert.equal(manager.list()[0].state,'done');
  assert.equal(manager.list()[0].percent,100);
  assert.equal(fs.exists(x.destination),true);
});
test('reject incorrect responses and invalid destinations',async()=>{
  const {rt,manager,native}=fixture();
  assert.throws(()=>enqueueDirectFile(rt,entry),/No direct file/);
  for(const x of opts.slice(1))assert.throws(()=>enqueueDirectFile(rt,x.entry),/No direct file/);
  assert.throws(()=>enqueueDirectFile(fixture('/tmp').rt,opts[0].entry),/Choose a homebrew destination/);
  assert.throws(()=>enqueueDirectFile(fixture('/data',100).rt,opts[0].entry),/Not enough free space/);
  enqueueDirectFile(rt,opts[0].entry);
  native.last.fail('Unexpected HTML response'); await tick();
  assert.equal(manager.list()[0].state,'failed');
  assert.equal(native.log.length,1);
});
test('checksum mismatch stays failed and does not retry corrupt download',async()=>{
  const {rt,manager,native,fs}=fixture();
  const x=enqueueDirectFile(rt,opts[0].entry);
  fs.files.set(x.destination+'.part','bad');
  fs.files.set(x.destination+'.resume','bad');
  native.last.fail('SHA-256 mismatch'); await tick();
  assert.equal(manager.list()[0].state,'failed');
  assert.equal(native.log.length,1);
  assert.equal(fs.exists(x.destination+'.part'),false);
});
