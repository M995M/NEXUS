// Node >=18, runs the actual page adapter against a temporary local server.
// No real game data, no external traffic, no challenge handling.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createPageServer,bytes} from './nexus-page-server.mjs';
const code=await readFile(new URL('../src/downloads/page-test.js',import.meta.url));
const {inspectPageTest,pageTestPackage,PAGE_TEST_ORIGIN,PAGE_LARGE_BYTES,PAGE_LARGE_SHA256}=await import('data:text/javascript;base64,'+code.toString('base64'));
const server=createPageServer({waitMs:2100,largeDelayMs:0});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(8774,'127.0.0.1',resolve);});
const Http={request:async(url,options)=>{
  assert.equal(options.method,'GET');
  const r=await fetch(url,{redirect:'follow'});
  const body=await r.text();
  assert.ok(body.length<=options.maxBytes);
  return {status:r.status,url:r.url,headers:Object.fromEntries(r.headers),body};
}};
try{
  const open=await inspectPageTest(Http,'button');
  assert.equal(open.kind,'ready');
  const pkg=pageTestPackage(open);
  const file=await fetch(pkg.mirrors[0].urls[0]);
  assert.equal(file.status,200);
  assert.deepEqual(Buffer.from(await file.arrayBuffer()),bytes);
  console.log('PASS: public HTML Download link -> exact synthetic file bytes');
  const session='test'+Date.now().toString(36);
  const wait=await inspectPageTest(Http,'wait',session);
  assert.equal(wait.kind,'waiting');
  assert.throws(()=>pageTestPackage(wait));
  assert.equal((await fetch(PAGE_TEST_ORIGIN+'/files/wait-'+session+'.bin')).status,403);
  console.log('PASS: timer starts; server refuses access before its deadline');
  await new Promise(resolve=>setTimeout(resolve,Math.max(0,wait.until-Date.now())+100));
  const ready=await inspectPageTest(Http,'wait',session);
  assert.equal(ready.kind,'ready');
  const delayed=await fetch(pageTestPackage(ready).mirrors[0].urls[0]);
  assert.equal(delayed.status,200);
  assert.deepEqual(Buffer.from(await delayed.arrayBuffer()),bytes);
  console.log('PASS: after full server timer -> exact synthetic file bytes');
  for(const [mode,kind] of [['challenge','verification'],['captcha','verification'],['unknown','html']]){
    const response=await inspectPageTest(Http,mode);
    assert.equal(response.kind,kind);
    assert.throws(()=>pageTestPackage(response));
    console.log('PASS: '+mode+' -> '+kind+'; no downloadable file');
  }
  const large=pageTestPackage(await inspectPageTest(Http,'large'));
  assert.equal(large.total,300*1024*1024);
  assert.equal(large.parts[0].checksum,PAGE_LARGE_SHA256);
  const largeUrl=large.mirrors[0].urls[0];
  const head=await fetch(largeUrl,{method:'HEAD'});
  assert.equal(head.status,200);
  assert.equal(Number(head.headers.get('content-length')),PAGE_LARGE_BYTES);
  assert.equal(head.headers.get('accept-ranges'),'bytes');
  const etag=head.headers.get('etag');
  assert.ok(etag);
  const probe=await fetch(largeUrl,{headers:{Range:'bytes=0-0'}});
  assert.equal(probe.status,206);
  assert.equal(probe.headers.get('content-range'),'bytes 0-0/'+PAGE_LARGE_BYTES);
  assert.equal(probe.headers.get('etag'),etag);
  assert.deepEqual(Buffer.from(await probe.arrayBuffer()),Buffer.from([0]));
  const rangeSize=2*1024*1024;
  const range=await fetch(largeUrl,{headers:{Range:'bytes='+rangeSize+'-'+(2*rangeSize-1),'If-Range':etag}});
  assert.equal(range.status,206);
  assert.equal(range.headers.get('content-range'),'bytes '+rangeSize+'-'+(2*rangeSize-1)+'/'+PAGE_LARGE_BYTES);
  const rangeBody=Buffer.from(await range.arrayBuffer());
  assert.equal(rangeBody.length,rangeSize);
  assert.equal(rangeBody[0],0);
  assert.equal(rangeBody[rangeSize-1],255);
  console.log('PASS: native-style one-byte probe and 2 MiB bounded range with stable ETag');
  // Interrupt a full response, then request the remaining portion using Range.
  // Non-aligned split validates offsets as well as exact length and SHA-256.
  const hash=createHash('sha256');
  let received=0;
  let first=await fetch(largeUrl);
  const split=32*1024*1024+17;
  assert.equal(first.status,200);
  const reader=first.body.getReader();
  while(received<split){
    const {value,done}=await reader.read();
    assert.equal(done,false);
    const part=value.subarray(0,Math.min(value.length,split-received));
    hash.update(part);received+=part.length;
  }
  await reader.cancel();
  const second=await fetch(largeUrl,{headers:{Range:'bytes='+received+'-','If-Range':etag}});
  assert.equal(second.status,206);
  assert.equal(second.headers.get('content-range'),'bytes '+split+'-'+(PAGE_LARGE_BYTES-1)+'/'+PAGE_LARGE_BYTES);
  for await(const part of second.body){hash.update(part);received+=part.length;}
  assert.equal(received,PAGE_LARGE_BYTES);
  assert.equal(hash.digest('hex'),PAGE_LARGE_SHA256);
  const invalid=await fetch(largeUrl,{headers:{Range:'bytes='+PAGE_LARGE_BYTES+'-'}});
  assert.equal(invalid.status,416);
  await invalid.arrayBuffer();
  console.log('PASS: 300 MiB HEAD, interrupted GET, Range resume (206), exact SHA-256, invalid Range (416)');
  console.log('All page protocol tests passed.');
} finally { await new Promise(resolve=>server.close(resolve)); }
