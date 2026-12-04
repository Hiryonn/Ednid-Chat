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
    const wm = WRAPPED_RE.exec(url);
    if (wm) { nodes.push(wrappedEmbed(url, wm[1], Number(wm[2]))); continue; }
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

/* ---------------------------------------------------------------------
 *  Ednid Wrapped : récap de l'année partagé depuis le launcher Ednid Factory
 *  (lien https://hiryonn.github.io/ednid-factory/wrapped.html#<compte>/<année>,
 *  données dans la table launcher_wrapped, cf. ednid-factory/supabase/launcher.sql)
 * --------------------------------------------------------------------- */
const WRAPPED_RE = /^https:\/\/hiryonn\.github\.io\/ednid-factory\/wrapped\.html#([0-9a-f-]{36})\/(\d{4})$/i;
S.wrappedCache = new Map(); // 'uid/année' -> données | null | 'pending'

function fetchWrapped(uid, year) {
  const key = `${uid}/${year}`;
  if (S.wrappedCache.has(key)) return S.wrappedCache.get(key);
  S.wrappedCache.set(key, 'pending');
  sb.from('launcher_wrapped').select('data').eq('user_id', uid).eq('year', year).maybeSingle()
    .then(({ data, error }) => {
      S.wrappedCache.set(key, !error && data && data.data ? data.data : null);
      refreshSoon();
    }, () => S.wrappedCache.set(key, null));
  return 'pending';
}

function wrappedHours(sec) {
  const h = (Number(sec) || 0) / 3600;
  if (h >= 10) return `${Math.round(h)} h`;
  if (h >= 1) return `${(Math.round(h * 10) / 10).toString().replace('.', ',')} h`;
  return `${Math.max(1, Math.round((Number(sec) || 0) / 60))} min`;
}

function wrappedEmbed(url, uid, year) {
  const w = fetchWrapped(uid, year);
  const head = h('div', { class: 'wr-head' }, h('span', { class: 'wr-kicker' }, 'Ednid Wrapped'), h('span', { class: 'wr-year' }, String(year)));
  if (w === 'pending') return h('div', { class: 'wr-embed loading' }, head, h('div', { class: 'wr-sub' }, 'Chargement du récap…'));
  if (!w) return h('div', { class: 'wr-embed' }, head, h('div', { class: 'wr-sub' }, "Ce récap n'est plus disponible."));
  const n = (v, one, many) => `${v} ${v > 1 ? many : one}`;
  const apps = Array.isArray(w.apps) ? w.apps.slice(0, 5) : [];
  const max = Math.max(1, ...apps.map(a => Number(a.seconds) || 0));
  const tracks = Array.isArray(w.tracks) ? w.tracks.slice(0, 5) : [];
  const tiles = [
    w.musicSeconds ? ['🎧', wrappedHours(w.musicSeconds), 'de musique'] : null,
    w.animeCompleted ? ['📺', n(w.animeCompleted, 'animé terminé', 'animés terminés'), w.episodes ? n(w.episodes, 'épisode', 'épisodes') : ''] : w.episodes ? ['🍿', n(w.episodes, 'épisode', 'épisodes'), 'regardés'] : null,
    w.exports ? ['🖌', n(w.exports, 'image exportée', 'images exportées'), 'dans PhotoDraw'] : null,
    w.messages != null ? ['💬', n(w.messages, 'message', 'messages'), 'dans Midcord'] : null,
    w.activeDays ? ['📅', n(w.activeDays, 'jour actif', 'jours actifs'), w.bestStreak > 1 ? `série de ${w.bestStreak} j` : ''] : null,
    w.challenges ? ['🏅', n(w.challenges, 'défi réussi', 'défis réussis'), ''] : null,
  ].filter(Boolean);
  return h('div', { class: 'wr-embed' },
    head,
    h('div', { class: 'wr-sub' }, w.name ? `L'année de ${String(w.name).slice(0, 60)}` : ''),
    h('div', { class: 'wr-big' }, h('b', null, wrappedHours(w.totalSeconds)), ' dans les logiciels Ednid', w.bestMonth ? `, surtout en ${String(w.bestMonth).slice(0, 12)}` : ''),
    apps.length ? h('div', { class: 'wr-sec' }, h('div', { class: 'wr-h' }, 'Logiciels de l\'année'),
      apps.map((a, i) => h('div', { class: 'wr-bar' }, h('span', { class: 'wr-rank' }, String(i + 1)), h('span', { class: 'wr-label' }, String(a.name || '').slice(0, 40)),
        h('span', { class: 'wr-track' }, h('i', { style: { width: Math.max(4, Math.round(((Number(a.seconds) || 0) / max) * 100)) + '%' } })),
        h('span', { class: 'wr-val' }, wrappedHours(a.seconds))))) : null,
    tracks.length ? h('div', { class: 'wr-sec' }, h('div', { class: 'wr-h' }, 'Morceaux les plus écoutés'),
      h('ol', { class: 'wr-list' }, tracks.map(t => h('li', null, String(t.title || '').slice(0, 120))))) : null,
    tiles.length ? h('div', { class: 'wr-tiles' }, tiles.map(([i, a, b]) => h('div', { class: 'wr-tile' }, h('span', null, i), h('b', null, a), b ? h('small', null, b) : null))) : null,
    h('div', { class: 'wr-foot' }, h('a', { href: `ednid-factory://profile/${uid}`, onclick: ev => { ev.preventDefault(); openLauncherLink('profile', uid); } }, 'Voir son profil Ednid Factory')));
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
