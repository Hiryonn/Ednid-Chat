'use strict';
/* =====================================================================
 *  Midcord 1.9 — recherche avancée
 *  Dans un serveur, cherche dans tous les salons qu'on peut lire ; dans
 *  un message privé, dans la conversation. Filtres (comme Discord) :
 *    from:pseudo   in:#salon   has:image | vidéo | lien | fichier | épinglé
 *    before:date   after:date  during:date   "expression exacte"
 *  Dates : 2026-12-01, 01/12/2026, 01/12, aujourd'hui, hier.
 *  Les résultats sont groupés par salon. Base 1.9 : fonction SQL
 *  search_messages ; sinon, recherche simple compatible.
 * ===================================================================== */

const SEARCH_LIMIT = 100;
const sNorm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’']/g, '').trim();

const SEARCH_KEYS = {
  from: 'from', de: 'from', par: 'from',
  in: 'in', dans: 'in',
  has: 'has', avec: 'has',
  before: 'before', avant: 'before',
  after: 'after', apres: 'after',
  during: 'during', pendant: 'during', le: 'during',
};
const HAS_VALUES = {
  image: 'image', images: 'image', img: 'image', photo: 'image', photos: 'image',
  video: 'video', videos: 'video',
  lien: 'link', liens: 'link', link: 'link', links: 'link', url: 'link',
  fichier: 'file', fichiers: 'file', file: 'file', files: 'file', pj: 'file',
  epingle: 'pin', epingles: 'pin', epinglee: 'pin', epinglees: 'pin', pin: 'pin', pinned: 'pin',
};
const HAS_LABEL = { image: 'une image', video: 'une vidéo', link: 'un lien', file: 'un fichier', pin: 'épinglé' };

/* Portée de la recherche : tout le serveur, ou la conversation privée */
function searchScope() {
  if (S.view.kind === 'server' && S.view.serverId) return 's:' + S.view.serverId;
  if (S.view.kind === 'dm' && S.view.threadId) return 't:' + S.view.threadId;
  return null;
}
function searchActive() { return !!(S.search && S.search.scope === searchScope()); }

/* ------------------------------ Dates ------------------------------ */
function startOfDay(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function addDays(d, n) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function parseSearchDay(v) {
  const n = sNorm(v);
  const today = startOfDay(new Date());
  if (['aujourdhui', 'today', 'auj'].includes(n)) return today;
  if (['hier', 'yesterday'].includes(n)) return addDays(today, -1);
  if (n === 'avant-hier') return addDays(today, -2);
  let y, mo, d, m;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(n))) [y, mo, d] = [+m[1], +m[2], +m[3]];
  else if ((m = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2}|\d{4}))?$/.exec(n))) {
    [d, mo] = [+m[1], +m[2]];
    y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : today.getFullYear();
  } else return null;
  const date = new Date(y, mo - 1, d);
  return date.getFullYear() === y && date.getMonth() === mo - 1 && date.getDate() === d ? date : null;
}
const fmtDayShort = d => d.toLocaleDateString('fr-FR');

