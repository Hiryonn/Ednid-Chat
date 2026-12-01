'use strict';
/* =====================================================================
 *  Midcord 1.5 — préférences synchronisées entre tes PC, réglages de
 *  notification par serveur et par salon, mentions de rôle (@Modo),
 *  non-lus synchronisés et ligne « Nouveaux messages »
 * ===================================================================== */

S.prefs = LS.get('prefs', { notif: {}, folders: [] });
S.reads = new Map();      // clé -> date de dernière lecture (ISO)
S.newSince = new Map();   // clé -> date avant ouverture (ligne « Nouveaux messages »)
S.v15 = false;

/* ------------------------------ Préférences --------------------------- */
let prefsStamp = null;
async function loadPrefs() {
  const r = await sb.from('user_prefs').select('data, updated_at').eq('user_id', S.me.id).maybeSingle();
  S.v15 = !r.error;
  if (S.v15 && r.data) {
    S.prefs = { notif: {}, folders: [], ...(r.data.data || {}) };
    prefsStamp = r.data.updated_at;
  }
  S.prefs.notif = S.prefs.notif || {};
  S.prefs.folders = S.prefs.folders || [];
  LS.set('prefs', S.prefs);
}
const pushPrefs = debounce(async () => {
  LS.set('prefs', S.prefs);
  if (!S.v15) return;
  prefsStamp = new Date().toISOString();
  await sb.from('user_prefs').upsert({ user_id: S.me.id, data: S.prefs, updated_at: prefsStamp });
}, 500);
function savePrefs() { LS.set('prefs', S.prefs); pushPrefs(); }
/* Changement fait sur un autre PC */
function onPrefsChange(payload) {
  const row = payload.new;
  if (!row || row.user_id !== S.me.id || row.updated_at === prefsStamp) return;
  prefsStamp = row.updated_at;
  S.prefs = { notif: {}, folders: [], ...(row.data || {}) };
  LS.set('prefs', S.prefs);
  renderRail();
  renderSidebar();
}

/* ------------------------------ Non-lus synchronisés ------------------ */
async function loadReads() {
  if (!S.v15) return;
  const { data } = await sb.from('read_states').select('key, last_read_at');
  for (const r of data || []) S.reads.set(r.key, r.last_read_at);
  const keys = [];
  for (const list of S.channels.values()) for (const c of list) if (c.kind !== 'voice' && c.last_message_at) keys.push(['c:' + c.id, c.last_message_at]);
  for (const t of S.threads) if (t.last_message_at) keys.push(['t:' + t.id, t.last_message_at]);
  // Toute première fois : tout est considéré comme lu (sinon tout serait en gras)
  if (!S.reads.size) {
    for (const [k] of keys) markRead(k);
    return;
  }
  for (const [k, last] of keys) {
    const read = S.reads.get(k);
    if (!read || new Date(last) > new Date(read)) {
      if (k === currentKey()) continue;
      S.unread.add(k);
      if (k.startsWith('t:')) S.mentions.set(k, Math.max(1, S.mentions.get(k) || 0));
    }
  }
  renderRail();
  renderSidebar();
}

const pendingReads = new Map();
const flushReads = debounce(async () => {
  if (!S.v15 || !pendingReads.size) return;
  const rows = [...pendingReads].map(([key, at]) => ({ user_id: S.me.id, key, last_read_at: at }));
  pendingReads.clear();
  for (let i = 0; i < rows.length; i += 200) await sb.from('read_states').upsert(rows.slice(i, i + 200));
}, 1500);
function markRead(key) {
  if (!key) return;
  const now = new Date().toISOString();
  S.reads.set(key, now);
  pendingReads.set(key, now);
  flushReads();
}
function markServerRead(sid) {
  for (const c of S.channels.get(sid) || []) {
    const k = 'c:' + c.id;
    S.unread.delete(k);
    S.mentions.delete(k);
    if (c.kind !== 'voice') markRead(k);
  }
  renderRail();
  renderSidebar();
}

