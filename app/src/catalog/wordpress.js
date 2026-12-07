// Metadata-only adapter for authorized WordPress REST API feeds.
// NEXUS 2.8.7: HTML image fallback for missing PS4 covers.
// Uses only the injected Http module, no DOM or browser globals.
import {publicationTime} from './publication-date.js';
import {coverFromHtml} from './post-cover.js';
const PAGE_SIZE = 50;
const MAX_ENTRIES = 5000;
export const MAX_PS4_ENTRIES = 12000;
const MAX_CACHE_BYTES = 7 * 1024 * 1024;
const MAX_BYTES = 4 * 1024 * 1024;

function titleText(v) {
  if (typeof v !== 'string') return '';
  const entities = {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' '};
  return v.replace(/<[^>]*>/g, '')
    .replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|nbsp);/gi, (whole, key) => {
      if (key[0] !== '#') return entities[key.toLowerCase()] || whole;
      const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2),16) : parseInt(key.slice(1),10);
      return code >= 32 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code) : ' ';
    }).replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g,' ').trim().slice(0,120);
}

function pageUrl(url, page) {
  const pos = url.indexOf('?');
  const base = pos < 0 ? url : url.slice(0,pos);
  // Only a standard public posts collection is accepted. No access bypass.
  if (!/^https?:\/\/[^\s?#]+\/wp-json\/wp\/v2\/posts\/?$/i.test(base))
    throw new Error('Expected an authorized WordPress posts API collection');
  const query = pos < 0 ? [] : url.slice(pos + 1).split('&').filter(Boolean);
  const filters = query.filter(q => /^(categories|categories_exclude|tags|tags_exclude)=[0-9,%]+$/.test(q));
  return base + '?' + filters.concat([
    'status=publish','orderby=id','order=asc','per_page=' + PAGE_SIZE, 'page=' + page,
    '_fields=' + encodeURIComponent('id,title,date,date_gmt,modified,modified_gmt,featured_media,_links,_embedded,yoast_head_json.og_image,jetpack_featured_media_url,featured_media_url,fifu_image_url,cover_url'),
    '_embed=' + encodeURIComponent('wp:featuredmedia')
  ]).join('&');
}

// PS5 React's native image decoder supports JPEG and PNG. Accept a declared
// JPEG/PNG or a known JPEG/PNG suffix when a plugin omits MIME metadata.
function imageCandidate(url, mime, stats) {
  if (typeof url !== 'string' || url.length > 2048 || !/^https:\/\/[^\s@\\#]+$/i.test(url))
    return null;
  const path = url.split('?')[0];
  const ext = (path.match(/\.([a-z0-9]+)$/i) || [,''])[1].toLowerCase();
  const kind = typeof mime === 'string' ? mime.toLowerCase().split(';')[0].trim() : '';
  if (ext === 'webp' || ext === 'avif' || kind === 'image/webp' || kind === 'image/avif') {
    stats.unsupported++;
    return null;
  }
  if (kind && !/^image\/(jpeg|jpg|png)$/.test(kind)) return null;
  if (ext && !/^(jpg|jpeg|png)$/.test(ext)) return null;
  if (!kind && !/^(jpg|jpeg|png)$/.test(ext)) return null;
  return url;
}
function coverFromMedia(media, expectedId, stats) {
  if (!media || Number(media.id) !== expectedId ||
      (media.media_type && media.media_type !== 'image')) return null;
  const sizes = media.media_details && media.media_details.sizes;
  if (sizes && typeof sizes === 'object') {
    for (const key of ['medium','medium_large','large','thumbnail','full', ...Object.keys(sizes)]) {
      const size = sizes[key];
      if (!size) continue;
      const cover = imageCandidate(size.source_url, size.mime_type || '', stats);
      if (cover) return cover;
    }
  }
  return imageCandidate(media.source_url,media.mime_type,stats);
}
function coverFromPost(post, stats) {
  const id = Number(post.featured_media);
  if (Number.isSafeInteger(id) && id > 0) stats.featured++;
  const embedded = post._embedded && (post._embedded['wp:featuredmedia'] ||
      post._embedded['https://api.w.org/featuredmedia']);
  const media = Array.isArray(embedded) ? embedded[0] : null;
  if (media) stats.embedded++;
  let cover = coverFromMedia(media,id,stats);
  if (cover) { stats.direct++; return cover; }
  // These optional fields are image metadata from WordPress integrations.
  // Never read article content, post links, attachments other than images,
  // or download URLs.
  const og = post.yoast_head_json && post.yoast_head_json.og_image;
  if (Array.isArray(og) && og.length) {
    stats.og++;
    for (const image of og) {
      if (!image) continue;
      cover = imageCandidate(image.url,image.type || image.mime_type,stats);
      if (cover) { stats.direct++; return cover; }
    }
  }
  for (const key of ['jetpack_featured_media_url','featured_media_url','fifu_image_url','cover_url']) {
    cover = imageCandidate(post[key],'',stats);
    if (cover) { stats.direct++; return cover; }
  }
  return null;
}
async function resolveMedia(Http, source, ids, stats) {
  // Standard, read-only media collection limited to this page's declared IDs.
  // Do not retry or use another route if the provider refuses this request.
  if (!ids.length || stats.mediaStopped) return new Map();
  const base = source.url.split('?')[0].replace(/\/posts\/?$/,'/media');
  try {
    const res = await Http.request(base + '?media_type=image&per_page=' + ids.length +
      '&include=' + ids.join(',') + '&_fields=' +
      encodeURIComponent('id,media_type,mime_type,source_url,media_details.sizes'),
      {method:'GET',maxBytes:MAX_BYTES});
    if (!res.ok) {
      stats.mediaStopped = 'HTTP ' + res.status;
      return new Map();
    }
    const items = await res.json();
    if (!Array.isArray(items)) {
      stats.mediaStopped = 'invalid media response';
      return new Map();
    }
    const resolved = new Map();
    for (const media of items) {
      if (media && ids.includes(Number(media.id))) {
        const cover = coverFromMedia(media,Number(media.id),stats);
        if (cover) resolved.set(Number(media.id),cover);
      }
    }
    return resolved;
  } catch (e) {
    stats.mediaStopped = 'media request failed';
    return new Map();
  }
}

// Only query article HTML for entries that still lack an image after the
// existing featured-media and media collection lookups. Keep requests bounded.
const HTML_BATCH_SIZE = 12;
async function resolveHtmlCovers(Http,source,pageEntries,stats) {
  const missing=pageEntries.filter(x=>!x.entry.cover);
  const base=source.url.split('?')[0];
  const filters=source.url.slice(base.length+1).split('&').filter(q=>/^(categories|categories_exclude|tags|tags_exclude)=[0-9,%]+$/.test(q));
  for(let offset=0;offset<missing.length&&!stats.htmlStopped;offset+=HTML_BATCH_SIZE) {
    const batch=missing.slice(offset,offset+HTML_BATCH_SIZE);
    const byId=new Map(batch.map(x=>[Number(x.entry.id.slice(3)),x.entry]));
    const ids=[...byId.keys()];
    try {
      await new Promise(resolve=>setTimeout(resolve,300));
      const url=base+'?'+filters.concat([
        'status=publish','include='+ids.join(','),'per_page='+ids.length,
        '_fields='+encodeURIComponent('id,content.rendered')
      ]).join('&');
      stats.htmlRequests++;
      const res=await Http.request(url,{method:'GET',maxBytes:MAX_BYTES});
      if(!res||!res.ok){stats.htmlStopped='HTTP '+(res&&res.status||'failed');break;}
      const posts=await res.json();
      if(!Array.isArray(posts)||posts.length>ids.length){stats.htmlStopped='invalid content response';break;}
      for(const post of posts){
        const entry=post&&byId.get(post.id);
        if(!entry||entry.cover)continue;
        const cover=coverFromHtml(post.content&&post.content.rendered,base);
        if(cover){entry.cover=cover;stats.html++;}
      }
    } catch(e){stats.htmlStopped='content request failed';}
  }
}

function convert(post, category, sourceName, stats) {
  if (!post || !Number.isSafeInteger(post.id) || post.id <= 0)
    throw new Error('Invalid WordPress post ID');
  const title = titleText(post.title && post.title.rendered);
  if (!title) throw new Error('Invalid WordPress post title: ' + post.id);
  const cover = coverFromPost(post,stats);
  return {
    id: 'wp-' + post.id, title, category, cover,
    publishedAt: publicationTime(post.date_gmt) || publicationTime(post.date),
    updated: publicationTime(post.modified_gmt) || publicationTime(post.modified),
    version: '', source: sourceName,
    description: 'Metadata only; no downloadable file.',
    metadataOnly: true, downloadUrl: null, size: null
  };
}

export async function fetchWordPressMetadata(Http, source) {
  if (source.format !== 'wordpress-metadata') throw new Error('Wrong source format');
  const category = /^[a-z0-9_-]{1,32}$/.test(source.category || '') ? source.category : 'other';
  const limit = category==='ps4' && source.name==='DLPSGames PS4' ? MAX_PS4_ENTRIES : MAX_ENTRIES;
  const entries = [];
  const seen = new Set();
  let lastId = 0;
  let ended = false;
  let expectedPages = null;
  const stats = {featured:0,embedded:0,og:0,direct:0,media:0,unsupported:0,mediaStopped:'',html:0,htmlRequests:0,htmlStopped:''};
  // Bounded pagination, per platform; one extra page detects overflow.
  for (let page = 1; page <= Math.ceil(limit/PAGE_SIZE) + 1; page++) {
    const res = await Http.request(pageUrl(source.url,page), {method:'GET',maxBytes:MAX_BYTES});
    if (res.status === 400 && page > 1 && expectedPages === null) {
      const problem = await res.json();
      if (problem && problem.code === 'rest_post_invalid_page_number') { ended = true; break; }
    }
    if (!res.ok) throw new Error('WordPress HTTP ' + res.status + ' on page ' + page);
    const posts = await res.json();
    if (!Array.isArray(posts) || posts.length > PAGE_SIZE) throw new Error('Invalid WordPress page ' + page);
    const header = res.headers && (res.headers['x-wp-totalpages'] || res.headers['X-WP-TotalPages']);
    if (header != null && /^\d+$/.test(String(header))) {
      const n = Number(header);
      if (n > Math.ceil(limit/PAGE_SIZE)) throw new Error('WordPress catalog exceeds NEXUS limit');
      if (expectedPages !== null && n !== expectedPages) throw new Error('Catalog changed during sync; try again');
      expectedPages = n;
    }
    if (expectedPages !== null && page < expectedPages && posts.length !== PAGE_SIZE)
      throw new Error('Incomplete WordPress page ' + page);
    let newRecords = 0;
    const pageEntries = [];
    for (const post of posts) {
      const entry = convert(post,category,source.name,stats);
      if (seen.has(entry.id)) continue;
      if (post.id <= lastId) throw new Error('WordPress page ordering changed; try again');
      lastId = post.id;
      seen.add(entry.id);
      if (entries.length >= limit) throw new Error('WordPress catalog exceeds NEXUS limit');
      entries.push(entry);
      pageEntries.push({entry,mediaId:Number(post.featured_media)});
      newRecords++;
    }
    const missingIds = [...new Set(pageEntries
      .filter(x => !x.entry.cover && Number.isSafeInteger(x.mediaId) && x.mediaId > 0)
      .map(x => x.mediaId))];
    if (missingIds.length && !stats.mediaStopped) {
      await new Promise(resolve => setTimeout(resolve,300));
      const resolved = await resolveMedia(Http,source,missingIds,stats);
      for (const item of pageEntries) {
        if (!item.entry.cover && resolved.has(item.mediaId)) {
          item.entry.cover = resolved.get(item.mediaId);
          stats.media++;
        }
      }
    }
    if (category==='ps4' && source.name==='DLPSGames PS4' && !stats.htmlStopped)
      await resolveHtmlCovers(Http,source,pageEntries,stats);
    if (posts.length && !newRecords) throw new Error('WordPress repeated a page; old catalog kept');
    if (expectedPages !== null ? page >= expectedPages : posts.length < PAGE_SIZE) {
      ended = true;
      break;
    }
    await new Promise(resolve => setTimeout(resolve,300));
  }
  if (!ended) throw new Error('WordPress page limit reached; old catalog kept');
  if (!entries.length) throw new Error('No metadata returned; old catalog kept');
  // The cache file API has a size limit. Count UTF-8 bytes conservatively,
  // accounting for the validator's checksum field and cache wrapper.
  if (limit===MAX_PS4_ENTRIES) {
    let bytes=1024+64*entries.length;
    for(const ch of JSON.stringify(entries)){
      const n=ch.codePointAt(0);
      bytes+=n<128?1:n<2048?2:n<65536?3:4;
      if(bytes>MAX_CACHE_BYTES)throw new Error('PS4 metadata cache exceeds safe size; old catalog kept');
    }
  }
  console.log('[NEXUS covers] games=' + entries.length +
    ' covers=' + entries.filter(x => !!x.cover).length +
    ' featured=' + stats.featured + ' embedded=' + stats.embedded +
    ' og=' + stats.og + ' media=' + stats.media +
    ' unsupported_candidates=' + stats.unsupported +
    ' media_status=' + (stats.mediaStopped || 'ok') +
    ' html=' + stats.html + ' html_requests=' + stats.htmlRequests +
    ' html_status=' + (stats.htmlStopped || 'ok') +
    ' missing=' + entries.filter(x => !x.cover).length);
  return {schema:1,name:source.name,categories:[{id:category,title:category.toUpperCase()}],entries};
}
