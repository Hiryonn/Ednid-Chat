'use strict';
/* Petites fonctions partagées : création d'éléments, texte enrichi, dates, icônes. */

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (v === true) el.setAttribute(k, '');
      else el.setAttribute(k, v);
    }
  }
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/* replaceChildren accepte aussi des tableaux et ignore null / false */
(() => {
  const native = Element.prototype.replaceChildren;
  Element.prototype.replaceChildren = function (...kids) {
    return native.apply(this, kids.flat(Infinity).filter(k => k != null && k !== false));
  };
})();

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/* Texte enrichi façon Discord : **gras**, *italique*, __souligné__, ~~barré~~,
   `code`, ```bloc```, > citation, ||spoiler||, liens, @mentions */
function renderMarkdown(text, mentionNames) {
  const blocks = [];
  let src = String(text ?? '');
  src = src.replace(/```(?:[a-z0-9+#-]*\n)?([\s\S]*?)```/gi, (_, code) => {
    blocks.push(`<pre class="md-pre"><code>${esc(code.replace(/^\n|\n$/g, ''))}</code></pre>`);
    return `\u0000B${blocks.length - 1}\u0000`;
  });
  const inline = [];
  src = src.replace(/`([^`\n]+)`/g, (_, code) => {
    inline.push(`<code class="md-code">${esc(code)}</code>`);
    return `\u0000I${inline.length - 1}\u0000`;
  });
  // Échappements façon Discord : \* \_ \~ \| \\ … affichent le caractère tel quel
  src = src.replace(/\\([\\*_~`|>#\-\[\]()<:@])/g, (_, c) => {
    inline.push(esc(c));
    return `\u0000I${inline.length - 1}\u0000`;
  });
  // Salons <#id> (voir composer.js)
  src = src.replace(/<#([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/g, (_, id) => {
    inline.push(typeof channelMentionHtml === 'function' ? channelMentionHtml(id) : '#salon');
    return `\u0000I${inline.length - 1}\u0000`;
  });
  // Rôles <@&id> (voir notify.js)
  src = src.replace(/<@&([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/g, (_, id) => {
    inline.push(typeof roleMentionHtml === 'function' ? roleMentionHtml(id) : '@rôle');
    return `\u0000I${inline.length - 1}\u0000`;
  });
  // Liens masqués [texte](https://…)
  src = src.replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => {
    inline.push(`<a href="${esc(url)}" target="_blank" rel="noreferrer" title="${esc(url)}">${esc(label)}</a>`);
    return `\u0000I${inline.length - 1}\u0000`;
  });
  // Émojis de serveur <:nom:id> (voir expressions.js)
  src = src.replace(/<(a?):([a-zA-Z0-9_]{2,32}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/g, (_, a, name, id) => {
    inline.push(typeof customEmojiHtml === 'function' ? customEmojiHtml(a, name, id) : `:${esc(name)}:`);
    return `\u0000I${inline.length - 1}\u0000`;
  });
  let out = esc(src);
  out = out.replace(/(https?:\/\/[^\s<]+[^\s<.,:;"')\]!?])/g, url => `<a href="${url}" target="_blank" rel="noreferrer">${url}</a>`);
  out = out
    .replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_]+?)__/g, '<u>$1</u>')
    .replace(/(^|[^*])\*([^*\s][^*]*?)\*/g, '$1<em>$2</em>')
    .replace(/~~([^~]+?)~~/g, '<s>$1</s>')
    .replace(/\|\|([^|]+?)\|\|/g, '<span class="md-spoiler" onclick="this.classList.add(\'shown\')">$1</span>');
  out = out.replace(/(^|\s)@([a-zA-Z0-9_.]{2,32})/g, (m, pre, name) => {
    const lower = name.toLowerCase();
    if (lower === 'everyone' || (mentionNames && mentionNames.has(lower))) {
      return `${pre}<span class="mention" data-username="${esc(lower)}">@${name}</span>`;
    }
    return m;
  });
  // Lignes : titres (# ## ###), petit texte (-#), listes (- * 1.), citations (> et >>>)
  const lines = out.split('\n');
  const res = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (line.startsWith('&gt;&gt;&gt; ')) { res.push(`<blockquote>${[line.slice(13), ...lines.slice(i + 1)].join('<br>')}</blockquote>`); break; }
    if (line.startsWith('&gt; ')) res.push(`<blockquote>${line.slice(5)}</blockquote>`);
    else if ((m = /^(#{1,3}) (.+)$/.exec(line))) res.push(`<div class="md-h${m[1].length}">${m[2]}</div>`);
    else if ((m = /^-# (.+)$/.exec(line))) res.push(`<div class="md-sub">${m[1]}</div>`);
    else if ((m = /^(\s*)[-*] (.+)$/.exec(line))) res.push(`<div class="md-li" style="margin-left:${Math.min(4, Math.floor(m[1].length / 2)) * 16}px">${m[2]}</div>`);
    else if ((m = /^(\s*)(\d{1,3})\. (.+)$/.exec(line))) res.push(`<div class="md-li num" data-n="${m[2]}." style="margin-left:${Math.min(4, Math.floor(m[1].length / 2)) * 16}px">${m[3]}</div>`);
    else res.push(line);
  }
  out = res.join('\n');
  out = out.replace(/\n/g, '<br>').replace(/(<\/(?:blockquote|div)>)<br>/g, '$1');
  out = out.replace(/\u0000I(\d+)\u0000/g, (_, i) => inline[i]);
  out = out.replace(/\u0000B(\d+)\u0000/g, (_, i) => blocks[i]);
  return out;
}

/* Message composé uniquement d'émojis : affiché en grand */
function isEmojiOnly(text) {
  const raw = String(text || '').trim();
  const customs = (raw.match(/<a?:[a-zA-Z0-9_]{2,32}:[0-9a-f-]{36}>/g) || []).length;
  if (customs > 27) return false;
  const t = raw.replace(/<a?:[a-zA-Z0-9_]{2,32}:[0-9a-f-]{36}>/g, '').trim();
  if (!t) return customs > 0;
  if (t.length > 24) return false;
  return /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|‍|️|\s)+$/u.test(t) && /\p{Extended_Pictographic}/u.test(t);
}

const DAY = 86400000;
function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function fmtDate(iso) {
  const d = new Date(iso);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = today - new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (diff === 0) return `Aujourd'hui à ${fmtTime(iso)}`;
  if (diff === DAY) return `Hier à ${fmtTime(iso)}`;
  return `${d.toLocaleDateString('fr-FR')} ${fmtTime(iso)}`;
}
function fmtDay(iso) {
  return new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
function sameDay(a, b) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}
function fmtSize(n) {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1)} Mo`;
}

const PALETTE = ['#7c5cff', '#3ba55d', '#ed4245', '#faa61a', '#eb459e', '#00a8fc', '#f47521', '#1abc9c'];
function colorFor(id) {
  let x = 0;
  for (const c of String(id)) x = (x * 31 + c.charCodeAt(0)) >>> 0;
  return PALETTE[x % PALETTE.length];
}
function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return Array.from(parts[0] || '?').slice(0, 2).join('').toUpperCase();
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function uuid() {
  return crypto.randomUUID();
}

/* Icônes (traits) */
const ICON_PATHS = {
  hash: '<line x1="4" y1="9" x2="20" y2="9"/><line x1="4" y1="15" x2="20" y2="15"/><line x1="10" y1="3" x2="8" y2="21"/><line x1="16" y1="3" x2="14" y2="21"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
  mic: '<rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10v1a7 7 0 0 0 14 0v-1"/><line x1="12" y1="18" x2="12" y2="22"/>',
  micOff: '<line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v2a3 3 0 0 0 5.1 2.1"/><path d="M15 9.3V5a3 3 0 0 0-5.7-1.3"/><path d="M19 10v1a7 7 0 0 1-1.1 3.8"/><path d="M5 10v1a7 7 0 0 0 11.2 5.6"/><line x1="12" y1="18" x2="12" y2="22"/>',
  headphones: '<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3z"/><path d="M3 19a2 2 0 0 0 2 2h1v-6H3z"/>',
  headphonesOff: '<line x1="2" y1="2" x2="22" y2="22"/><path d="M3 18v-6a9 9 0 0 1 3.5-7.1"/><path d="M9.5 3.2A9 9 0 0 1 21 12v4"/><path d="M3 19a2 2 0 0 0 2 2h1v-6H3z"/><path d="M21 19a2 2 0 0 1-2 2h-1v-3"/>',
  video: '<polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2"/>',
  videoOff: '<line x1="2" y1="2" x2="22" y2="22"/><path d="M16 16v1a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/><path d="M9.5 5H14a2 2 0 0 1 2 2v3.3l1 1L23 7v10"/>',
  screen: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/><polyline points="9 10 12 7 15 10"/><line x1="12" y1="7" x2="12" y2="13"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
  hangup: '<path d="M10.7 13.3a16 16 0 0 0 3.4 2.6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2v3a2 2 0 0 1-2.2 2A19.8 19.8 0 0 1 3.1 4.2 2 2 0 0 1 5.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L9 9.8"/><line x1="22" y1="2" x2="2" y2="22"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  friends: '<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.9"/><path d="M16 3.1a4 4 0 0 1 0 7.8"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  reply: '<polyline points="9 17 4 12 9 7"/><path d="M20 18v-2a4 4 0 0 0-4-4H4"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  clip: '<path d="M21.4 11.1l-9.2 9.2a6 6 0 0 1-8.5-8.5l9.2-9.2a4 4 0 0 1 5.7 5.7l-9.2 9.2a2 2 0 0 1-2.8-2.8l8.5-8.5"/>',
  smile: '<circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  check: '<polyline points="20 6 9 17 4 12"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
  crown: '<path d="M2 18l2-11 5 5 3-7 3 7 5-5 2 11z"/>',
  chevron: '<polyline points="6 9 12 15 18 9"/>',
  maximize: '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  compass: '<circle cx="12" cy="12" r="10"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  ban: '<circle cx="12" cy="12" r="10"/><line x1="4.9" y1="4.9" x2="19.1" y2="19.1"/>',
  pin: '<line x1="12" y1="17" x2="12" y2="22"/><path d="M5 17h14v-1.8a2 2 0 0 0-1.1-1.8l-1.8-.9A2 2 0 0 1 15 10.8V6h1a2 2 0 0 0 0-4H8a2 2 0 0 0 0 4h1v4.8a2 2 0 0 1-1.1 1.7l-1.8.9A2 2 0 0 0 5 15.2Z"/>',
  search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  palette: '<path d="M12 22a10 10 0 1 1 10-10c0 2.8-2.2 4-4 4h-2a2 2 0 0 0-1.4 3.4A1.7 1.7 0 0 1 12 22z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16.5" cy="10.5" r="1"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>',
  megaphone: '<path d="M3 11l18-5v12L3 14v-3z"/><path d="M11.6 16.8a3 3 0 1 1-5.8-1.6"/>',
  forum: '<path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/>',
  sticker: '<path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/><path d="M8 13h.01"/><path d="M16 13h.01"/><path d="M10 16s.8 1 2 1 2-1 2-1"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><polyline points="3 3 3 8 8 8"/><polyline points="12 7 12 12 15 14"/>',
  bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/>',
  bellOff: '<path d="M13.7 21a2 2 0 0 1-3.4 0"/><path d="M18.6 13A17.9 17.9 0 0 1 18 8"/><path d="M6.3 6.3A6 6 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.3-5"/><line x1="2" y1="2" x2="22" y2="22"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor"/>',
  pause: '<rect x="6" y="4" width="4" height="16" fill="currentColor"/><rect x="14" y="4" width="4" height="16" fill="currentColor"/>',
  signal: '<path d="M2 20h.01"/><path d="M7 20v-4"/><path d="M12 20v-8"/><path d="M17 20V8"/><path d="M22 4v16"/>',
};
function icon(name, size = 20) {
  const span = document.createElement('span');
  span.className = 'ico';
  span.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name] || ''}</svg>`;
  return span;
}

const EMOJIS = ('😀 😁 😂 🤣 😊 😍 😘 😎 🤩 🥳 😏 😅 😭 😡 🤔 🙄 😴 🤯 😱 🥺 😇 🤡 💀 👻 ' +
  '👍 👎 👏 🙌 🙏 💪 👀 👋 🤝 ✌️ 🤞 👌 🫡 🫶 ' +
  '❤️ 🧡 💛 💚 💙 💜 🖤 💔 💯 ✨ 🔥 ⭐ 🎉 🎮 🎧 🎵 📺 🍕 🍔 🍜 🍣 ☕ 🍺 ⚔️ 🐉 🏆 ✅ ❌ ❓').split(' ');
