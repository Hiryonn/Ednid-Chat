'use strict';
/* =====================================================================
 *  Midcord 1.5 — aperçus de liens (YouTube, X/Twitter, articles…),
 *  images et vidéos collées en lien, et embeds des webhooks
 *
 *  Les pages sont lues par l'appli de bureau (main.js, « link-preview »),
 *  jamais depuis le navigateur : pas de souci de CORS, et les adresses
 *  locales (127.0.0.1, 192.168…) sont refusées.
 *  Un lien entre < > n'a pas d'aperçu, comme sur Discord.
 * ===================================================================== */

S.linkCache = new Map(); // url -> données | null | 'pending'
const MAX_EMBEDS = 3;

function messageLinks(text) {
  const src = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`\n]+`/g, ' ')
    .replace(/\|\|[\s\S]*?\|\|/g, ' ')            // pas d'aperçu pour un spoiler
    .replace(/<https?:\/\/[^\s>]+>/g, ' ')         // <lien> : pas d'aperçu
    .replace(/\[[^\]\n]*\]\((https?:\/\/[^\s)]+)\)/g, ' $1 ');
  const out = [];
  for (const m of src.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
    const url = m[0].replace(/[.,!?;:)\]]+$/, '');
    if (!out.includes(url)) out.push(url);
    if (out.length >= MAX_EMBEDS) break;
  }
  return out;
}

function youtubeId(url) {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\.|^m\./, '');
    if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
    if (host === 'youtube.com' || host === 'music.youtube.com') {
      if (u.pathname === '/watch') return u.searchParams.get('v');
      const m = /^\/(shorts|embed|live)\/([\w-]{6,})/.exec(u.pathname);
      if (m) return m[2];
    }
  } catch { /* */ }
  return null;
}
const isImageUrl = url => /\.(png|jpe?g|gif|webp|avif)(\?.*)?$/i.test(url) || /^https:\/\/(media\.tenor\.com|media\d*\.giphy\.com|i\.imgur\.com)\//.test(url);
const isVideoUrl = url => /\.(mp4|webm|mov)(\?.*)?$/i.test(url);

const refreshSoon = debounce(() => refreshMessages(), 120);
function fetchPreview(url) {
  if (S.linkCache.has(url)) return S.linkCache.get(url);
  if (!window.ednid || !window.ednid.linkPreview) { S.linkCache.set(url, null); return null; }
  S.linkCache.set(url, 'pending');
  window.ednid.linkPreview(url).then(data => {
    S.linkCache.set(url, data || null);
    if (data) refreshSoon();
  }).catch(() => S.linkCache.set(url, null));
  return 'pending';
}

/* Les aperçus d'un message (ou rien) */
function linkPreviewsEl(m) {
  if (settings.linkPreviews === false || m.bot && m.embeds) return null;
  const urls = messageLinks(m.content);
  if (!urls.length) return null;
  const nodes = [];
  for (const url of urls) {
    const yt = youtubeId(url);
    if (yt) {
      const data = fetchPreview(url);
      nodes.push(youtubeEmbed(url, yt, data && data !== 'pending' ? data : null));
      continue;
    }
    if (isImageUrl(url)) { nodes.push(h('div', { class: 'link-media' }, h('img', { src: url, loading: 'lazy', alt: '', onclick: () => openLightbox({ url, name: url }) }))); continue; }
    if (isVideoUrl(url)) { nodes.push(h('div', { class: 'link-media' }, h('video', { src: url, controls: true, preload: 'metadata' }))); continue; }
    const data = fetchPreview(url);
    if (data && data !== 'pending') {
      if (data.type === 'image') nodes.push(h('div', { class: 'link-media' }, h('img', { src: data.image, loading: 'lazy', alt: '' })));
      else if (data.title || data.description || data.image) nodes.push(embedEl({
        url, title: data.title, description: data.description, site: data.site, color: data.color,
        image: data.image && data.large ? data.image : null, thumbnail: data.image && !data.large ? data.image : null, video: data.video,
      }, true));
    }
  }
  return nodes.length ? h('div', { class: 'embeds' }, nodes) : null;
}

