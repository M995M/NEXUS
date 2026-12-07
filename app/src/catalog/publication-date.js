// The PS5 React runtime may not expose Date.parse or Date constructors.
// Convert documented ISO timestamps using Gregorian arithmetic alone.
const leap=y=>y%4===0&&(y%100!==0||y%400===0);
const daysBeforeYear=y=>365*(y-1)+Math.floor((y-1)/4)-Math.floor((y-1)/100)+Math.floor((y-1)/400);
const months=[31,28,31,30,31,30,31,31,30,31,30,31];
export function publicationTime(value){
  if(Number.isSafeInteger(value)&&value>0&&value<=253402300799999)return value;
  if(typeof value!=='string')return null;
  const m=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})?$/.exec(value);
  if(!m)return null;
  const y=Number(m[1]),mo=Number(m[2]),d=Number(m[3]),h=Number(m[4]),mi=Number(m[5]),s=Number(m[6]);
  if(y<1970||mo<1||mo>12||d<1||d>months[mo-1]+(mo===2&&leap(y)?1:0)||h>23||mi>59||s>59)return null;
  let days=daysBeforeYear(y)-daysBeforeYear(1970)+d-1;
  for(let i=1;i<mo;i++)days+=months[i-1]+(i===2&&leap(y)?1:0);
  let t=((days*24+h)*60+mi)*60000+s*1000+Number((m[7]||'').padEnd(3,'0'));
  const tz=m[8];
  // WordPress date_gmt has no suffix; its fields are nevertheless UTC.
  // Local date is used only as a site-local sorting fallback.
  if(tz&&tz!=='Z'){
    const th=Number(tz.slice(1,3)),tm=Number(tz.slice(4,6));
    if(th>23||tm>59)return null;
    t-=(tz[0]==='+'?1:-1)*(th*60+tm)*60000;
  }
  return Number.isSafeInteger(t)&&t>0&&t<=253402300799999?t:null;
}
export function comparePublished(a,b){
  const x=Number.isSafeInteger(a.publishedAt)&&a.publishedAt>0?a.publishedAt:0;
  const y=Number.isSafeInteger(b.publishedAt)&&b.publishedAt>0?b.publishedAt:0;
  return y-x||String(a.title||'').localeCompare(String(b.title||''))||String(a.key||a.id||'').localeCompare(String(b.key||b.id||''));
}
