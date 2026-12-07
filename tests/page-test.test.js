import {test} from 'node:test';
import assert from 'node:assert/strict';
import {inspectPageTest,pageTestPackage,pageTestUrl,PAGE_TEST_ORIGIN,isPageTestFile} from '../app/src/downloads/page-test.js';
import {validatePackage,enqueuePackage} from '../app/src/downloads/packages.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
const simulated=(status,body,headers={})=>({request:async()=>({status,body,headers})});
const anchor=path=>'<a data-nexus-download href="'+path+'">Download</a>';
test('recognized public test link; rejects unrelated and external HTML',async()=>{
  for(const path of ['/files/nexus-page-test.bin','https://outside.example/test.zip','/something-else','//outside.example/file.bin']){
    const r=await inspectPageTest(simulated(200,anchor(path),{'content-type':'text/html'}),'button');
    assert.equal(r.kind,path==='/files/nexus-page-test.bin'?'ready':'html');
  }
  assert.equal((await inspectPageTest(simulated(200,'<button>Download</button>'),'button')).kind,'html');
  assert.equal(isPageTestFile(PAGE_TEST_ORIGIN+'/files/nexus-page-test.bin?x=1'),false);
});
test('waiting uses server announced interval, rejects early and malformed responses',async()=>{
  const ready=await inspectPageTest(simulated(202,'<p data-nexus-wait="5">Waiting</p>',{'Retry-After':'7'}),'wait','abc',()=>1000);
  assert.equal(ready.until,8000);
  assert.throws(()=>pageTestPackage(ready));
  assert.equal((await inspectPageTest(simulated(202,'<p data-nexus-wait="999">Waiting</p>'),'wait','abc')).kind,'error');
  assert.throws(()=>pageTestUrl('wait','../a'));
});
test('provider checks take precedence over a marked test link',async()=>{
  const body=anchor('/files/nexus-page-test.bin');
  assert.equal((await inspectPageTest(simulated(200,body,{'cf-mitigated':'challenge'}),'button')).kind,'verification');
  assert.equal((await inspectPageTest(simulated(403,body),'button')).kind,'verification');
  assert.equal((await inspectPageTest(simulated(429,body),'button')).kind,'error');
  assert.equal((await inspectPageTest({request:async()=>({status:200,url:'https://outside.example/',body})},'button')).kind,'error');
});
test('test packages use existing queue, exact size and rejectHtml; no hash required',async()=>{
  const root='/data',free=4*1024**3;
  const fs=makeFS({usage:{[root]:{free,total:free*2}}}),native=makeDownloads(fs);
  const settings={downloadRoot:root,connections:1};
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:'/test-q',getSettings:()=>settings,sleep:async()=>{}});
  manager.init();
  const rt={downloads:manager,settings:{get:()=>settings},catalog:{isSyncing:()=>false},storage:{
    listDrives:()=>[{path:root,usable:true}],verifyWritable:()=>({ok:true}),hasSpace:()=>({ok:true}),downloadDir:r=>r+'/homebrew'
  }};
  const result=await inspectPageTest(simulated(200,anchor('/files/nexus-page-test.bin')),'button');
  const pkg=pageTestPackage(result);
  assert.equal(validatePackage(pkg,{demo:true}).total,1024);
  assert.throws(()=>validatePackage(pkg));
  assert.throws(()=>validatePackage({...pkg,mirrors:[{...pkg.mirrors[0],urls:[PAGE_TEST_ORIGIN+'/page']}]},{demo:true}));
  const queued=enqueuePackage(rt,pkg,'local-page');
  assert.equal(queued.count,1);
  assert.equal(native.log[0].rejectHtml,true);
  assert.equal(native.log[0].expectedBytes,1024);
  assert.equal(native.log[0].sha256,undefined);
  native.last.finish();await tick();
  assert.equal(manager.list()[0].state,'done');
});
test('large mode recognizes only its own file; fixed 300 MiB package',async()=>{
  const largePath='/files/nexus-large-test.bin';
  assert.equal((await inspectPageTest(simulated(200,anchor(largePath)),'button')).kind,'html');
  assert.equal((await inspectPageTest(simulated(200,anchor('/files/nexus-page-test.bin')),'large')).kind,'html');
  const ready=await inspectPageTest(simulated(200,anchor(largePath)),'large');
  assert.equal(ready.kind,'ready');
  const pkg=pageTestPackage(ready);
  assert.equal(pkg.parts[0].filename,'nexus-large-test.bin');
  assert.equal(validatePackage(pkg,{demo:true}).total,300*1024*1024);
  assert.match(pkg.parts[0].checksum,/^[a-f0-9]{64}$/);
  assert.equal(isPageTestFile(PAGE_TEST_ORIGIN+largePath+'?url=https://foo.example/'),false);
});
