'use strict';
/* =====================================================================
 *  Midcord — salons forum (publications avec leur propre fil)
 *  et salons d'annonces (suivis et publiés dans d'autres serveurs)
 * ===================================================================== */

S.posts = new Map();     // channelId -> { list, previews: Map(postId -> 1er message), loaded }
S.postById = new Map();  // postId -> publication
S.forumUi = { query: '', tag: '', sort: 'active' };

const TEXT_KINDS = new Set(['text', 'announcement', 'forum']);
const isTextLike = c => !!c && TEXT_KINDS.has(c.kind);
const kindIcon = kind => ({ voice: 'volume', forum: 'forum', announcement: 'megaphone' })[kind] || 'hash';
const KIND_RANK = { text: 0, announcement: 0, forum: 0, voice: 1 };

function postById(id) { return S.postById.get(id) || null; }

/* ------------------------------ Données ------------------------------- */
async function loadPosts(cid) {
  const { data, error } = await sb.from('posts').select('*').eq('channel_id', cid)
    .order('pinned', { ascending: false }).order('last_message_at', { ascending: false }).limit(150);
  if (error) { toast(friendlyError(error), 'error'); return; }
  const list = data || [];
  for (const p of list) S.postById.set(p.id, p);
  const previews = new Map();
  if (list.length) {
    const { data: first } = await sb.from('messages').select('id, post_id, author_id, content, attachments, sticker, created_at')
      .in('post_id', list.map(p => p.id)).order('created_at').limit(600);
    for (const m of first || []) if (!previews.has(m.post_id)) previews.set(m.post_id, m);
  }
  await ensureProfiles(list.map(p => p.author_id));
  S.posts.set(cid, { list, previews, loaded: true });
  if (S.view.kind === 'server' && S.view.channelId === cid) {
    if (S.view.postId) renderPostHead();
    else renderMain();
  }
}
const postReloads = new Map();
function onPostChange(payload) {
  const id = (payload.new && payload.new.id) || (payload.old && payload.old.id);
  if (!id) return;
  const known = S.postById.get(id);
  const cid = (payload.new && payload.new.channel_id) || (known && known.channel_id);
  if (payload.eventType === 'DELETE') {
    S.postById.delete(id);
    if (typeof unindexThread === 'function') unindexThread(id);
    if (S.view.postId === id) {
      toast('Cette publication a été supprimée.', 'info');
      go({ kind: 'server', serverId: S.view.serverId, channelId: S.view.channelId });
    }
  } else {
    S.postById.set(id, payload.new);
    if (typeof indexThread === 'function' && payload.new.kind === 'thread') {
      indexThread(payload.new);
      if (S.view.kind === 'server' && S.view.serverId) { renderSidebar(); if (S.view.channelId === payload.new.channel_id && !S.view.postId) refreshMessages(); }
    }
    if (S.view.postId === id) renderPostHead();
  }
  if (cid && S.posts.has(cid)) {
    if (!postReloads.has(cid)) postReloads.set(cid, debounce(() => loadPosts(cid), 300));
    postReloads.get(cid)();
  }
}

async function ensurePost(id) {
  if (S.postById.has(id)) return S.postById.get(id);
  const { data } = await sb.from('posts').select('*').eq('id', id).maybeSingle();
  if (data) S.postById.set(data.id, data);
  return data;
}