/* Mémorise où commencent les nouveaux messages avant de marquer comme lu */
function noteNewSince(key) {
  if (!key || S.newSince.has(key)) return;
  if (S.unread.has(key)) S.newSince.set(key, S.reads.get(key) || new Date(Date.now() - 60000).toISOString());
}
function newDivider(key, list) {
  const since = S.newSince.get(key);
  if (!since) return null;
  const first = list.find(m => m.author_id !== S.me.id && new Date(m.created_at) > new Date(since));
  return first ? first.id : null;
}
function newBanner(key) {
  const since = S.newSince.get(key);
  if (!since) return null;
  const list = (S.messages.get(key)?.list || []).filter(m => m.author_id !== S.me.id && new Date(m.created_at) > new Date(since));
  if (!list.length) return null;
  const n = list.length;
  return h('div', { class: 'new-banner' },
    h('button', { class: 'nb-jump', onclick: () => {
      const el = document.querySelector('.new-sep');
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } }, `${n >= 50 ? '50+' : n} nouveau${n > 1 ? 'x' : ''} message${n > 1 ? 's' : ''} depuis ${new Date(since).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`, h('span', { class: 'nb-go' }, 'Aller au premier non-lu')),
    h('button', { class: 'nb-read', onclick: () => { S.newSince.delete(key); refreshMessages(); } }, 'Marquer comme lu', icon('check', 14)));
}

/* ------------------------------ Réglages de notification -------------- */
const NOTIF_LEVELS = [['', 'Comme le serveur'], ['all', 'Tous les messages'], ['mentions', 'Seulement les @mentions'], ['none', 'Rien']];
function notifPref(id) { return (S.prefs.notif || {})[id] || {}; }
function isMuted(id) {
  const p = notifPref(id);
  if (!p.muteUntil) return false;
  return p.muteUntil === 'forever' || new Date(p.muteUntil) > new Date();
}
function channelMuted(c) { return !!c && (isMuted(c.id) || isMuted(c.server_id)); }
function notifLevel(c) {
  if (!c) return 'mentions';
  // Par défaut (comme avant la 1.5) : seulement les @mentions dans les serveurs
  return notifPref(c.id).level || notifPref(c.server_id).level || 'mentions';
}
/* Doit-on prévenir (son, notification Windows) pour ce message ? */
function shouldNotify(m, mention) {
  if (m.thread_id) return !isMuted('dm:' + m.thread_id);
  const c = channelById(m.channel_id);
  if (!c) return mention;
  if (mention && notifPref(c.server_id).suppressEveryone && /(^|\s)@everyone/.test(m.content || '') && !personalMention(m)) return false;
  const level = notifLevel(c);
  if (level === 'none') return false;
  if (channelMuted(c)) return false;
  return level === 'all' ? true : mention;
}

function openNotifSettings(target) {
  // target : { id, name, server: bool }
  const cur = { ...notifPref(target.id) };
  const levels = target.server ? NOTIF_LEVELS.slice(1) : NOTIF_LEVELS;
  const radios = h('div', { class: 'stack' }, levels.map(([v, label]) => h('label', { class: 'check' },
    h('input', { type: 'radio', name: 'nlevel', checked: (cur.level || '') === v || (target.server && !cur.level && v === 'all'), onchange: () => { cur.level = v || undefined; } }), label)));
  const muteSel = h('select', { class: 'input' },
    [['', 'Pas en sourdine'], ['15', 'Pendant 15 minutes'], ['60', 'Pendant 1 heure'], ['480', 'Pendant 8 heures'], ['1440', 'Pendant 24 heures'], ['forever', 'Jusqu’à ce que je réactive']]
      .map(([v, l]) => h('option', { value: v }, l)));
  const mutedNow = isMuted(target.id);
  const everyone = target.server ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: !!cur.suppressEveryone, onchange: e => { cur.suppressEveryone = e.target.checked; } }), 'Ignorer @everyone') : null;
  openModal({
    title: target.server ? 'Notifications du serveur' : 'Notifications du salon', subtitle: target.name, cls: 'small',
    body: h('div', { class: 'stack' },
      h('label', null, 'Me prévenir pour'), radios, everyone,
      h('label', null, 'Rendre muet'),
      mutedNow ? h('p', { class: 'muted small' }, cur.muteUntil === 'forever' ? 'En sourdine jusqu’à ce que tu réactives.' : `En sourdine jusqu’à ${new Date(cur.muteUntil).toLocaleString('fr-FR', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}.`) : null,
      muteSel,
      h('p', { class: 'muted small' }, 'En sourdine : pas de son ni de notification, et le salon n’apparaît plus en gras. Les @mentions restent comptées. Ces réglages suivent ton compte sur tous tes PC.')),
    actions: [
      mutedNow ? { label: 'Réactiver', kind: 'ghost', onClick: () => { delete cur.muteUntil; apply(); } } : null,
      { label: 'Annuler', kind: 'ghost' },
      { label: 'Enregistrer', submit: true, onClick: () => {
        const v = muteSel.value;
        if (v === 'forever') cur.muteUntil = 'forever';
        else if (v) cur.muteUntil = new Date(Date.now() + Number(v) * 60000).toISOString();
        apply();
      } },
    ].filter(Boolean),
  });
  function apply() {
    const clean = Object.fromEntries(Object.entries(cur).filter(([, v]) => v !== undefined && v !== '' && v !== false));
    if (Object.keys(clean).length) S.prefs.notif[target.id] = clean; else delete S.prefs.notif[target.id];
    savePrefs();
    renderRail();
    renderSidebar();
    toast('Réglages de notification enregistrés.', 'info');
  }
}

