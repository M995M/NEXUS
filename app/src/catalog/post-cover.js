// Extract only a display-image URL from a public WordPress post's rendered
// content. This module never executes HTML or follows anchor / download URLs.
// A quote-aware scanner works on the native QuickJS runtime without a DOM.
const MAX_HTML = 768 * 1024;
const MAX_URL = 2048;
const ENTITY = {amp:'&',quot:'"',apos:"'",lt:'<',gt:'>'};
const IGNORE = /\b(?:secure-data|su-spoiler-content|download[-_ ]?(?:button|link|box|badge)|filehost|advertisement|advertising|avatar|emoji|smiley|spinner|placeholder|tracking[-_ ]?pixel|site[-_ ]?logo|social[-_ ]?icon)\b/i;
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)$/i;
const CONTAINER = /^(article|section|div|figure|picture|aside|nav|footer|header|button|form|span|a|p|blockquote|ul|ol|li|table|tbody|tr|td|center)$/i;

function decode(value) {
  return String(value || '').replace(/&(#x[0-9a-f]+|#[0-9]+|amp|quot|apos|lt|gt);/gi,(whole,key)=>{
    if(key[0]!=='#')return ENTITY[key.toLowerCase()] || whole;
    const n=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):parseInt(key.slice(1),10);
    return n>=32&&n<=0x10ffff&&!(n>=0xd800&&n<=0xdfff)?String.fromCodePoint(n):'';
  }).trim();
}
function attrs(raw) {
  const values=Object.create(null);
  const re=/([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+)))?/g;
  let m;const body=raw.replace(/^<\/?[a-z][\w:-]*/i,'');
  while((m=re.exec(body))) {
    const name=m[1].toLowerCase();
    if(!(name in values)) values[name]=m[2]??m[3]??m[4]??'';
  }
  return values;
}
function imageUrl(raw,origin) {
  let url=decode(raw);
  if(!url||/[\x00-\x20\x7f<>"'\x60]/.test(url))return null;
  if(url.startsWith('//')) url='https:'+url;
  else if(url.startsWith('/')&&origin)url=origin+url;
  if(url.length>MAX_URL||!/^https:\/\/[^\s@\\#?]+(?:\?[^\s@\\#]*)?$/i.test(url))return null;
  const path=url.split('?')[0];
  if(!/\.(?:jpe?g|png)$/i.test(path))return null;
  const basename=path.slice(path.lastIndexOf('/')+1).replace(/\.[a-z]+$/i,'');
  // WordPress lazy placeholders or resource buttons are not cover art.
  if(IGNORE.test(basename)||/^(?:download|button|logo|blank|spacer|pixel|loading|transparent|1x1)(?:[-_0-9].*)?$/i.test(basename))return null;
  return url;
}
function srcsetUrl(raw,origin) {
  const candidates=[];
  for(const part of decode(raw).split(',').slice(0,32)){
    const m=/^(\S+)(?:\s+(\d+(?:\.\d+)?)(w|x))?$/i.exec(part.trim());
    if(!m)continue;
    const url=imageUrl(m[1],origin);
    if(url)candidates.push({url,width:m[3]==='x'?Number(m[2])*480:Number(m[2]||480)});
  }
  candidates.sort((a,b)=>Math.abs(a.width-480)-Math.abs(b.width-480));
  return candidates.length?candidates[0].url:null;
}
function candidate(a,origin) {
  const w=parseInt(a.width,10),h=parseInt(a.height,10);
  if(w>0&&w<64||h>0&&h<64)return null;
  if(IGNORE.test([a.class,a.id,a.alt,a.title].filter(Boolean).join(' ')))return null;
  // Lazy loaders may place the real image in another attribute. srcset
  // is a fallback if no normal JPEG/PNG is available.
  for(const name of ['data-src','data-lazy-src','data-original','data-lazy','src']) {
    const url=imageUrl(a[name],origin);
    if(url)return url;
  }
  for(const name of ['data-srcset','data-lazy-srcset','srcset']) {
    const url=srcsetUrl(a[name],origin);
    if(url)return url;
  }
  return null;
}
export function coverFromHtml(value,base) {
  if(typeof value!=='string'||value.length>MAX_HTML)return null;
  const origin=(String(base||'').match(/^https:\/\/[^\s@\\/#?]+/i)||[null])[0];
  const html=value.replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
    .replace(/<(script|style|iframe|video|object|template|svg)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ');
  const tags=/<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'"<>])*?>/gi;
  const stack=[];
  let first=null,m;
  while((m=tags.exec(html))){
    const raw=m[0],tag=m[1].toLowerCase(),close=raw.startsWith('</');
    if(close){
      for(let i=stack.length-1;i>=0;i--)if(stack[i].tag===tag){stack.length=i;break;}
      continue;
    }
    const a=attrs(raw);
    const blocked=(stack.length>0&&stack[stack.length-1].blocked)||
      IGNORE.test([a.class,a.id].filter(Boolean).join(' '))||
      tag==='aside'||tag==='nav'||tag==='footer'||tag==='button'||tag==='form';
    if(tag==='img'&&!blocked){
      const url=candidate(a,origin);
      if(url){
        // Prefer an explicitly marked cover; otherwise use the first
        // substantive image in the rendered post (usual cover placement).
        if(/\b(?:wp-post-image|featured[-_ ]image|game[-_ ]cover|cover[-_ ]image)\b/i.test(a.class||''))return url;
        if(!first)first=url;
      }
    }
    if(!VOID.test(tag)&&CONTAINER.test(tag)&&!raw.endsWith('/>'))stack.push({tag,blocked});
  }
  return first;
}