/* ------------------------------ Vue forum ----------------------------- */
function renderForum(main, c) {
  if (S.view.postId) return renderPost(main, c);
  S.unread.delete('c:' + c.id);
  S.mentions.delete('c:' + c.id);
  const store = S.posts.get(c.id);
  if (!store) loadPosts(c.id);
  const ui = S.forumUi;
  const canPost = can(c.server_id, P.SEND) && !timedOutUntil(c.server_id);
  const tags = Array.isArray(c.forum_tags) ? c.forum_tags : [];
  const search = h('input', { class: 'input forum-search', placeholder: 'Rechercher une publication', value: ui.query });
  search.addEventListener('input', debounce(() => { ui.query = search.value; drawList(); }, 200));
  const listEl = h('div', { class: 'forum-list' });
  const drawList = () => {
    if (!store) { listEl.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' }))); return; }
    const q = ui.query.trim().toLowerCase();
    let posts = store.list.filter(p => (!ui.tag || (p.tags || []).includes(ui.tag)) &&
      (!q || p.title.toLowerCase().includes(q) || (store.previews.get(p.id)?.content || '').toLowerCase().includes(q)));
    posts = posts.slice().sort((a, b) => (b.pinned - a.pinned) ||
      (ui.sort === 'new' ? b.created_at.localeCompare(a.created_at) : b.last_message_at.localeCompare(a.last_message_at)));
    listEl.replaceChildren(...(posts.length ? posts.map(p => postCard(c, p, store.previews.get(p.id)))
      : [h('div', { class: 'empty-main' }, h('div', { class: 'empty-art' }, icon('forum', 56)),
        h('p', { class: 'muted' }, store.list.length ? 'Aucune publication ne correspond.' : 'Aucune publication pour l’instant. Lance la première discussion !'))]));
  };
  main.replaceChildren(
    h('header', { class: 'main-head' }, icon('forum', 22), h('h3', null, c.name),
      c.topic ? h('div', { class: 'head-topic ellipsis', title: c.topic }, c.topic) : null,
      h('div', { class: 'spacer' }),
      tip(h('button', { class: 'icon-btn' + (S.showMembers ? ' on' : ''), onclick: () => { S.showMembers = !S.showMembers; LS.set('showMembers', S.showMembers); renderMembers(); renderMain(); } }, icon('friends', 20)), 'Liste des membres')),
    h('div', { class: 'forum' },
      h('div', { class: 'forum-bar' }, search,
        h('select', { class: 'input forum-sort', onchange: e => { ui.sort = e.target.value; drawList(); } },
          h('option', { value: 'active', selected: ui.sort === 'active' }, 'Activité récente'),
          h('option', { value: 'new', selected: ui.sort === 'new' }, 'Date de création')),
        canPost ? h('button', { class: 'btn', onclick: () => openNewPost(c) }, icon('plus', 16), 'Nouvelle publication') : null),
      tags.length ? h('div', { class: 'forum-tags' },
        h('button', { class: 'tag-chip' + (!ui.tag ? ' active' : ''), onclick: () => { ui.tag = ''; renderMain(); } }, 'Toutes'),
        tags.map(t => h('button', { class: 'tag-chip' + (ui.tag === t.name ? ' active' : ''), onclick: () => { ui.tag = ui.tag === t.name ? '' : t.name; renderMain(); } },
          t.emoji ? t.emoji + ' ' : '', t.name))) : null,
      listEl));
  drawList();
}

function tagChip(c, name) {
  const t = (c.forum_tags || []).find(x => x.name === name);
  return h('span', { class: 'tag-chip static' }, t && t.emoji ? t.emoji + ' ' : '', name);
}

function postCard(c, p, first) {
  const img = first && (first.attachments || []).find(a => (a.type || '').startsWith('image/'));
  const replies = Math.max(0, (p.message_count || 0) - 1);
  const unread = S.unread.has('p:' + p.id);
  return h('div', { class: 'post-card' + (unread ? ' unread' : ''), onclick: () => go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: p.id }) },
    h('div', { class: 'post-main' },
      h('div', { class: 'post-title' },
        p.pinned ? tip(h('span', { class: 'post-flag' }, icon('pin', 14)), 'Épinglée') : null,
        p.locked ? tip(h('span', { class: 'post-flag' }, icon('lock', 14)), 'Verrouillée') : null,
        h('span', { class: 'ellipsis' }, p.title)),
      (p.tags || []).length ? h('div', { class: 'post-tags' }, p.tags.map(t => tagChip(c, t))) : null,
      h('div', { class: 'post-preview' },
        h('strong', null, displayName(p.author_id, c.server_id) + ' : '),
        first ? (first.content ? h('span', { html: renderMarkdown(first.content.slice(0, 220)) }) : first.sticker ? '🖼️ Sticker' : '📎 Pièce jointe') : '…'),
      h('div', { class: 'post-meta muted small' },
        icon('message', 14), ` ${replies} réponse${replies > 1 ? 's' : ''} · `,
        `activité ${fmtDate(p.last_message_at).toLowerCase()}`)),
    img ? h('div', { class: 'post-thumb', style: { backgroundImage: `url("${img.url}")` } }) : null);
}

