// Explicit, local-only test protocol. Not a third-party page resolver.
// No executable HTML, cookies, hidden tokens, CAPTCHA or challenge handling.
export const PAGE_TEST_ORIGIN='http://127.0.0.1:8774';
export const PAGE_TEST_ID='nexus-page-test';
export const PAGE_TEST_NAME='nexus-page-test.bin';
export const PAGE_TEST_BYTES=1024;
export const PAGE_LARGE_NAME='nexus-large-test.bin';
export const PAGE_LARGE_BYTES=300*1024*1024;
export const PAGE_LARGE_SHA256='c94f9518a31d14b56d671b997ff6d3c99dc5dd58109f0c409b60f21bd748e6ea';
const MAX_PAGE_BYTES=16384;
const sessionPattern=/^[a-z0-9]{1,48}$/;
const paths={button:'/page',large:'/large',challenge:'/challenge',captcha:'/captcha',unknown:'/unknown'};
export function pageTestUrl(mode,session=''){
  if(mode==='wait'){
    if(!sessionPattern.test(session))throw new Error('Invalid test session');
    return PAGE_TEST_ORIGIN+'/wait/'+session;
  }
  if(!Object.prototype.hasOwnProperty.call(paths,mode))throw new Error('Unknown test scenario');
  return PAGE_TEST_ORIGIN+paths[mode];
}
export function isPageTestFile(url){
  if(typeof url!=='string'||!url.startsWith(PAGE_TEST_ORIGIN))return false;
  return /^\/files\/(?:nexus-page-test|nexus-large-test|wait-[a-z0-9]{1,48})\.bin$/.test(url.slice(PAGE_TEST_ORIGIN.length));
}
function header(headers,name){
  if(!headers)return '';
  for(const key of Object.keys(headers))if(key.toLowerCase()===name)return String(headers[key]||'').trim();
  return '';
}
async function readBody(response){
  const text=typeof response.body==='string'?response.body:typeof response.text==='function'?await response.text():'';
  if(typeof text!=='string'||text.length>MAX_PAGE_BYTES)throw new Error('Invalid test page body');
  return text;
}
export async function inspectPageTest(Http,mode,session='',now=Date.now,onStage=()=>{}){
  const url=pageTestUrl(mode,session);
  try{
    if(!Http||typeof Http.request!=='function')throw new Error('HTTP unavailable');
    onStage('Waiting for HTTP response...');
    const res=await Http.request(url,{method:'GET',maxBytes:MAX_PAGE_BYTES});
    onStage('Reading HTTP status...');
    if(!res||!Number.isInteger(res.status))throw new Error('No HTTP response');
    if(res.url&&res.url!==url)return {kind:'error',message:'Unexpected redirect from test page'};
    const type=header(res.headers,'content-type').toLowerCase().split(';')[0];
    const cf=header(res.headers,'cf-mitigated').toLowerCase();
    if(cf==='challenge')return {kind:'verification',message:'Browser verification required. No file requested.'};
    if(res.status===429)return {kind:'error',message:'HTTP 429: rate limit. No automatic retries.'};
    if(res.status===401||res.status===403){
      return {kind:'verification',message:'HTTP '+res.status+': access denied or browser verification required. No file requested.'};
    }
    if(![200,202].includes(res.status)||type&&type!=='text/html')
      return {kind:'error',message:'Unexpected test response: HTTP '+res.status};
    onStage('Reading HTML body...');
    const body=await readBody(res);
    onStage('Checking page markup...');
    if(res.status===202){
      // A cooperating server explicitly announces its waiting period.
      const m=/<p data-nexus-wait="([1-9][0-9]{0,2})">Waiting<\/p>/.exec(body);
      const h=header(res.headers,'retry-after');
      if(!m||mode!=='wait'||(h&&!/^\d{1,3}$/.test(h)))return {kind:'error',message:'Unrecognized waiting page'};
      const seconds=Math.max(Number(m[1]),Number(h)||0);
      if(seconds>300)return {kind:'error',message:'Delay too long for this test'};
      return {kind:'waiting',until:now()+seconds*1000,message:'Server requests a wait before download'};
    }
    // This exact public anchor is part of the test server's agreed markup.
    // Unknown pages and arbitrary external links never become downloads.
    const expected=mode==='wait'?'/files/wait-'+session+'.bin':mode==='large'?'/files/'+PAGE_LARGE_NAME:'/files/nexus-page-test.bin';
    const match=/<a data-nexus-download href="([^"]+)">Download<\/a>/.exec(body);
    if(!['button','wait','large'].includes(mode)||!match||match[1]!==expected)return {kind:'html',message:'HTML received, but no recognized download button'};
    const fileUrl=PAGE_TEST_ORIGIN+expected;
    if(!isPageTestFile(fileUrl))return {kind:'error',message:'Invalid test file path'};
    return {kind:'ready',fileUrl,message:'Public Download button found. Ready to queue test file.'};
  }catch(e){return {kind:'error',message:'Test page unavailable: start the local demo server, then retry.'};}
}
export function pageTestPackage(result){
  if(!result||result.kind!=='ready'||!isPageTestFile(result.fileUrl))throw new Error('No ready test file');
  const large=result.fileUrl===PAGE_TEST_ORIGIN+'/files/'+PAGE_LARGE_NAME;
  const size=large?PAGE_LARGE_BYTES:PAGE_TEST_BYTES;
  return {id:PAGE_TEST_ID,title:large?'NEXUS 300 MB download test':'NEXUS page download test',edition:'Original test file',
    license:'Original synthetic test data',demo:true,total:size,
    parts:[{filename:large?PAGE_LARGE_NAME:PAGE_TEST_NAME,size,...(large?{checksum:PAGE_LARGE_SHA256}:{})}],
    mirrors:[{id:'local-page',label:'Local HTML test',urls:[result.fileUrl]}]};
}
