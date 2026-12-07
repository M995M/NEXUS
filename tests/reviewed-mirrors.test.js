import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mirrorOptions} from '../app/src/downloads/reviewed-mirrors.js';
import {HOMEBREW_SOURCE_ID,mapHomebrewDetail} from '../app/src/catalog/homebrew.js';
import {dreamwebSourceOptions} from '../app/src/downloads/dreamweb.js';
import {enqueueDirectFile} from '../app/src/downloads/packages.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const checksum='ab'.repeat(32);
const mockEntry={id:'open-app',key:HOMEBREW_SOURCE_ID+':open-app',sourceId:HOMEBREW_SOURCE_ID,sourceName:'Homebrew',owner:'example',title:'Original release',metadataOnly:true};
const e=mapHomebrewDetail({schema:3,id:'open-app',status:'available',name:'Original release',license:'MIT',format:'zip',source_repo:'https://github.com/example/app',artifact_url:'https://github.com/example/app/releases/download/v1/open.zip',artifact_name:'open.zip',sha256:checksum,size:300*1024*1024,internalOnly:true},mockEntry).entry;
const now=1700000000000;
const row={provider:'gofile',filename:e.filename,size:e.size,checksum,url:'https://store.gofile.io/download/direct/aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee/open.zip',expiresAt:now/1000+3600};
const base=[{id:'direct',entry:e}];
test('original release gets only exactly matching provider offer',()=>{
  const [m]=mirrorOptions(base,[row],now);
  assert.equal(m.resource,'GoFile');assert.equal(m.entry.downloadUrl,row.url);
  assert.equal(m.entry.checksum,checksum);assert.equal(m.entry.key,e.key);
  assert.equal(m.entry.internalOnly,true);assert.equal(base[0].entry.downloadUrl,e.downloadUrl);
  assert.deepEqual(mirrorOptions(base,[],now),[]);
  for(const diff of [{size:1},{filename:'not-open.zip'},{checksum:'cd'.repeat(32)},{provider:'unknown'},{url:'https://gofile.io/d/test'},{url:'https://store.gofile.io/download/web/a/open.zip'},{url:'https://filecrypt.cc/test.html'}])assert.deepEqual(mirrorOptions(base,[{...row,...diff}],now),[]);
  assert.equal(mirrorOptions(base,[row,row],now).length,1);
});
test('metadata-only and other catalog sources are not converted to download offers',()=>{
  for(const entry of [mockEntry,{...e,sourceId:'dlps',sourceName:'DLPSGames'},{...e,metadataOnly:true},{...e,checksum:null}])assert.deepEqual(mirrorOptions([{entry}],[row],now),[]);
});
test('expired mirror is shown disabled without an entry',()=>{
  const [m]=mirrorOptions(base,[{...row,expiresAt:now/1000}],now);
  assert.equal(m.unavailable,true);assert.equal(m.entry,undefined);
});
test('old original DreamWeb official archive can receive exact mirror, not unverified console file',()=>{
  const opts=dreamwebSourceOptions({id:'wp-168217',sourceId:'d',sourceName:'DLPSGames',key:'d:wp-168217',metadataOnly:true},{id:'d',name:'DLPSGames',url:'https://dlpsgame.com/wp-json/wp/v2/posts?categories=63019',format:'wordpress-metadata',enabled:true});
  const orig=opts[0].entry;
  const [m]=mirrorOptions(opts,[{...row,filename:orig.filename,size:orig.size,checksum:orig.checksum,url:row.url.replace('open.zip',orig.filename)}],now);
  assert.equal(m.entry.downloadUrl.endsWith(orig.filename),true);
  assert.equal(m.entry.platform,'DOS / ScummVM');
});
test('normal queue retains original integrity, rejectHtml and range controls',async()=>{
  const [m]=mirrorOptions(base,[row],now);
  const fs=makeFS(),native=makeDownloads(fs),settings={connections:4,adaptive:true,downloadRoot:'/data'};
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:'/test-q',getSettings:()=>settings,sleep:async()=>{}});
  manager.init();
  const rt={downloads:manager,settings:{get:()=>settings},catalog:{isSyncing:()=>false},storage:{listDrives:()=>[{path:'/data',usable:true}],verifyWritable:()=>({ok:true}),hasSpace:()=>({ok:true}),downloadDir:()=>'/data/homebrew'}};
  const item=enqueueDirectFile(rt,m.entry);
  assert.equal(item.sourceLabel,'GoFile');
  assert.equal(item.destination,'/data/homebrew/open.zip');
  assert.equal(native.log[0].sha256,checksum);
  assert.equal(native.log[0].expectedBytes,e.size);
  assert.equal(native.log[0].rejectHtml,true);
  native.last.finish(); await tick();
  assert.equal(manager.list()[0].state,'done');
});
test('generic Dropbox mirror displays actual host in dropdown and queue',()=>{
  const dropbox={...row,provider:'mirror',url:'https://www.dropbox.com/scl/fi/example/open.zip?rlkey=example&dl=1'};
  const [m]=mirrorOptions(base,[dropbox],now);
  assert.equal(m.resource,'Dropbox');assert.equal(m.entry.source,'Dropbox');
  assert.equal(m.entry.downloadUrl,dropbox.url);
  assert.match(m.id,/^reviewed-mirror-/);
  const [spoof]=mirrorOptions(base,[{...dropbox,url:'https://dropbox.com.example.org/open.zip'}],now);
  assert.equal(spoof.resource,'dropbox.com.example.org');
});
