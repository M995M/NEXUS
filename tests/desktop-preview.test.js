import {test} from 'node:test';
import assert from 'node:assert/strict';
import {desktopPreviewTarget,queueDesktopPreview} from '../app/src/downloads/preview-download.js';
import {HOMEBREW_SOURCE_ID,mapHomebrewDetail} from '../app/src/catalog/homebrew.js';
import {mirrorOptions} from '../app/src/downloads/reviewed-mirrors.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const size=20780733,sha='ca'.repeat(32),filename='open-release.zip';
const e=mapHomebrewDetail({schema:3,id:'open-app',status:'available',name:'Open release',license:'MIT',format:'zip',source_repo:'https://github.com/example/app',artifact_url:'https://github.com/example/app/releases/download/v1/'+filename,artifact_name:filename,sha256:sha,size,internalOnly:true},{id:'open-app',key:HOMEBREW_SOURCE_ID+':open-app',sourceId:HOMEBREW_SOURCE_ID,sourceName:'Homebrew',owner:'example',title:'Open release',metadataOnly:true}).entry;
const mirror=mirrorOptions([{entry:e}],[{provider:'mirror',checksum:sha,size,filename,url:'https://www.dropbox.com/scl/fi/example/'+filename+'?rlkey=example&dl=1'}])[0].entry;
function rig(free=size*4) {
  const root='/download0',usage={[root]:{free,total:size*10}};
  const fs=makeFS({usage});fs.dataDir=root;fs.mkdir(root);
  const native=makeDownloads(fs),settings={connections:4,downloadRoot:'/data',adaptive:true};
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:root+'/nexus/queue',getSettings:()=>settings,sleep:async()=>{}});
  manager.init();
  const rt={downloads:manager,catalog:{isSyncing:()=>false}};
  const apis={FileSystem:fs,Platform:{OS:'desktop'}};
  return {root,usage,fs,native,settings,manager,rt,apis};
}
test('preview target appears for checked Homebrew on desktop',()=>{
  const {apis,rt,root,fs}=rig();
  assert.equal(desktopPreviewTarget(apis,e).root,root);
  assert.equal(desktopPreviewTarget(apis,mirror).usable,true);
  for(const entry of [{...e,metadataOnly:true},{...e,sourceId:'dlps'},{...e,checksum:null},{...e,size:0},{...e,downloadUrl:'https://filecrypt.cc/test.html'},{...e,filename:'../unsafe.zip'},null]){
    assert.equal(desktopPreviewTarget(apis,entry),null);
    assert.throws(()=>queueDesktopPreview(rt,apis,entry));
  }
  for(const os of ['ps5',undefined,'linux']){
    const wrong={...apis,Platform:{OS:os}};
    assert.equal(desktopPreviewTarget(wrong,mirror),null);
    assert.throws(()=>queueDesktopPreview(rt,wrong,mirror));
  }
  for(const p of ['/','/download0/../data','/download0//x','data','/download0/']){
    fs.dataDir=p;
    assert.equal(desktopPreviewTarget(apis,mirror),null);
  }
  assert.equal(rt.downloads.list().length,0);
});
test('normal queue saves Dropbox mirror on desktop and retains original hash/size',async()=>{
  const {apis,rt,root,native,settings,manager}=rig();
  const result=queueDesktopPreview(rt,apis,mirror);
  assert.equal(result.count,1);
  assert.equal(settings.downloadRoot,'/data');
  assert.equal(native.log[0].url,mirror.downloadUrl);
  assert.equal(native.log[0].sha256,sha);
  assert.equal(native.log[0].expectedBytes,size);
  assert.equal(native.log[0].storageRoot,root);
  assert.equal(native.log[0].rejectHtml,true);
  assert.ok(native.log[0].destination.startsWith(root+'/nexus/preview-downloads/preview-'));
  assert.ok(native.log[0].destination.endsWith('/'+filename));
  assert.equal(manager.list()[0].sourceLabel,'Dropbox');
  assert.throws(()=>queueDesktopPreview(rt,apis,e),/already in the queue/);
  native.last.progress(2*1024*1024);
  manager.pause(manager.list()[0].id);await tick();
  assert.equal(manager.list()[0].state,'paused');
  manager.resume(manager.list()[0].id);await tick();
  assert.deepEqual(native.log[0],native.log[1]);
  native.last.finish();await tick();
  assert.equal(manager.list()[0].state,'done');
  assert.equal(manager.list()[0].percent,100);
});
test('preview storage and synchronization guards fail before starting',()=>{
  const {apis,rt,usage,root,native}=rig(1);
  assert.equal(desktopPreviewTarget(apis,mirror).usable,false);
  assert.throws(()=>queueDesktopPreview(rt,apis,mirror),/Not enough preview storage/);
  usage[root].free=size*2;
  rt.catalog.isSyncing=()=>true;
  assert.throws(()=>queueDesktopPreview(rt,apis,mirror),/Wait for catalog sync/);
  assert.equal(native.log.length,0);
});
test('server HTML or Cloudflare response is not accepted as a file',async()=>{
  const {apis,rt,native,manager}=rig();
  queueDesktopPreview(rt,apis,mirror);
  native.last.fail('Unexpected HTML response');await tick();
  assert.equal(manager.list()[0].state,'failed');
  assert.equal(native.log.length,1);
});