/* ------------------------------ Une publication ----------------------- */
function renderPost(main, c) {
  const p = postById(S.view.postId);
  if (!p) {
    main.replaceChildren(h('div', { class: 'empty-main' }, h('div', { class: 'spinner' })));
    ensurePost(S.view.postId).then(x => {
      if (!x) { toast('Publication introuvable.', 'error'); return go({ kind: 'server', serverId: c.server_id, channelId: c.id }); }
      if (S.view.postId === x.id) renderMain();
    });
    return;
  }
  main.replaceChildren(h('header', { class: 'main-head post-head' }), buildChat('p:' + p.id, `Répondre dans « ${p.title} »`));
  renderPostHead();
}

function renderPostHead() {
  const head = document.querySelector('.post-head');
  const p = postById(S.view.postId);
  const c = channelById(S.view.channelId);
  if (!head || !p || !c) return;
  const mod = can(c.server_id, P.MANAGE_MESSAGES);
  const mine = p.author_id === S.me.id;
  head.replaceChildren(
    tip(h('button', { class: 'icon-btn', onclick: () => go({ kind: 'server', serverId: c.server_id, channelId: c.id }) }, h('span', { class: 'rot90' }, icon('chevron', 20))), c.kind === 'forum' ? 'Retour au forum' : 'Retour au salon'),
    h('span', { class: 'muted ellipsis post-crumb', onclick: () => go({ kind: 'server', serverId: c.server_id, channelId: c.id }) }, c.name),
    h('span', { class: 'muted' }, '›'),
    h('h3', { class: 'ellipsis' }, p.title),
    p.locked ? tip(h('span', { class: 'post-flag' }, icon('lock', 14)), 'Verrouillée : seuls les modérateurs peuvent répondre') : null,
    (p.tags || []).length ? h('div', { class: 'post-tags' }, p.tags.map(t => tagChip(c, t))) : null,
    h('div', { class: 'spacer' }),
    mine || mod ? tip(h('button', { class: 'icon-btn', onclick: () => openEditPost(c, p) }, icon('edit', 18)), 'Modifier le titre et les étiquettes') : null,
    mod ? tip(h('button', { class: 'icon-btn' + (p.pinned ? ' on' : ''), onclick: () => setPostFlags(p, !p.pinned, null) }, icon('pin', 18)), p.pinned ? 'Désépingler' : 'Épingler en haut du forum') : null,
    mod ? tip(h('button', { class: 'icon-btn' + (p.locked ? ' on' : ''), onclick: () => setPostFlags(p, null, !p.locked) }, icon('lock', 18)), p.locked ? 'Déverrouiller' : 'Verrouiller') : null,
    mine || mod ? tip(h('button', { class: 'icon-btn danger', onclick: async () => {
      if (!(await confirmModal('Supprimer la publication', `Supprimer « ${p.title} » et toutes ses réponses ?`, 'Supprimer', true))) return;
      const { error } = await sb.from('posts').delete().eq('id', p.id);
      if (!error && typeof unindexThread === 'function') unindexThread(p.id);
      if (error) return toast(friendlyError(error), 'error');
      S.postById.delete(p.id);
      go({ kind: 'server', serverId: c.server_id, channelId: c.id });
      loadPosts(c.id);
    } }, icon('trash', 18)), 'Supprimer la publication') : null,
    ...headerTools().slice(1));
  refreshComposerState();
}

