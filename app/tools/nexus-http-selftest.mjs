// Self-contained local HTTP diagnostic. No external servers, no real games,
// no bypass of access checks. Run with Node.js >= 18.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
// Load the actual pure JS module as ESM, independent of user's package.json.
const code=await readFile(new URL('../src/downloads/download-response.js',import.meta.url));
const {checkDirectSource,classifyResponse}=await import('data:text/javascript;base64,'+code.toString('base64'));
const bytes=Buffer.from('NEXUS original synthetic test file\n');
const routes={
  '/redirect':{status:302,headers:{location:'/redirect-2'}},
  '/redirect-2':{status:307,headers:{location:'/test.bin'}},
  '/test.bin':{status:200,headers:{'content-type':'application/octet-stream','content-disposition':'attachment; filename="test.bin"','content-length':String(bytes.length)},body:bytes},
  '/html':{status:200,headers:{'content-type':'text/html'},body:Buffer.from('<html><body>Not a file.</body></html>')},
  '/challenge':{status:403,headers:{'content-type':'text/html','cf-mitigated':'challenge'},body:Buffer.from('<html><body>Simulated challenge; no automatic continuation.</body></html>')},
  '/denied':{status:403,headers:{'content-type':'text/html'}},
  '/rate':{status:429,headers:{'retry-after':'60'}},
  '/head-not-supported':{status:405}
};
const server=createServer((req,res)=>{
  const route=routes[req.url]||{status:404};
  res.writeHead(route.status,route.headers||{});
  res.end(req.method==='HEAD'?undefined:route.body);
});
await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
try {
  const base='http://127.0.0.1:'+server.address().port;
  const Http={request:async(url,options)=>{
    assert.equal(options.method,'HEAD');
    const r=await fetch(url,{method:'HEAD',redirect:'follow'});
    return {status:r.status,url:r.url,headers:Object.fromEntries(r.headers)};
  }};
  for(const [path,kind] of [
    ['/test.bin','file'],['/redirect','file'],['/html','html'],
    ['/challenge','challenge'],['/denied','denied'],['/rate','rate-limit'],
    ['/head-not-supported','unknown'],['/missing','http-error']
  ]){
    const result=await checkDirectSource(Http,base+path);
    assert.equal(result.kind,kind,path);
    if(path==='/redirect')assert.equal(result.redirected,true);
    console.log(path+' -> '+result.message);
  }
  // Real local transfer through the standard redirect chain. We do not send
  // any file bytes from other projects or attempt to pass the challenge route.
  const final=await fetch(base+'/redirect',{redirect:'follow'});
  assert.equal(final.status,200);
  assert.equal(final.redirected,true);
  assert.deepEqual(Buffer.from(await final.arrayBuffer()),bytes);
  assert.equal(classifyResponse({status:302,headers:{location:'/test.bin'}},base).kind,'redirect');
  console.log('PASS: redirect chain returned exact synthetic file bytes; HTML and challenge were not accepted as files.');
} finally { await new Promise(resolve=>server.close(resolve)); }
