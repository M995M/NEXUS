// Diagnostic only. Follows the framework's ordinary HTTP redirects.
// Never executes HTML, solves challenges, extracts cookies or changes URLs.
function header(headers,name) {
  if(!headers)return '';
  for(const key of Object.keys(headers))if(key.toLowerCase()===name)return String(headers[key]||'').trim();
  return '';
}
export function classifyResponse(response,requestedUrl) {
  if(!response||!Number.isInteger(response.status))return {kind:'unknown',message:'No valid HTTP response'};
  const status=response.status;
  const type=header(response.headers,'content-type').toLowerCase().split(';')[0].trim();
  const redirected=typeof response.url==='string' && response.url!==requestedUrl;
  const base={status,type,redirected};
  if(header(response.headers,'cf-mitigated').toLowerCase()==='challenge')
    return {...base,kind:'challenge',message:'Browser verification required (Cloudflare challenge)'};
  if(status===401||status===403)
    return {...base,kind:'denied',message:'HTTP '+status+': provider denied access or requires browser verification'};
  if(status===429)return {...base,kind:'rate-limit',message:'HTTP 429: provider rate limit; try again later'};
  if(status===405||status===501)return {...base,kind:'unknown',message:'Provider does not support HEAD; file download not checked'};
  if(status>=300&&status<400)return {...base,kind:'redirect',message:'HTTP '+status+': redirect did not reach a final file response'};
  if(status<200||status>=300)return {...base,kind:'http-error',message:'HTTP '+status+': provider returned an error'};
  if(type==='text/html'||type==='application/xhtml+xml')
    return {...base,kind:'html',message:'HTTP '+status+': HTML page, not a file'};
  if(status===204||header(response.headers,'content-length')==='0')
    return {...base,kind:'unknown',message:'Empty HEAD response; file not confirmed'};
  const disposition=header(response.headers,'content-disposition');
  if(type==='application/octet-stream'||/^application\/(?:zip|x-zip-compressed|x-rar-compressed|vnd\.rar|x-7z-compressed|x-tar|gzip|x-gzip)$/.test(type)||/^attachment(?:;|$)/i.test(disposition))
    return {...base,kind:'file',message:'HTTP '+status+(redirected?' after redirect':'')+': file response (HEAD only)'};
  return {...base,kind:'unknown',message:'HTTP '+status+': response type not confirmed; native downloader will check'};
}
export async function checkDirectSource(Http,url) {
  // HEAD is opt-in. Some one-time/private provider links may be consumed or
  // reject HEAD, so never require this check before the actual download.
  if(!Http||typeof Http.request!=='function')return {kind:'unknown',message:'HTTP diagnostics unavailable'};
  try {
    const response=await Http.request(url,{method:'HEAD',maxBytes:4096});
    return classifyResponse(response,url);
  } catch(e) {return {kind:'unknown',message:'HEAD request failed; provider or network unavailable'};}
}
export function classifyDownloadError(error) {
  const message=String(error&&error.message||error||'Download failed');
  const corrupt=/sha-?256|checksum|\bhtml\b/i.test(message);
  const denied=/provider denied|browser verification|verification required|cloudflare|captcha|\b(?:HTTP(?: status)?\s*[:=]?\s*)?(?:401|403)\b/i.test(message);
  const rate=/\b429\b|rate limit|too many requests/i.test(message);
  const noSpace=/free space/i.test(message);
  return {message,stopRetry:corrupt||denied||rate||noSpace,discardPartial:corrupt};
}