async function setPostFlags(p, pinned, locked) {
  const { error } = await sb.rpc('set_post_flags', { pid: p.id, is_pinned: pinned, is_locked: locked });
  if (error) return toast(friendlyError(error), 'error');
  if (pinned != null) p.pinned = pinned;
  if (locked != null) p.locked = locked;
  toast(pinned != null ? (pinned ? 'Publication épinglée.' : 'Publication désépinglée.') : (locked ? 'Publication verrouillée.' : 'Publication déverrouillée.'), 'info');
  renderPostHead();
}

function tagPicker(c, selected) {
  const sel = new Set(selected || []);
  const tags = c.forum_tags || [];
  const wrap = h('div', { class: 'forum-tags' });
  for (const t of tags) {
    const b = h('button', { type: 'button', class: 'tag-chip' + (sel.has(t.name) ? ' active' : ''), onclick: () => {
      if (sel.has(t.name)) sel.delete(t.name); else if (sel.size < 5) sel.add(t.name);
      b.classList.toggle('active', sel.has(t.name));
    } }, t.emoji ? t.emoji + ' ' : '', t.name);
    wrap.append(b);
  }
  return { el: tags.length ? wrap : null, get value() { return [...sel]; } };
}

function openNewPost(c) {
  const title = h('input', { class: 'input', maxlength: 100, placeholder: 'Titre de la publication' });
  const body = h('textarea', { class: 'input', rows: 6, maxlength: 4000, placeholder: 'Écris ton message… (mise en forme, :émojis: et liens possibles)' });
  const tags = tagPicker(c, []);
  const files = [];
  const fileList = h('div', { class: 'muted small' });
  const fileIn = h('input', { type: 'file', multiple: true, hidden: true });
  fileIn.addEventListener('change', () => {
    for (const f of fileIn.files) if (files.length < 10 && f.size <= 50 * 1024 * 1024) files.push(f);
    fileIn.value = '';
    fileList.textContent = files.map(f => f.name).join(', ');
  });
  const err = formError();
  openModal({
    title: 'Nouvelle publication', subtitle: `Dans ${c.name}`,
    body: h('div', { class: 'stack' }, h('label', null, 'Titre'), title,
      tags.el ? [h('label', null, 'Étiquettes (5 maximum)'), tags.el] : null,
      h('label', null, 'Message'), body,
      can(c.server_id, P.ATTACH) ? h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => fileIn.click() }, icon('clip', 14), 'Joindre des fichiers'), fileList, fileIn) : null,
      err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Publier', submit: true, onClick: async () => {
      const t = title.value.trim();
      const text = body.value.trim();
      if (!t) { err.textContent = 'Donne un titre à ta publication.'; return false; }
      if (!text && !files.length) { err.textContent = 'Écris un message ou joins un fichier.'; return false; }
      const post = { id: uuid(), channel_id: c.id, author_id: S.me.id, title: t, tags: tags.value };
      const { error } = await sb.from('posts').insert(post);
      if (error) { err.textContent = friendlyError(error); return false; }
      const now = new Date().toISOString();
      S.postById.set(post.id, { ...post, pinned: false, locked: false, message_count: 0, created_at: now, last_message_at: now });
      go({ kind: 'server', serverId: c.server_id, channelId: c.id, postId: post.id });
      await sendMessage('p:' + post.id, prepareOutgoing(text, c.server_id), files, null);
      loadPosts(c.id);
    } }],
  });
}

function openEditPost(c, p) {
  const title = h('input', { class: 'input', maxlength: 100, value: p.title });
  const tags = tagPicker(c, p.tags);
  const err = formError();
  openModal({
    title: 'Modifier la publication', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Titre'), title, tags.el ? [h('label', null, 'Étiquettes'), tags.el] : null, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Enregistrer', submit: true, onClick: async () => {
      const t = title.value.trim();
      if (!t) { err.textContent = 'Le titre ne peut pas être vide.'; return false; }
      const { error } = await sb.from('posts').update({ title: t, tags: tags.value }).eq('id', p.id);
      if (error) { err.textContent = friendlyError(error); return false; }
      p.title = t;
      p.tags = tags.value;
      renderPostHead();
    } }],
  });
}