/* Clic droit sur un salon */
function openChannelMenu(c, x, y) {
  const item = (label, ic, fn) => h('button', { class: 'menu-item', onclick: () => { popoverClose?.(); fn(); } }, h('span', null, label), icon(ic, 16));
  const muted = isMuted(c.id);
  openPopover(null, h('div', { class: 'menu' },
    c.kind !== 'voice' ? item('Marquer comme lu', 'check', () => { S.unread.delete('c:' + c.id); S.mentions.delete('c:' + c.id); markRead('c:' + c.id); renderRail(); renderSidebar(); }) : null,
    item(muted ? 'Réactiver le salon' : 'Rendre muet le salon', 'volume', () => {
      const p = { ...notifPref(c.id) };
      if (muted) delete p.muteUntil; else p.muteUntil = 'forever';
      if (Object.keys(p).length) S.prefs.notif[c.id] = p; else delete S.prefs.notif[c.id];
      savePrefs(); renderSidebar(); renderRail();
    }),
    item('Notifications…', 'settings', () => openNotifSettings({ id: c.id, name: (c.kind === 'voice' ? '' : '#') + c.name })),
    c.kind === 'text' ? item('Fils de discussion', 'forum', () => openThreadList(c)) : null,
    can(c.server_id, P.MANAGE_CHANNELS) ? [h('div', { class: 'menu-sep' }), item('Modifier le salon', 'edit', () => openChannelEditor(c.server_id, c))] : null,
    item('Copier le lien du salon', 'copy', () => { navigator.clipboard.writeText('<#' + c.id + '>'); toast('Copié : colle-le dans un message.', 'info'); })), { x, y });
}
document.addEventListener('contextmenu', e => {
  const row = e.target.closest('.chan-wrap[data-channel] > .chan');
  if (!row) return;
  const c = channelById(row.parentNode.dataset.channel);
  if (!c) return;
  e.preventDefault();
  openChannelMenu(c, e.clientX, e.clientY);
});

/* ------------------------------ Mentions de rôle ---------------------- */
function mentionableRoles(sid) {
  return rolesOf(sid).filter(r => r.mentionable !== false || can(sid, P.MENTION_EVERYONE));
}
/* @NomDuRôle tapé → <@&id> à l'envoi (rôles mentionnables, ou tous avec « Mentionner @everyone ») */
function convertRoleMentions(text, sid) {
  if (!sid) return text;
  const roles = mentionableRoles(sid).sort((a, b) => b.name.length - a.name.length);
  if (!roles.length) return text;
  return String(text).split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part, i) => {
    if (i % 2) return part;
    for (const r of roles) {
      const re = new RegExp(`(^|\\s)@${r.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?=$|[\\s.,!?;:])`, 'gi');
      part = part.replace(re, (m, pre) => `${pre}<@&${r.id}>`);
    }
    return part;
  }).join('');
}
function roleMentionHtml(id) {
  for (const list of S.roles.values()) {
    const r = list.find(x => x.id === id);
    if (r) {
      const col = r.color || '#99aab5';
      return `<span class="mention role-mention" style="color:${esc(col)};background:${esc(col)}26">@${esc(r.name)}</span>`;
    }
  }
  return '<span class="mention role-mention">@rôle-inconnu</span>';
}
function roleMentionPlain(text) {
  return String(text || '').replace(/<@&([0-9a-f-]{36})>/g, (_, id) => {
    for (const list of S.roles.values()) { const r = list.find(x => x.id === id); if (r) return '@' + r.name; }
    return '@rôle';
  });
}
function personalMention(m) {
  const re = new RegExp(`(^|\\s)@${S.me.username.replace(/[.]/g, '\\.')}(?![a-zA-Z0-9_.])`, 'i');
  return re.test(m.content || '');
}
function msgChannel(m) {
  if (m.channel_id) return channelById(m.channel_id);
  if (m.post_id && typeof postById === 'function') { const p = postById(m.post_id); return p ? channelById(p.channel_id) : null; }
  return null;
}
function mentionsMyRole(m) {
  const c = msgChannel(m);
  if (!c) return false;
  const mine = memberRoleIds(c.server_id, S.me.id);
  if (!mine.size) return false;
  for (const x of (m.content || '').matchAll(/<@&([0-9a-f-]{36})>/g)) if (mine.has(x[1])) return true;
  return false;
}
