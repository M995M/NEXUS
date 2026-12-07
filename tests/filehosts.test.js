import {test} from 'node:test';
import assert from 'node:assert/strict';
import {FILEHOSTS,filehostOptions,validateFilehostLink,buildFilehostOption,filehostDraft} from '../app/src/downloads/filehosts.js';
import {validatePackage,enqueueDirectFile,enqueuePackage,demoPackage} from '../app/src/downloads/packages.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const G=1024**3;
const example={url:'https://files.example.org/authorized-test.bin',filename:'authorized-test.bin',size:1024};
function rig(root='/data',free=4*G){
  const fs=makeFS({usage:{[root]:{free,total:free*2}}});
  const native=makeDownloads(fs),settings={connections:4,adaptive:true,downloadRoot:root};
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:'/test-q',getSettings:()=>settings,sleep:async()=>{}});
  manager.init();
  const rt={downloads:manager,settings:{get:()=>settings},catalog:{isSyncing:()=>false},storage:{
    listDrives:()=>[{path:root,usable:true}],verifyWritable:()=>({ok:true}),
    hasSpace:(p,n)=>({ok:n<=free}),downloadDir:r=>r+'/homebrew'
  }};
  return {fs,native,manager,rt};
}

test('all eleven provider labels present; unconfigured links never queue by themselves',()=>{
  assert.deepEqual(FILEHOSTS.map(x=>x.id),['akirabox','rootz','data','vikingfile','mediafire','1file','gofile','mirror','dith','lets','buzz']);
  const opts=filehostOptions();
  assert.equal(opts.length,12);
  for(const o of opts.slice(1)){
    assert.equal(o.unavailable,true);
    assert.equal(o.editable,true);
    assert.equal(o.entry,undefined);
  }
  assert.equal(opts[0].entry.checksum,null);
  assert.equal(opts[0].entry.size,10198532);
});
for(const p of FILEHOSTS)test(p.label+' configured direct-file transport, no hash required (mock native API)',async()=>{
  const opts=filehostOptions({[p.id]:example});
  const option=opts.find(o=>o.providerId===p.id);
  assert.equal(option.entry.checksum,null);
  assert.equal(option.entry.source,p.label);
  assert.equal(option.unavailable,undefined);
  assert.equal(filehostDraft(p.id,{[p.id]:example}),example);
  const {rt,native,manager}=rig();
  const job=enqueueDirectFile(rt,option.entry);
  assert.equal(job.sourceLabel,p.label);
  assert.equal(job.destination,'/data/homebrew/authorized-test.bin');
  assert.equal(native.log[0].sha256,undefined);
  assert.equal(native.log[0].expectedBytes,1024);
  assert.equal(native.log[0].rejectHtml,true);
  native.last.progress(512,1024);
  assert.equal(manager.list()[0].percent,50);
  native.last.finish();await tick();
  assert.equal(manager.list()[0].state,'done');
});
test('unknown size and known optional checksum',async()=>{
  const {rt,native,manager}=rig('/mnt/ext1');
  const hash='AB'.repeat(32);
  const opt=buildFilehostOption(FILEHOSTS[0],{...example,size:null,checksum:hash});
  enqueueDirectFile(rt,opt.entry);
  assert.equal(native.log[0].expectedBytes,undefined);
  assert.equal(native.log[0].sha256,hash.toLowerCase());
  assert.equal(native.log[0].destination,'/mnt/ext1/homebrew/authorized-test.bin');
  native.last.finish();await tick();
  assert.equal(manager.list()[0].state,'done');
});
test('invalid URL, name, size/hash, and HTML/container links',()=>{
  for(const url of [
    'http://example.org/a.zip','https://dlpsgame.com/example/','https://filecrypt.cc/Container/example.html',
    'https://www.mediafire.com/file/abc/test.zip','https://gofile.io/d/example','https://buzzheavier.com/f/example',
    'https://user:secret@example.com/x.zip','https://127.0.0.1/x.zip','https://example.com/a.html'
  ])assert.throws(()=>validateFilehostLink({...example,url}));
  for(const filename of ['../test.zip','con.zip','test.part','test.html','bad/path.zip',''])assert.throws(()=>validateFilehostLink({...example,filename}));
  assert.throws(()=>validateFilehostLink({...example,size:-1}));
  assert.throws(()=>validateFilehostLink({...example,checksum:'wrong'}));
  assert.equal(validateFilehostLink({...example,checksum:''}).checksum,null);
});
test('HTML rejection even with no supplied hash',async()=>{
  const {rt,native,manager}=rig();
  enqueueDirectFile(rt,filehostOptions()[0].entry);
  assert.equal(native.log[0].sha256,undefined);
  assert.equal(native.log[0].rejectHtml,true);
  native.last.fail('Unexpected HTML response');await tick();
  assert.equal(manager.list()[0].state,'failed');
  assert.equal(native.log.length,1);
});
test('authorized multi-part package accepts missing SHA, verifies supplied hash',async()=>{
  const {rt,native,manager}=rig();
  const pkg={
    id:'test-package', title:'Original test files',license:'Original test files',
    parts:[{filename:'a.bin',size:1},{filename:'b.bin',size:1,checksum:'ab'.repeat(32)}],
    mirrors:[{id:'one',label:'Direct HTTPS',urls:['https://example.org/a.bin','https://example.org/b.bin']}]
  };
  assert.equal(validatePackage(pkg).total,2);
  assert.throws(()=>validatePackage({...pkg,parts:[{filename:'a.bin',size:1,checksum:'invalid'}]}));
  const result=enqueuePackage(rt,pkg,'one');
  assert.equal(result.count,2);
  assert.equal(native.log[0].sha256,undefined);
  assert.equal(native.log[0].rejectHtml,true);
  native.last.finish();await tick();
  assert.equal(native.log[1].sha256,pkg.parts[1].checksum);
  native.last.finish();await tick();
  assert.deepEqual(manager.list().map(x=>x.state),['done','done']);
  assert.ok(demoPackage().parts.every(x=>x.checksum));
});