/* ------------------------------ Analyse de la requête ------------------------------ */
function parseSearchQuery(q) {
  const out = { words: [], from: [], in: [], has: [], before: null, after: null, errors: [], chips: [] };
  const re = /([^\s:"]+):(?:"([^"]*)"?|(\S*))|"([^"]*)"?|(\S+)/g;
  let m;
  while ((m = re.exec(q))) {
    if (m[4] !== undefined) { if (m[4].trim()) out.words.push(m[4].trim()); continue; }
    if (m[5] !== undefined) { out.words.push(m[5]); continue; }
    const key = SEARCH_KEYS[sNorm(m[1])];
    const val = (m[2] ?? m[3] ?? '').trim();
    if (!key) { out.words.push(m[0]); continue; } // https://… et autres « mot:quelquechose »
    if (!val) continue; // filtre en cours de saisie
    if (key === 'from') out.from.push(val.replace(/^@/, ''));
    else if (key === 'in') out.in.push(val.replace(/^#/, ''));
    else if (key === 'has') {
      const h_ = HAS_VALUES[sNorm(val).replace(/[\s_-]/g, '')];
      if (h_) { if (!out.has.includes(h_)) out.has.push(h_); }
      else out.errors.push(`has:${val} n’existe pas. Essaie image, vidéo, lien, fichier ou épinglé.`);
    } else {
      const d = parseSearchDay(val);
      if (!d) { out.errors.push(`Date « ${val} » pas comprise. Écris par exemple 01/12/2026, 2026-12-01, aujourd’hui ou hier.`); continue; }
      if (key === 'before') { out.before = out.before && out.before < d ? out.before : d; out.chips.push(`avant le ${fmtDayShort(d)}`); }
      if (key === 'after') { const a = addDays(d, 1); out.after = out.after && out.after > a ? out.after : a; out.chips.push(`après le ${fmtDayShort(d)}`); }
      if (key === 'during') {
        out.after = out.after && out.after > d ? out.after : d;
        const b = addDays(d, 1); out.before = out.before && out.before < b ? out.before : b;
        out.chips.push(`le ${fmtDayShort(d)}`);
      }
    }
  }
  return out;
}

/* Membres qu'on peut chercher avec from: */
function searchPeople(scope) {
  if (scope.startsWith('s:')) return S.members.get(scope.slice(2)) || [];
  const t = threadById(scope.slice(2));
  return t ? [S.me.id, t.other] : [S.me.id];
}
function personLabels(uid, sid) {
  const p = profile(uid);
  return [p.username, p.display_name, sid ? memberInfo(sid, uid)?.nickname : null].filter(Boolean).map(sNorm);
}
function matchPeople(val, scope) {
  const sid = scope.startsWith('s:') ? scope.slice(2) : null;
  const v = sNorm(val);
  const ids = searchPeople(scope);
  const exact = ids.filter(id => personLabels(id, sid).includes(v));
  if (exact.length) return exact;
  return ids.filter(id => personLabels(id, sid).some(l => l.startsWith(v)));
}

/* Salons où l'on peut chercher dans le serveur */
function searchableChannels(sid) {
  return (S.channels.get(sid) || []).filter(c => ['text', 'announcement', 'forum'].includes(c.kind) && canViewChannel(c));
}
function matchChannels(val, sid) {
  const v = sNorm(val).replace(/\s+/g, '-');
  const list = searchableChannels(sid);
  const exact = list.filter(c => sNorm(c.name).replace(/\s+/g, '-') === v);
  return exact.length ? exact : list.filter(c => sNorm(c.name).replace(/\s+/g, '-').startsWith(v));
}

/* Filtre « has: » côté appli (ancienne base sans search_messages) */
function messageHas(m, kind) {
  const atts = Array.isArray(m.attachments) ? m.attachments : [];
  const c = m.content || '';
  if (kind === 'image') return atts.some(a => (a.type || '').startsWith('image/')) || /https?:\/\/\S+\.(png|jpe?g|gif|webp|avif)/i.test(c);
  if (kind === 'video') return atts.some(a => (a.type || '').startsWith('video/')) || /(youtube\.com\/watch|youtu\.be\/|\.(mp4|webm)(\?|$|\s))/i.test(c);
  if (kind === 'link') return /https?:\/\//i.test(c);
  if (kind === 'file') return atts.length > 0;
  if (kind === 'pin') return !!m.pinned;
  return true;
}

/* ------------------------------ Lancer la recherche ------------------------------ */
async function runSearch(query) {
  const scope = searchScope();
  if (!scope || !query.trim()) { S.search = null; renderMembers(); return; }
  const f = parseSearchQuery(query);
  const sid = scope.startsWith('s:') ? scope.slice(2) : null;
  const errors = [...f.errors];
  const chips = [];

  let authors = null;
  if (f.from.length) {
    const ids = new Set();
    for (const v of f.from) {
      const found = matchPeople(v, scope);
      if (!found.length) errors.push(`Personne ne s’appelle « ${v} » ici.`);
      for (const id of found) ids.add(id);
    }
    authors = [...ids];
    if (authors.length) chips.push('de ' + authors.slice(0, 3).map(id => displayName(id, sid)).join(', ') + (authors.length > 3 ? '…' : ''));
  }

  let channels = null;
  if (sid) {
    channels = searchableChannels(sid);
    if (f.in.length) {
      const picked = new Map();
      for (const v of f.in) {
        const found = matchChannels(v, sid);
        if (!found.length) errors.push(`Aucun salon « #${v} » dans ce serveur.`);
        for (const c of found) picked.set(c.id, c);
      }
      channels = [...picked.values()];
      if (channels.length) chips.push('dans ' + channels.slice(0, 3).map(c => '#' + c.name).join(', ') + (channels.length > 3 ? '…' : ''));
    }
  } else if (f.in.length) errors.push('in: ne marche que dans un serveur.');
  for (const k of f.has) chips.push('avec ' + HAS_LABEL[k]);
  chips.push(...f.chips);

  const seq = (S.searchSeq = (S.searchSeq || 0) + 1);
  S.search = { scope, query, results: null, errors, chips, words: f.words };
  renderMembers();
  const nothing = (authors && !authors.length) || (channels && !channels.length);
  if (errors.length && nothing) { S.search.results = []; renderMembers(); return; }
  if (!f.words.length && !authors && !f.has.length && !f.before && !f.after && !(sid && f.in.length)) {
    S.search.results = []; renderMembers(); return; // seulement des filtres en cours de saisie
  }

  let data, error;
  if (S.v19) {
    ({ data, error } = await sb.rpc('search_messages', {
      p_channels: channels ? channels.map(c => c.id) : null,
      p_thread: sid ? null : scope.slice(2),
      p_words: f.words,
      p_authors: authors,
      p_has: f.has,
      p_before: f.before ? f.before.toISOString() : null,
      p_after: f.after ? f.after.toISOString() : null,
      p_limit: SEARCH_LIMIT,
    }));
  } else {
    // Base pas encore en 1.9 : recherche simple, filtres « has: » appliqués ici
    let q = sb.from('messages').select('*').order('created_at', { ascending: false }).limit(f.has.length ? 300 : SEARCH_LIMIT);
    q = sid ? q.in('channel_id', channels.map(c => c.id)) : q.eq('thread_id', scope.slice(2));
    for (const w of f.words) q = q.ilike('content', `%${w.replace(/[\\%_]/g, '\\$&')}%`);
    if (authors) q = q.in('author_id', authors);
    if (f.before) q = q.lt('created_at', f.before.toISOString());
    if (f.after) q = q.gte('created_at', f.after.toISOString());
    ({ data, error } = await q);
    if (data) data = data.filter(m => f.has.every(k => messageHas(m, k))).slice(0, SEARCH_LIMIT);
  }
  if (seq !== S.searchSeq || !S.search || S.search.scope !== scope) return;
  if (error) { S.search.results = []; S.search.errors.push(friendlyError(error)); renderMembers(); return; }
  await ensureProfiles((data || []).map(m => m.author_id));
  if (seq !== S.searchSeq || !S.search) return;
  S.search.results = data || [];
  renderMembers();
}

/* Va au résultat, même dans un autre salon du serveur */
async function openSearchHit(m) {
  const key = keyOfMessage(m);
  if (key !== currentKey()) {
    const keep = S.search;
    const c = m.channel_id ? channelById(m.channel_id) : null;
    if (c) go({ kind: 'server', serverId: c.server_id, channelId: c.id, ...(m.post_id ? { postId: m.post_id } : {}) });
    else if (m.thread_id) go({ kind: 'dm', threadId: m.thread_id });
    if (keep && keep.scope === searchScope()) {
      S.search = keep;
      const i = document.querySelector('.search-input');
      if (i) i.value = keep.query;
      renderMembers();
    }
    try { await ensureMessages(key); } catch { /* */ }
  }
  if (key === currentKey()) await jumpOrLoad(m);
}

function closeSearch() {
  S.search = null;
  const i = document.querySelector('.search-input');
  if (i) i.value = '';
  renderMembers();
}

/* ------------------------------ Panneau des résultats ------------------------------ */
function renderSearchResults(el, sid) {
  const sr = S.search;
  const names = mentionNames();
  const head = h('div', { class: 'search-head' },
    h('span', { class: 'list-title' }, !sr.results ? 'Recherche…'
      : `${sr.results.length >= SEARCH_LIMIT ? SEARCH_LIMIT + '+' : sr.results.length} résultat${sr.results.length > 1 ? 's' : ''}`),
    tip(h('button', { class: 'icon-btn small', onclick: closeSearch }, icon('x', 14)), 'Fermer la recherche'));
  const parts = [head];
  if (sr.chips.length) parts.push(h('div', { class: 'search-chips' }, sr.chips.map(c => h('span', { class: 'search-chip' }, c))));
  for (const e of sr.errors) parts.push(h('p', { class: 'search-error small' }, e));
  if (!sr.results) parts.push(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
  else if (!sr.results.length) {
    if (!sr.errors.length) parts.push(h('p', { class: 'muted small', style: { padding: '8px' } }, 'Aucun message ne correspond.'), searchHelpEl(!!sid));
  } else {
    // Groupes par salon (ou par publication de forum), dans l'ordre du résultat le plus récent
    const groups = new Map();
    for (const m of sr.results) {
      const g = m.channel_id || m.thread_id;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(m);
    }
    for (const [gid, list] of groups) {
      const c = sid ? channelById(gid) : null;
      if (sid) parts.push(h('div', { class: 'search-group' },
        icon(c && c.kind === 'forum' ? 'forum' : c && c.kind === 'announcement' ? 'megaphone' : 'hash', 14),
        h('span', { class: 'ellipsis' }, c ? c.name : 'salon'), h('span', { class: 'muted small' }, String(list.length))));
      for (const m of list) {
        const post = m.post_id && typeof postById === 'function' ? postById(m.post_id) : null;
        parts.push(h('div', { class: 'search-hit', onclick: () => openSearchHit(m) },
          h('div', { class: 'row' }, avatarEl(m.author_id, 20, { sid }),
            h('strong', { class: 'ellipsis', style: { color: roleColor(sid, m.author_id) || '' } }, displayName(m.author_id, sid)),
            h('span', { class: 'muted small' }, fmtDate(m.created_at))),
          post ? h('div', { class: 'muted small ellipsis' }, '↳ ' + post.title) : null,
          h('div', { class: 'hit-text', html: renderMarkdown(m.content || (m.attachments?.length ? '📎 ' + m.attachments.map(a => a.name).join(', ') : ''), names) })));
      }
    }
  }
  el.replaceChildren(...parts);
}

function searchHelpEl(inServer) {
  const line = (code, text) => h('div', { class: 'search-help-row' }, h('code', null, code), h('span', null, text));
  return h('div', { class: 'search-help' },
    h('div', { class: 'list-title' }, 'Filtres'),
    line('from:pseudo', 'messages de quelqu’un'),
    inServer ? line('in:salon', 'dans un salon') : null,
    line('has:image', 'image, vidéo, lien, fichier, épinglé'),
    line('before:01/12', 'avant une date'),
    line('after:hier', 'après une date'),
    line('during:2026-12-01', 'un jour précis'),
    line('"mots exacts"', 'expression entière'));
}

/* ------------------------------ Suggestions pendant la saisie ------------------------------ */
function attachSearchSuggest(input) {
  const list = h('div', { class: 'search-suggest hidden' });
  let items = [];
  let sel = -1;
  const token = () => {
    const pos = input.selectionStart ?? input.value.length;
    const before = input.value.slice(0, pos);
    const m = /(\S*)$/.exec(before);
    return { text: m[1], start: pos - m[1].length, end: pos };
  };
  const replaceToken = text => {
    const t = token();
    const after = input.value.slice(t.end).replace(/^\S*/, '');
    input.value = input.value.slice(0, t.start) + text + (after.startsWith(' ') ? after : ' ' + after.trimStart());
    const caret = t.start + text.length + 1;
    input.setSelectionRange(caret, caret);
    input.focus();
    input.dispatchEvent(new Event('input'));
  };
  const hide = () => { list.classList.add('hidden'); items = []; sel = -1; };
  const draw = () => {
    const scope = searchScope();
    if (!scope || document.activeElement !== input) return hide();
    const sid = scope.startsWith('s:') ? scope.slice(2) : null;
    const t = token().text;
    const m = /^([^\s:"]+):(.*)$/.exec(t);
    items = [];
    if (!m) {
      const v = sNorm(t);
      const keys = [['from:', 'De', 'pseudo'], sid ? ['in:', 'Dans', 'salon'] : null, ['has:', 'Avec', 'image, lien, vidéo, fichier, épinglé'],
        ['before:', 'Avant', 'date'], ['after:', 'Après', 'date'], ['during:', 'Le', 'jour précis']].filter(Boolean);
      for (const [k, label, hint] of keys) if (!v || k.startsWith(v)) items.push({ insert: k, keep: true, label: h('span', null, h('code', null, k), ' ', h('span', { class: 'muted' }, `${label} · ${hint}`)) });
      if (v && items.length === keys.length) items = [];
      if (!t) items.unshift({ header: 'Filtres de recherche' });
    } else {
      const key = SEARCH_KEYS[sNorm(m[1])];
      const val = m[2].replace(/^["@#]/, '');
      if (key === 'from') {
        const sidv = sid;
        const v = sNorm(val);
        const ids = searchPeople(scope).filter(id => !v || personLabels(id, sidv).some(l => l.includes(v))).slice(0, 8);
        items = ids.map(id => ({ insert: `${m[1]}:${profile(id).username}`, label: h('span', { class: 'row' }, avatarEl(id, 18, { sid: sidv }), h('span', null, displayName(id, sidv)), h('span', { class: 'muted small' }, '@' + profile(id).username)) }));
      } else if (key === 'in' && sid) {
        const v = sNorm(val);
        items = searchableChannels(sid).filter(c => !v || sNorm(c.name).includes(v)).slice(0, 8)
          .map(c => ({ insert: `${m[1]}:${/\s/.test(c.name) ? '"' + c.name + '"' : c.name}`, label: h('span', { class: 'row' }, icon(c.kind === 'forum' ? 'forum' : 'hash', 14), h('span', null, c.name)) }));
      } else if (key === 'has') {
        const v = sNorm(val);
        items = [['image', 'Image'], ['video', 'Vidéo'], ['lien', 'Lien'], ['fichier', 'Fichier'], ['epingle', 'Épinglé']]
          .filter(([k]) => !v || k.startsWith(v)).map(([k, l]) => ({ insert: `${m[1]}:${k}`, label: h('span', null, l) }));
      } else if (key === 'before' || key === 'after' || key === 'during') {
        const today = new Date();
        items = [['aujourdhui', 'Aujourd’hui'], ['hier', 'Hier'], [fmtDayShort(addDays(today, -7)), 'Il y a une semaine']]
          .map(([k, l]) => ({ insert: `${m[1]}:${k}`, label: h('span', null, l, ' ', h('span', { class: 'muted small' }, k)) }));
      }
    }
    if (!items.filter(i => !i.header).length) return hide();
    sel = items.findIndex(i => !i.header);
    paint();
  };
  const paint = () => {
    list.replaceChildren(...items.map((it, i) => it.header ? h('div', { class: 'list-title' }, it.header)
      : h('button', { type: 'button', class: 'search-suggest-item' + (i === sel ? ' active' : ''), onmousedown: e => { e.preventDefault(); pick(i); } }, it.label)));
    list.classList.remove('hidden');
  };
  const pick = i => {
    const it = items[i];
    if (!it || it.header) return;
    if (it.keep) {
      const t = token();
      input.value = input.value.slice(0, t.start) + it.insert + input.value.slice(t.end);
      const caret = t.start + it.insert.length;
      input.setSelectionRange(caret, caret);
      input.focus();
      draw();
    } else replaceToken(it.insert);
  };
  const move = d => {
    if (!items.length) return;
    let i = sel;
    do { i = (i + d + items.length) % items.length; } while (items[i].header && i !== sel);
    sel = i;
    paint();
  };
  input.addEventListener('keydown', e => {
    const open = !list.classList.contains('hidden') && items.length;
    if (open && e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (open && e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (open && (e.key === 'Tab' || (e.key === 'Enter' && sel >= 0 && token().text.includes(':')))) { e.preventDefault(); pick(sel); }
    else if (e.key === 'Enter') { e.preventDefault(); hide(); runSearch(input.value); }
  });
  input.addEventListener('input', draw);
  input.addEventListener('focus', draw);
  input.addEventListener('click', draw);
  input.addEventListener('blur', () => setTimeout(hide, 120));
  return list;
}