function youtubeEmbed(url, id, data) {
  const thumb = h('div', { class: 'yt-thumb', style: { backgroundImage: `url("https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg")` } },
    h('button', { class: 'yt-play', type: 'button', title: 'Lire ici' }, h('span')));
  thumb.addEventListener('click', e => {
    e.stopPropagation();
    const frame = h('iframe', {
      src: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0`,
      allow: 'autoplay; encrypted-media; picture-in-picture; fullscreen', allowfullscreen: '', frameborder: '0',
    });
    thumb.replaceWith(h('div', { class: 'yt-frame' }, frame));
  });
  return h('div', { class: 'embed', style: { borderLeftColor: '#ff0000' } },
    h('div', { class: 'em-site' }, 'YouTube', data && data.author ? ' · ' + data.author : ''),
    h('a', { class: 'em-title', href: url, target: '_blank', rel: 'noreferrer' }, data && data.title ? data.title : 'Vidéo YouTube'),
    thumb);
}

/* Carte d'embed : aperçu de lien ou embed de webhook (format Discord) */
function embedEl(e, preview) {
  if (!e || typeof e !== 'object') return null;
  const color = typeof e.color === 'number' ? '#' + e.color.toString(16).padStart(6, '0') : (typeof e.color === 'string' && /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : null);
  const safe = u => (typeof u === 'string' && /^https?:\/\//.test(u) ? u : null);
  const thumb = safe(e.thumbnail && e.thumbnail.url || e.thumbnail);
  const image = safe(e.image && e.image.url || e.image);
  const author = e.author && typeof e.author === 'object' ? e.author : null;
  const body = h('div', { class: 'em-body' },
    e.site ? h('div', { class: 'em-site' }, e.site) : null,
    author ? h('div', { class: 'em-author' }, safe(author.icon_url) ? h('img', { src: author.icon_url, alt: '' }) : null,
      safe(author.url) ? h('a', { href: author.url, target: '_blank', rel: 'noreferrer' }, String(author.name || '')) : h('span', null, String(author.name || ''))) : null,
    e.title ? (safe(e.url) ? h('a', { class: 'em-title', href: e.url, target: '_blank', rel: 'noreferrer' }, String(e.title).slice(0, 256)) : h('div', { class: 'em-title' }, String(e.title).slice(0, 256))) : null,
    e.description ? h('div', { class: 'em-desc', html: renderMarkdown(String(e.description).slice(0, preview ? 350 : 4096)) }) : null,
    Array.isArray(e.fields) && e.fields.length ? h('div', { class: 'em-fields' }, e.fields.slice(0, 25).map(f => h('div', { class: 'em-field' + (f.inline ? ' inline' : '') },
      h('div', { class: 'em-fname' }, String(f.name || '').slice(0, 256)), h('div', { class: 'em-fval', html: renderMarkdown(String(f.value || '').slice(0, 1024)) })))) : null,
    image ? h('img', { class: 'em-image', src: image, loading: 'lazy', alt: '', onclick: () => openLightbox({ url: image, name: '' }) }) : null,
    e.footer ? h('div', { class: 'em-footer' }, String(e.footer.text || e.footer).slice(0, 2048)) : null);
  return h('div', { class: 'embed' + (thumb ? ' with-thumb' : ''), style: color ? { borderLeftColor: color } : null },
    body, thumb ? h('img', { class: 'em-thumb', src: thumb, loading: 'lazy', alt: '' }) : null);
}

function webhookEmbedsEl(m) {
  if (!Array.isArray(m.embeds) || !m.embeds.length) return null;
  return h('div', { class: 'embeds' }, m.embeds.slice(0, 10).map(e => embedEl(e, false)));
}
