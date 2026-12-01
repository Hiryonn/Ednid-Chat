'use strict';
/* =====================================================================
 *  Midcord 1.5 — fils de discussion dans les salons textuels
 *  (« Créer un fil » depuis un message, ou sans message de départ)
 *  Ils réutilisent les publications des forums (table posts, kind 'thread').
 * ===================================================================== */

S.threadsByChannel = new Map(); // salonId -> [fils]
S.threadByParent = new Map();   // messageId -> fil

async function loadChannelThreads(cid) {
  if (!S.v15) return;
  const { data } = await sb.from('posts').select('*').eq('channel_id', cid).eq('kind', 'thread')
    .order('last_message_at', { ascending: false }).limit(100);
  const list = data || [];
  for (const p of list) {
    S.postById.set(p.id, p);
    if (p.parent_message) S.threadByParent.set(p.parent_message, p);
  }
  S.threadsByChannel.set(cid, list);
  await ensureProfiles(list.map(p => p.author_id));
}
function indexThread(p) {
  if (!p || p.kind !== 'thread') return;
  const list = S.threadsByChannel.get(p.channel_id);
  if (list) {
    const i = list.findIndex(x => x.id === p.id);
    if (i >= 0) list[i] = p; else list.unshift(p);
    list.sort((a, b) => b.last_message_at.localeCompare(a.last_message_at));
  }
  if (p.parent_message) S.threadByParent.set(p.parent_message, p);
}
function unindexThread(id) {
  for (const [cid, list] of S.threadsByChannel) S.threadsByChannel.set(cid, list.filter(p => p.id !== id));
  for (const [mid, p] of S.threadByParent) if (p.id === id) S.threadByParent.delete(mid);
}

/* Fils actifs sous le salon, dans la barre latérale (3 derniers jours) */
function activeThreadsEl(c) {
  const list = (S.threadsByChannel.get(c.id) || []).filter(p => Date.now() - new Date(p.last_message_at) < 3 * DAY && !p.locked).slice(0, 5);
  if (!list.length) return null;
  return h('div', { class: 'side-threads' }, list.map(p => {
    const key = 'p:' + p.id;
    const active = S.view.postId === p.id;
    return h('div', { class: 'side-thread' + (active ? ' active' : '') + (S.unread.has(key) && !active ? ' unread' : ''),
      onclick: e => { e.stopPropagation(); go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: p.id }); } },
    h('span', { class: 'st-branch' }), h('span', { class: 'ellipsis' }, p.title),
    S.mentions.has(key) ? h('span', { class: 'badge inline' }, S.mentions.get(key)) : null);
  }));
}

/* Pastille « fil » sous le message de départ */
function threadChipEl(m) {
  const p = S.threadByParent.get(m.id);
  if (!p) return null;
  const replies = Math.max(0, p.message_count || 0);
  const c = channelById(p.channel_id);
  return h('button', { class: 'thread-chip', type: 'button', onclick: () => go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: p.id }) },
    icon('forum', 16), h('strong', { class: 'ellipsis' }, p.title),
    h('span', { class: 'muted small' }, `${replies} message${replies > 1 ? 's' : ''} · ${fmtDate(p.last_message_at).toLowerCase()}`),
    h('span', { class: 'tc-open' }, 'Voir le fil ›'));
}

function openCreateThread(c, parent) {
  if (!S.v15) return toast('Les fils arrivent dès que le fichier supabase/schema.sql est relancé dans Supabase.', 'info');
  const existing = parent && S.threadByParent.get(parent.id);
  if (existing) return go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: existing.id });
  const guess = parent ? emojiPlain(channelPlain(parent.content || '')).replace(/[*_~`|>#]/g, '').trim().slice(0, 60) : '';
  const name = h('input', { class: 'input', maxlength: 100, value: guess, placeholder: 'Nom du fil' });
  const first = h('textarea', { class: 'input', rows: 3, maxlength: 4000, placeholder: 'Premier message (facultatif)' });
  const err = formError();
  openModal({
    title: 'Créer un fil', subtitle: parent ? `À partir du message de ${displayName(parent.author_id, c.server_id)}` : `Dans #${c.name}`, cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Nom du fil'), name, h('label', null, 'Message'), first, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Créer', submit: true, onClick: async () => {
      const title = name.value.trim() || 'Nouveau fil';
      const p = { id: uuid(), channel_id: c.id, author_id: S.me.id, title, kind: 'thread', parent_message: parent ? parent.id : null };
      const { error } = await sb.from('posts').insert(p);
      if (error) { err.textContent = friendlyError(error); return false; }
      const now = new Date().toISOString();
      const full = { ...p, tags: [], pinned: false, locked: false, message_count: 0, created_at: now, last_message_at: now };
      S.postById.set(p.id, full);
      indexThread(full);
      go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: p.id });
      const text = first.value.trim();
      if (text) await sendMessage('p:' + p.id, prepareOutgoing(text, c.server_id), [], null);
      renderSidebar();
    } }],
  });
  setTimeout(() => name.select(), 0);
}

function openThreadList(c) {
  const list = S.threadsByChannel.get(c.id) || [];
  const close = () => modalStack[modalStack.length - 1]?.();
  openModal({
    title: `Fils de #${c.name}`, cls: 'small',
    body: h('div', { class: 'stack' },
      list.length ? h('div', { class: 'thread-list' }, list.map(p => h('button', { class: 'thread-row', type: 'button', onclick: () => { close(); go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: p.id }); } },
        icon(p.locked ? 'lock' : 'forum', 18),
        h('div', { class: 'grow', style: { minWidth: 0 } }, h('strong', { class: 'ellipsis', style: { display: 'block' } }, p.title),
          h('small', { class: 'muted' }, `par ${displayName(p.author_id, c.server_id)} · ${Math.max(0, p.message_count || 0)} messages · ${fmtDate(p.last_message_at).toLowerCase()}`))))) :
        h('p', { class: 'muted' }, 'Aucun fil pour l’instant. Survole un message et clique sur l’icône « fil » pour en créer un.')),
    actions: [{ label: 'Fermer', kind: 'ghost' }, can(c.server_id, P.SEND) ? { label: 'Nouveau fil', submit: true, onClick: () => { setTimeout(() => openCreateThread(c, null), 0); } } : null].filter(Boolean),
  });
}

/* En-tête d'accueil d'un fil : le message de départ */
function threadWelcome(p) {
  const c = channelById(p.channel_id);
  const parent = p.parent_message ? findMessage(p.parent_message) : null;
  return h('div', { class: 'welcome thread-welcome' },
    h('div', { class: 'welcome-icon' }, icon('forum', 40)),
    h('h1', null, p.title),
    h('p', { class: 'muted' }, `Fil créé par ${displayName(p.author_id, c?.server_id)} dans #${c ? c.name : ''}, ${fmtDate(p.created_at).toLowerCase()}.`),
    parent ? h('div', { class: 'thread-parent' }, messageEl(parent, false, mentionNames())) : null);
}
