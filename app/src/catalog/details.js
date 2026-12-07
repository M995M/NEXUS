// NEXUS 2.5.1: on-demand descriptive metadata from a configured public WordPress API.
// Read rendered HTML in memory; retain only sanitized blockquote text and separator images.
// Never follow article hyperlinks, execute HTML, import video or retrieve game files.
const MAX_BYTES = 1024 * 1024;
const MAX_HTML = 768 * 1024;
const MAX_DESCRIPTION_CHARS = 32 * 1024;
const MAX_IMAGES = 8;
const TTL = 15 * 60 * 1000;
const MAX_CACHE = 32;
const cache = new Map();
const pending = new Map();

function target(source, entry) {
  if (!source || !source.enabled || source.format !== 'wordpress-metadata' ||
      !entry || !entry.metadataOnly || entry.sourceId !== source.id ||
      typeof source.url !== 'string') return null;
  const match = /^wp-([1-9][0-9]*)$/.exec(entry.id || '');
  if (!match || !Number.isSafeInteger(Number(match[1]))) return null;
  const base = source.url.split('?')[0].replace(/\/$/, '');
  if (!/^https:\/\/[^\s@\\#?]+\/wp-json\/wp\/v2\/posts$/i.test(base)) return null;
  return {id: Number(match[1]), base, key: base + '/' + match[1]};
}
export function canFetchGameDetails(source, entry) {
  return !!target(source, entry);
}

const ENTITIES = {
  amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',
  hellip:'…',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”',copy:'©',reg:'®',
  trade:'™',middot:'·',bull:'•',times:'×',eacute:'é',egrave:'è',aacute:'á',
  ouml:'ö',uuml:'ü',auml:'ä',szlig:'ß'
};
// Reject download-resource prose, without dropping ordinary game text
// that happens to mention a mirror, a password, or a fictional download.
const NON_DESCRIPTION = /\b(?:torrent|magnet|fpkg|pkg|jailbreak|backport|filehost|mediafire|gofile|1fichier|mega\.nz)\b|^\s*download\b|^\s*(?:mirror|password)\s*[:#-]|\b(?:download links?|download files?|file mirrors?|archive password)\b|^\s*part\s+\d+\s*$/i;
const HTML_TAG = /<\/?[a-z][\w:-]*\b(?:"[^"]*"|'[^']*'|[^'"<>])*?>/gi;

function decodeText(value) {
  return value.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z][a-z0-9]*);/gi,(whole,key) => {
    if (key[0] !== '#') return Object.prototype.hasOwnProperty.call(ENTITIES,key.toLowerCase()) ? ENTITIES[key.toLowerCase()] : whole;
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : parseInt(key.slice(1),10);
    return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : ' ';
  });
}
function removeRawBlocks(value) {
  return value.replace(/<!--[\s\S]*?(?:-->|$)/g,' ')
    .replace(/<(script|style|iframe|video|object|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ');
}
function boundDescription(text) {
  if (text.length <= MAX_DESCRIPTION_CHARS) return text;
  const cut = text.lastIndexOf(' ',MAX_DESCRIPTION_CHARS-2);
  return text.slice(0,cut > MAX_DESCRIPTION_CHARS-512 ? cut : MAX_DESCRIPTION_CHARS-2).trim()+'…';
}
function joinParagraphs(parts) {
  const seen = new Set(), paragraphs=[];
  for (const part of parts) {
    for (const paragraph of String(part || '').split(/\n{2,}/)) {
      const key = paragraph.replace(/\s+/g,' ').trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);paragraphs.push(paragraph);
    }
  }
  return boundDescription(paragraphs.join('\n\n'));
}
export function cleanDescription(value) {
  if (typeof value !== 'string' || value.length > MAX_HTML) return '';
  // Raw HTML indentation/newlines are not separate paragraphs. A p element
  // is. Preserve ordinary inline/emphasized text, but never read hrefs.
  const plain = removeRawBlocks(value).replace(/\s+/g,' ')
    .replace(HTML_TAG,tag => /^<\/?(?:p|div|li|br|h[1-6]|blockquote|section)\b/i.test(tag) ? '\n' : '')
    .replace(/<[^>]*>/g,' ')
    .replace(/(?:https?:\/\/|www\.)[^\s]+/gi,' ');
  const paragraphs = decodeText(plain).replace(/<[^>]*>/g,' ')
    .replace(/(?:https?:\/\/|www\.)[^\s]+/gi,' ')
    .replace(/[\x00-\x09\x0b-\x1f\x7f]/g,' ')
    .split(/\n+/).map(s => s.replace(/\s+/g,' ').trim())
    .filter(s => s && !NON_DESCRIPTION.test(s));
  return joinParagraphs(paragraphs);
}

function imageUrl(url, mime) {
  if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\/[^\s@\\#]+$/i.test(url)) return null;
  const ext = (url.split('?')[0].match(/\.([a-z0-9]+)$/i) || [,''])[1].toLowerCase();
  const kind = typeof mime === 'string' ? mime.toLowerCase().split(';')[0].trim() : '';
  if (kind && !/^image\/(jpeg|jpg|png)$/.test(kind)) return null;
  if (ext && !/^(jpg|jpeg|png)$/.test(ext)) return null;
  if (!kind && !/^(jpg|jpeg|png)$/.test(ext)) return null;
  return url;
}

// A small quote-aware scanner works in QuickJS without a browser DOM. It tracks
// nested divs, ignores executable/raw content, and never examines anchor hrefs.
function attributes(tag) {
  const attrs = Object.create(null);
  const from = tag.replace(/^<\/?[a-z][\w:-]*/i,'');
  const pattern = /([^\s=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/g;
  let m;
  while ((m = pattern.exec(from))) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = m[2] ?? m[3] ?? m[4] ?? '';
  }
  return attrs;
}
function decodeAttribute(value) {
  return String(value || '').replace(/&(#x[0-9a-f]+|#[0-9]+|amp|quot|apos|lt|gt);/gi,(whole,key) => {
    if (key[0] !== '#') return Object.prototype.hasOwnProperty.call(ENTITIES,key.toLowerCase()) ? ENTITIES[key.toLowerCase()] : whole;
    const n = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : parseInt(key.slice(1),10);
    return n >= 32 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : '';
  }).trim();
}
function htmlImageUrl(raw, origin) {
  let url = decodeAttribute(raw);
  if (!url || /[\x00-\x20\x7f<>"'`]/.test(url)) return null;
  if (url.startsWith('//')) url = 'https:' + url;
  else if (url.startsWith('/') && origin) url = origin + url;
  return imageUrl(url,'');
}

function separatorImage(attrs,origin) {
  // Ignore tiny UI icons, download-button artwork, and non-image placeholders.
  const w = parseInt(attrs.width,10), h = parseInt(attrs.height,10);
  if (w > 0 && w <= 32 || h > 0 && h <= 32) return null;
  if (/\b(?:download|button|banner|advertisement)\b/i.test([attrs.alt,attrs.title].filter(Boolean).join(' '))) return null;
  for (const key of ['data-src','data-lazy-src','data-original','src']) {
    const candidate = htmlImageUrl(attrs[key],origin);
    if (candidate) return candidate;
  }
  // Lazy loaders may expose only srcset; take the largest suitable candidate
  // up to about 1600px, then fall back to another JPEG/PNG if necessary.
  const choices = [];
  for (const key of ['data-srcset','data-lazy-srcset','srcset']) {
    for (const part of String(attrs[key] || '').split(',').slice(0,24)) {
      const match = part.trim().match(/^(\S+)(?:\s+(\d+(?:\.\d+)?)(w|x))?$/i);
      if (!match) continue;
      const url = htmlImageUrl(match[1],origin);
      if (url) choices.push({url, width:match[3] === 'x' ? Number(match[2])*800 : Number(match[2] || 800)});
    }
  }
  choices.sort((a,b) => Math.abs(1280-a.width)-Math.abs(1280-b.width));
  return choices.length ? choices[0].url : null;
}

export function extractPostMetadata(value,base) {
  const empty = {description:'',images:[]};
  if (typeof value !== 'string' || value.length > MAX_HTML) return empty;
  const origin = (String(base || '').match(/^https:\/\/[^\s@\\/#?]+/i) || [null])[0];
  const html = value.replace(/<!--[\s\S]*?-->/g,' ')
    .replace(/<(script|style|iframe|video|object|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi,' ');
  const tags = /<\/?([a-z][\w:-]*)\b(?:"[^"]*"|'[^']*'|[^'"<>])*?>/gi;
  const divs = [], images = [], seen = new Set();
  const quotes = [], fallbackParagraphs = [];
  let separators = 0, quoteDepth = 0, quoteStart = 0, paragraphStart = -1,
    beforeGallery = true, appendAfterQuote = false, m;
  const finishParagraph = end => {
    if (paragraphStart < 0) return;
    const candidate = cleanDescription(html.slice(paragraphStart,end));
    paragraphStart=-1;
    // Some articles put the continuation in neighboring p elements, rather
    // than inside blockquote. Stop at a photo section, heading or resource text.
    if (appendAfterQuote) {
      if (candidate) quotes.push(candidate);
      else appendAfterQuote=false;
    }
    if (beforeGallery && candidate) fallbackParagraphs.push(candidate);
  };
  while ((m = tags.exec(html))) {
    const raw = m[0], tag = m[1].toLowerCase(), close = raw.startsWith('</');
    if (tag === 'blockquote') {
      if (!close) {
        if (quoteDepth++ === 0) {
          finishParagraph(m.index);
          quoteStart = tags.lastIndex;
          appendAfterQuote = false;
        }
      } else if (quoteDepth > 0 && --quoteDepth === 0) {
        const candidate = cleanDescription(html.slice(quoteStart,m.index));
        if (candidate) quotes.push(candidate);
        appendAfterQuote=!!candidate;
      }
    }
    if (!close && /^h[1-6]$/.test(tag) && quoteDepth===0) {
      finishParagraph(m.index);
      appendAfterQuote=false;
    }
    // Preserve p elements adjacent to a description or, on sources with
    // no blockquote, the first descriptive paragraphs before the gallery.
    if (tag === 'p' && quoteDepth === 0 && separators === 0) {
      if (!close && (beforeGallery || appendAfterQuote)) {
        finishParagraph(m.index);
        paragraphStart = tags.lastIndex;
      } else if (close) finishParagraph(m.index);
    }
    if (tag === 'div') {
      if (!close) {
        const separator = String(attributes(raw).class || '').split(/\s+/).includes('separator');
        divs.push(separator);
        if (separator) {
          finishParagraph(m.index);
          separators++;
          if (fallbackParagraphs.length) beforeGallery=false;
          appendAfterQuote=false;
        }
      } else if (divs.length && divs.pop()) separators--;
    }
    if (!close && tag === 'img' && separators > 0 && images.length < MAX_IMAGES) {
      const url = separatorImage(attributes(raw),origin);
      if (url && !seen.has(url)) {seen.add(url);images.push(url);}
    }
  }
  if (quoteDepth===0) finishParagraph(html.length);
  // Include ALL blockquotes and descriptive continuation paragraphs in source order.
  const description = joinParagraphs(quotes.length ? quotes : fallbackParagraphs);
  return {description,images};
}

function fromMedia(media) {
  if (!media || (media.media_type && media.media_type !== 'image')) return null;
  const sizes = media.media_details && media.media_details.sizes;
  if (sizes && typeof sizes === 'object') {
    for (const key of ['large','medium_large','medium','thumbnail']) {
      const size = sizes[key];
      const url = size && imageUrl(size.source_url,size.mime_type || media.mime_type);
      if (url) return url;
    }
  }
  return imageUrl(media.source_url,media.mime_type);
}
function imagesFrom(post, attachments, cover, id, orderedPhotos) {
  const urls = [];
  const seen = new Set();
  const add = url => {
    if (!url || urls.length >= MAX_IMAGES) return;
    // WordPress resized versions of one picture count as one gallery photo.
    const normalized = url.split('?')[0].replace(/-\d+x\d+(?=\.[a-z]+$)/i,'');
    if (!seen.has(normalized)) { seen.add(normalized); urls.push(url); }
  };
  const embedded = post._embedded && post._embedded['wp:featuredmedia'];
  if (Array.isArray(embedded)) {
    const featured = embedded.find(m => m && Number(m.id) === Number(post.featured_media));
    add(fromMedia(featured));
  }
  const og = post.yoast_head_json && post.yoast_head_json.og_image;
  if (!urls.length && Array.isArray(og)) {
    for (const image of og) {
      if (image) add(imageUrl(image.url,image.type || image.mime_type));
      if (urls.length) break;
    }
  }
  if (!urls.length) add(imageUrl(cover,''));
  // Prefer inline screenshots over loose media attachments.
  for (const photo of orderedPhotos || []) add(photo);
  if (Array.isArray(attachments)) {
    for (const media of attachments.slice(0,12)) {
      if (media && Number(media.post) === id && Number(media.id) !== Number(post.featured_media)) add(fromMedia(media));
    }
  }
  return urls;
}

async function requestJson(Http, url) {
  if (!Http || typeof Http.request !== 'function') throw new Error('HTTP unavailable');
  const res = await Http.request(url,{method:'GET',maxBytes:MAX_BYTES});
  if (!res || !res.ok) throw new Error('HTTP ' + (res && res.status || 'failed'));
  return res.json();
}

async function load(Http,t,entry) {
  const query = '_fields=' + encodeURIComponent('id,content.rendered,excerpt,featured_media,_links,_embedded,yoast_head_json.description,yoast_head_json.og_image') +
    '&_embed=' + encodeURIComponent('wp:featuredmedia');
  const post = await requestJson(Http,t.base+'/'+t.id+'?'+query);
  if (!post || post.id !== t.id) throw new Error('Unexpected game response');
  const extracted = extractPostMetadata(post.content && post.content.rendered,t.base);
  const description = extracted.description || cleanDescription(post.yoast_head_json && post.yoast_head_json.description) ||
    cleanDescription(post.excerpt && post.excerpt.rendered);
  let media = [], partial = false;
  // Inline screenshots are already enough; avoid an unnecessary media request.
  const inlineGallery = imagesFrom(post,[],entry.cover,t.id,extracted.images);
  if (!extracted.images.length || inlineGallery.length < 2) try {
    media = await requestJson(Http,t.base.replace(/\/posts$/i,'/media') +
      '?parent='+t.id+'&media_type=image&per_page=12&_fields=' +
      encodeURIComponent('id,post,media_type,mime_type,source_url,media_details.sizes'));
    if (!Array.isArray(media)) { media = []; partial = true; }
  } catch (e) { partial = true; }
  const images = imagesFrom(post,media,entry.cover,t.id,extracted.images);
  // Log counts only: the source HTML, descriptions and URLs are never logged.
  console.log('[NEXUS details] description='+Boolean(extracted.description)+' chars='+description.length+' separatorPhotos='+extracted.images.length+' gallery='+images.length);
  return {description, images, partial};
}

export async function fetchGameDetails(Http,source,entry) {
  const t = target(source,entry);
  if (!t) return null;
  // Include cached catalog cover in key so a catalog update can refresh it.
  const key = t.key+'|'+(entry.cover || '');
  const old = cache.get(key);
  if (old && Date.now()-old.at < TTL) {
    cache.delete(key); cache.set(key,old);
    return old.value;
  }
  if (pending.has(key)) return pending.get(key);
  const task = load(Http,t,entry);
  pending.set(key,task);
  try {
    const value = await task;
    // A partial response will remain available on screen, but reopening may retry.
    if (!value.partial) {
      cache.delete(key); cache.set(key,{at:Date.now(),value});
      while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
    }
    return value;
  } finally { pending.delete(key); }
}