/* Éditeur des étiquettes d'un forum (dans « Modifier le salon ») */
function forumTagsEditor(initial) {
  const tags = (initial || []).map(t => ({ name: t.name, emoji: t.emoji || '' }));
  const wrap = h('div', { class: 'stack' });
  const draw = () => {
    wrap.replaceChildren(
      ...tags.map((t, i) => h('div', { class: 'row' },
        h('input', { class: 'input', style: { width: '64px' }, maxlength: 8, value: t.emoji, placeholder: '🙂', oninput: e => { t.emoji = e.target.value.trim(); } }),
        h('input', { class: 'input', maxlength: 20, value: t.name, placeholder: 'nom de l’étiquette', oninput: e => { t.name = e.target.value.trim(); } }),
        tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: () => { tags.splice(i, 1); draw(); } }, icon('x', 16)), 'Retirer'))),
      tags.length < 20 ? h('div', null, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { tags.push({ name: '', emoji: '' }); draw(); } }, icon('plus', 14), 'Ajouter une étiquette')) : null);
  };
  draw();
  return { el: wrap, get value() { const seen = new Set(); return tags.filter(t => t.name && !seen.has(t.name) && seen.add(t.name)).map(t => ({ name: t.name.slice(0, 20), emoji: t.emoji.slice(0, 8) })); } };
}

/* ------------------------------ Annonces ------------------------------ */
async function publishAnnouncement(m) {
  const { data, error } = await sb.rpc('publish_message', { mid: m.id });
  if (error) return toast(friendlyError(error), 'error');
  m.published_at = new Date().toISOString();
  toast(data ? `Annonce publiée dans ${data} salon${data > 1 ? 's' : ''} qui suivent ce salon.` : 'Annonce publiée. Aucun autre serveur ne suit encore ce salon.', 'info');
  refreshMessages();
}

async function openFollowChannel(c) {
  const targets = [];
  for (const s of S.servers) {
    if (s.id === c.server_id || !can(s.id, P.MANAGE_CHANNELS)) continue;
    for (const ch of (S.channels.get(s.id) || []).filter(x => x.kind === 'text' && canViewChannel(x))) targets.push({ s, ch });
  }
  const { data: follows } = await sb.from('channel_follows').select('target_id').eq('source_id', c.id);
  const followed = new Set((follows || []).map(f => f.target_id));
  if (!targets.length) {
    return openModal({ title: `Suivre #${c.name}`, cls: 'small', body: h('p', { class: 'muted' },
      'Pour suivre ce salon, il te faut un autre serveur où tu as la permission « Gérer les salons ». Les annonces publiées ici y seront recopiées automatiquement.'),
    actions: [{ label: 'OK', submit: true }] });
  }
  const sel = h('select', { class: 'input' }, targets.map(({ s, ch }) => h('option', { value: ch.id, disabled: followed.has(ch.id) }, `${s.name} › #${ch.name}${followed.has(ch.id) ? ' (déjà suivi)' : ''}`)));
  const err = formError();
  openModal({
    title: `Suivre #${c.name}`, cls: 'small',
    subtitle: 'Les annonces publiées ici apparaîtront aussi dans le salon choisi.',
    body: h('div', { class: 'stack' }, h('label', null, 'Salon de destination'), sel, err,
      followed.size ? h('p', { class: 'muted small' }, `Déjà suivi dans ${followed.size} de tes salons. Pour arrêter, utilise « Ne plus suivre » ci-dessous.`) : null,
      followed.size ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        const { error } = await sb.from('channel_follows').delete().eq('source_id', c.id).in('target_id', [...followed]);
        if (error) return (err.textContent = friendlyError(error));
        toast('Tu ne suis plus ce salon.', 'info');
        modalStack[modalStack.length - 1]?.();
      } }, 'Ne plus suivre') : null),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Suivre', submit: true, onClick: async () => {
      const { error } = await sb.rpc('follow_channel', { src: c.id, dst: sel.value });
      if (error) { err.textContent = friendlyError(error); return false; }
      toast('Salon suivi : les prochaines annonces publiées arriveront chez toi.', 'info');
    } }],
  });
}
