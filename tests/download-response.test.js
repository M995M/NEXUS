import {test} from 'node:test';
import assert from 'node:assert/strict';
import {classifyResponse,checkDirectSource,classifyDownloadError} from '../app/src/downloads/download-response.js';
import {createDownloadManager} from '../app/src/downloads/manager.js';
import {filehostOptions} from '../app/src/downloads/filehosts.js';
import {makeFS,makeDownloads,tick} from './helpers.js';
test('classify only the final response, not the redirect target string',async()=>{
  const url='https://example.org/redirect';
  const Http={request:async(u,opts)=>{
    assert.equal(u,url);
    assert.deepEqual(opts,{method:'HEAD',maxBytes:4096});
    return {status:200,url:'https://example.org/file',headers:{'Content-Type':'application/zip','content-length':'12345'}};
  }};
  assert.deepEqual(await checkDirectSource(Http,url),{status:200,type:'application/zip',redirected:true,kind:'file',message:'HTTP 200 after redirect: file response (HEAD only)'});
  assert.equal(classifyResponse({status:200,headers:{'content-type':'text/html; charset=utf-8'}},url).kind,'html');
  assert.equal(classifyResponse({status:200,headers:{'cf-mitigated':'challenge'}},url).kind,'challenge');
  assert.equal(classifyResponse({status:403},url).kind,'denied');
  assert.equal(classifyResponse({status:429},url).kind,'rate-limit');
  assert.equal(classifyResponse({status:405},url).kind,'unknown');
  assert.equal(classifyResponse({status:200,headers:{}},url).kind,'unknown');
  assert.equal((await checkDirectSource({request:async()=>{throw new Error('offline');}},url)).kind,'unknown');
});
for(const msg of [
  'HTTP 403','provider denied the file; link expired or browser verification required','Cloudflare challenge','HTTP 429','Unexpected HTML response'
])test('no extra retries on '+msg,async()=>{
  const fs=makeFS(),native=makeDownloads(fs);
  const manager=createDownloadManager({FileSystem:fs,Downloads:native,dir:'/test-q',getSettings:()=>({downloadRoot:'/data',connections:1}),sleep:async()=>{}});
  manager.init();
  const item=manager.add(filehostOptions()[0].entry,'/data/homebrew');
  assert.equal(native.log[0].rejectHtml,true);
  assert.equal(native.log[0].sha256,undefined);
  fs.files.set(item.destination+'.part','partial');
  native.last.fail(msg);
  await tick();
  assert.equal(manager.list()[0].state,'failed');
  assert.equal(manager.list()[0].retries,0);
  assert.equal(native.log.length,1);
  assert.equal(fs.exists(item.destination+'.part'),!/html/i.test(msg));
});
test('network timeout remains retryable',()=>assert.equal(classifyDownloadError('Connection timeout').stopRetry,false));