import {dreamwebTestEntry,dreamwebSourceOptions,isVerifiedDreamwebFile} from '../app/src/downloads/dreamweb.js';
const source={id:'dlps-ps4',name:'DLPSGames PS4',category:'ps4',format:'wordpress-metadata',url:'https://dlpsgame.com/wp-json/wp/v2/posts?categories=123',enabled:true};
const metadata=dreamwebTestEntry([],source);
const opts=dreamwebSourceOptions(metadata,source);
const original=opts[0].entry;
const [dwMirror]=mirrorOptions(opts,[{provider:'mediafire',filename:original.filename,size:original.size,checksum:original.checksum,url:'https://download.example.com/dreamweb-uk-1.1.zip'}]);
test('DreamWeb original and matching verified mirror get Ubuntu destination',()=>{
 const {apis,root}=rig();
 for(const entry of [original,dwMirror.entry]){
  assert.equal(isVerifiedDreamwebFile(entry),true);
  const target=desktopPreviewTarget(apis,entry);
  assert.equal(target.root,root);
  assert.equal(target.usable,true);
  assert.equal(target.dir,root+'/nexus/preview-downloads');
 }
});
test('DreamWeb metadata, unverified offers, wrong identity and non-desktop hosts remain ineligible',()=>{
 const {apis,rt}=rig();
 for(const entry of [metadata,...opts.slice(1).map(o=>o.entry),{...original,id:'unknown'},{...original,filename:'unverified.pkg'},{...original,size:1},{...original,checksum:'a'.repeat(64)},{...original,metadataOnly:true},{...original,platform:'PS4'},{...original,downloadUrl:'https://filecrypt.cc/test.html'}]){
  assert.equal(desktopPreviewTarget(apis,entry),null);
  assert.throws(()=>queueDesktopPreview(rt,apis,entry));
 }
 assert.equal(desktopPreviewTarget({...apis,Platform:{OS:'ps5'}},original),null);
});
for (const entry of [original,dwMirror.entry]) test('DreamWeb preview queue completes: '+entry.source,async()=>{
 const {apis,rt,root,native,settings,manager}=rig();
 const result=queueDesktopPreview(rt,apis,entry);
 assert.equal(result.count,1);
 assert.equal(native.log[0].url,entry.downloadUrl);
 assert.equal(native.log[0].sha256,original.checksum);
 assert.equal(native.log[0].expectedBytes,original.size);
 assert.equal(native.log[0].rejectHtml,true);
 assert.ok(native.log[0].destination.startsWith(root+'/nexus/preview-downloads/'));
 assert.ok(native.log[0].destination.endsWith('/'+original.filename));
 assert.equal(settings.downloadRoot,'/data');
 native.last.finish();await tick();
 assert.equal(manager.list()[0].state,'done');
});
