// Loopback-only test server. No games, arbitrary file access or proxying.
// Start in a second WSL terminal: node tools/nexus-page-server.mjs
import {createServer} from 'node:http';
import {pathToFileURL} from 'node:url';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {setTimeout as delay} from 'node:timers/promises';
export const bytes=Buffer.alloc(1024,65);
export const largeSize=300*1024*1024;
const chunkSize=128*1024;
const pattern=Buffer.alloc(chunkSize+256);
for(let i=0;i<pattern.length;i++)pattern[i]=i%256;
const etag='"nexus-original-test-300mib-v1"';
function parseRange(value,size){
  const m=/^bytes=(\d*)-(\d*)$/.exec(value);
  if(!m||(!m[1]&&!m[2]))return null;
  let start=m[1]?Number(m[1]):Math.max(0,size-Number(m[2]));
  let end=m[1]&&m[2]?Math.min(Number(m[2]),size-1):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||
     start<0||start>=size||end<start)return null;
  return {start,end};
}
async function* generateBytes(start,end,delayMs){
  for(let offset=start;offset<=end;){
    const count=Math.min(chunkSize,end-offset+1);
    const begin=offset%256;
    yield pattern.subarray(begin,begin+count);
    offset+=count;
    if(delayMs&&offset<=end)await delay(delayMs);
  }
}
function serveLarge(req,res,delayMs,log){
  const headers={'Content-Type':'application/octet-stream',
    'Content-Disposition':'attachment; filename="nexus-large-test.bin"',
    'Accept-Ranges':'bytes','ETag':etag,'Cache-Control':'no-store'};
  let start=0,end=largeSize-1,status=200;
  if(req.method==='GET'&&req.headers.range&&(!req.headers['if-range']||req.headers['if-range']===etag)){
    const range=parseRange(req.headers.range,largeSize);
    if(!range){
      res.writeHead(416,{...headers,'Content-Range':'bytes */'+largeSize,'Content-Length':'0'});
      return res.end();
    }
    start=range.start;end=range.end;status=206;
    headers['Content-Range']='bytes '+start+'-'+end+'/'+largeSize;
  }
  res.writeHead(status,{...headers,'Content-Length':String(end-start+1)});
  log(req.method+' /files/nexus-large-test.bin -> '+status+
      (status===206?' bytes '+start+'-'+end:'')+' | Range: '+(req.headers.range||'-')+' | If-Range: '+(req.headers['if-range']||'-'));
  if(req.method==='HEAD')return res.end();
  pipeline(Readable.from(generateBytes(start,end,delayMs)),res).catch(e=>{
    // A canceled native task is normal (Pause). The next request can use Range.
    if(!['ERR_STREAM_PREMATURE_CLOSE','ECONNRESET','EPIPE','ABORT_ERR'].includes(e.code))
      log('Large test stream: '+e.message);
  });
}
export function createPageServer({waitMs=5000,now=Date.now,largeDelayMs=50,log=()=>{}}={}){
  const sessions=new Map();
  return createServer((req,res)=>{
    const send=(status,html,headers={})=>{
      res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',...headers});
      res.end(req.method==='HEAD'?undefined:'<!doctype html><html><body>'+html+'</body></html>');
    };
    const download=path=>send(200,'<a data-nexus-download href="'+path+'">Download</a>');
    const file=()=>{
      res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':String(bytes.length),'Content-Disposition':'attachment; filename="nexus-page-test.bin"'});
      res.end(req.method==='HEAD'?undefined:bytes);
    };
    if(!['GET','HEAD'].includes(req.method))return send(405,'Method not supported');
    const path=req.url;
    if(path==='/page')return download('/files/nexus-page-test.bin');
    if(path==='/large')return download('/files/nexus-large-test.bin');
    if(path==='/files/nexus-large-test.bin')return serveLarge(req,res,largeDelayMs,log);
    if(path==='/files/nexus-page-test.bin')return file();
    if(path==='/challenge')return send(403,'Simulated browser check. No real Cloudflare interaction.',{'cf-mitigated':'challenge'});
    if(path==='/captcha')return send(403,'Simulated CAPTCHA. No continuation.');
    if(path==='/unknown')return send(200,'<p>This is not a supported download page.</p>');
    if(path==='/rate')return send(429,'Rate limited',{'Retry-After':'60'});
    const wait=/^\/wait\/([a-z0-9]{1,48})$/.exec(path);
    if(wait){
      const id=wait[1];
      if(!sessions.has(id)){
        if(sessions.size>=500)return send(429,'Restart the local test server');
        sessions.set(id,now()+waitMs);
      }
      const remaining=Math.ceil((sessions.get(id)-now())/1000);
      if(remaining>0)return send(202,'<p data-nexus-wait="'+remaining+'">Waiting</p>',{'Retry-After':String(remaining)});
      return download('/files/wait-'+id+'.bin');
    }
    const delayed=/^\/files\/wait-([a-z0-9]{1,48})\.bin$/.exec(path);
    if(delayed){
      if(!sessions.has(delayed[1])||now()<sessions.get(delayed[1]))return send(403,'The waiting period has not ended.');
      return file();
    }
    return send(404,'Not found');
  });
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const server=createPageServer({log:console.log});
  server.on('error',e=>{console.error('Local test server failed:',e.message);process.exitCode=1;});
  server.listen(8774,'127.0.0.1',()=>console.log('NEXUS page test: http://127.0.0.1:8774 (300 MiB / Range enabled; Ctrl+C to stop)'));
}
