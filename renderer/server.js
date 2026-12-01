'use strict';
/* =====================================================================
 *  Midcord — fonctionnalités de serveur : permissions, rôles,
 *  catégories, salons privés, modération, invitations
 * ===================================================================== */

const P = {
  ADMIN: 1, MANAGE_SERVER: 2, MANAGE_ROLES: 4, MANAGE_CHANNELS: 8,
  KICK: 16, BAN: 32, TIMEOUT: 64, MANAGE_MESSAGES: 128, CREATE_INVITE: 256,
  SEND: 512, ATTACH: 1024, REACT: 2048, CONNECT: 4096, MENTION_EVERYONE: 16384, NICKNAME: 32768,
  ANNOUNCE: 65536, MANAGE_EXPRESSIONS: 131072, EVENTS: 262144, WEBHOOKS: 524288,
};
const PERM_LIST = [
  ['ADMIN', 'Administrateur', 'Toutes les permissions, accès à tous les salons privés. À donner avec prudence.'],
  ['MANAGE_SERVER', 'Gérer le serveur', 'Changer le nom, l’icône, la bannière et la description ; gérer les invitations.'],
  ['MANAGE_ROLES', 'Gérer les rôles', 'Créer et modifier les rôles situés en dessous de son rôle le plus haut, et les attribuer.'],
  ['MANAGE_CHANNELS', 'Gérer les salons', 'Créer, modifier, réorganiser et supprimer salons et catégories.'],
  ['KICK', 'Expulser des membres', 'Retirer quelqu’un du serveur (il peut revenir avec une invitation).'],
  ['BAN', 'Bannir des membres', 'Retirer quelqu’un définitivement et l’empêcher de revenir.'],
  ['TIMEOUT', 'Exclure temporairement', 'Empêcher quelqu’un d’écrire et de réagir pendant un temps donné.'],
  ['MANAGE_MESSAGES', 'Gérer les messages', 'Supprimer les messages des autres et épingler des messages.'],
  ['CREATE_INVITE', 'Créer des invitations', 'Créer des liens d’invitation vers le serveur.'],
  ['SEND', 'Envoyer des messages', 'Écrire dans les salons textuels.'],
  ['ATTACH', 'Joindre des fichiers', 'Envoyer des images, vidéos et fichiers.'],
  ['REACT', 'Ajouter des réactions', 'Réagir aux messages avec des émojis.'],
  ['CONNECT', 'Se connecter au vocal', 'Rejoindre les salons vocaux.'],
  ['MENTION_EVERYONE', 'Mentionner @everyone', 'Notifier tout le serveur avec @everyone.'],
  ['NICKNAME', 'Changer de pseudo', 'Choisir un pseudo et un avatar propres à ce serveur.'],
  ['ANNOUNCE', 'Publier des annonces', 'Écrire dans les salons d’annonces et publier les annonces vers les serveurs qui les suivent.'],
  ['MANAGE_EXPRESSIONS', 'Gérer les émojis, stickers et sons', 'Ajouter, renommer et supprimer les émojis, stickers et sons de la soundboard du serveur.'],
  ['EVENTS', 'Gérer les évènements', 'Créer, modifier et supprimer les évènements planifiés du serveur.'],
  ['WEBHOOKS', 'Gérer les webhooks', 'Créer et supprimer les webhooks qui postent dans les salons (GitHub, scripts…).'],
];
const ALL_PERMS = Object.values(P).reduce((a, b) => a | b, 0);
const ROLE_COLORS = ['#7c5cff', '#3ba55d', '#ed4245', '#faa61a', '#eb459e', '#00a8fc', '#1abc9c', '#e67e22', '#9b59b6', '#95a5a6'];

/* ------------------------------ Permissions --------------------------- */
function rolesOf(sid) { return S.roles.get(sid) || []; }
function roleById(sid, rid) { return rolesOf(sid).find(r => r.id === rid); }
function memberRoleIds(sid, uid) { return S.memberRoles.get(sid)?.get(uid) || new Set(); }
function memberRolesSorted(sid, uid) {
  const ids = memberRoleIds(sid, uid);
  return rolesOf(sid).filter(r => ids.has(r.id)).sort((a, b) => b.position - a.position);
}
function permsOf(sid, uid = S.me.id) {
  const s = serverById(sid);
  if (!s) return 0;
  if (s.owner_id === uid) return ALL_PERMS;
  let v = Number(s.default_permissions ?? 40704);
  for (const r of memberRolesSorted(sid, uid)) v |= Number(r.permissions);
  return (v & P.ADMIN) ? ALL_PERMS : v;
}
function can(sid, perm, uid) {
  if (!sid) return true;
  return (permsOf(sid, uid) & perm) === perm;
}
function isOwner(sid, uid = S.me.id) { return serverById(sid)?.owner_id === uid; }
function topPosition(sid, uid) {
  return memberRolesSorted(sid, uid)[0]?.position || 0;
}
function outranks(sid, target) {
  if (target === S.me.id || isOwner(sid, target)) return false;
  if (isOwner(sid)) return true;
  return topPosition(sid, S.me.id) > topPosition(sid, target);
}
function canManageRole(sid, role) {
  return isOwner(sid) || (can(sid, P.MANAGE_ROLES) && role.position < topPosition(sid, S.me.id));
}
function canViewChannel(c) {
  if (!c.allowed_roles || !c.allowed_roles.length) return true;
  if (can(c.server_id, P.ADMIN)) return true;
  const mine = memberRoleIds(c.server_id, S.me.id);
  return c.allowed_roles.some(r => mine.has(r));
}
function memberInfo(sid, uid) { return S.memberInfo.get(sid)?.get(uid) || null; }
function timedOutUntil(sid, uid = S.me.id) {
  const t = memberInfo(sid, uid)?.timeout_until;
  return t && new Date(t) > new Date() ? new Date(t) : null;
}

/* ------------------------------ Affichage ----------------------------- */
function currentServerId() { return S.view.kind === 'server' ? S.view.serverId : null; }
function displayName(uid, sid = currentServerId()) {
  const nick = sid && memberInfo(sid, uid)?.nickname;
  return nick || nameOf(uid);
}
function roleColor(sid, uid) {
  if (!sid) return null;
  return memberRolesSorted(sid, uid).find(r => r.color)?.color || null;
}
function serverAvatar(sid, uid) {
  return (sid && memberInfo(sid, uid)?.avatar_url) || null;
}

/* ------------------------------ Disposition des salons ---------------- */
function serverLayout(sid) {
  const cats = (S.categories.get(sid) || []).slice().sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
  const chans = (S.channels.get(sid) || []).filter(canViewChannel)
    .slice().sort((a, b) => (KIND_RANK[a.kind] || 0) - (KIND_RANK[b.kind] || 0) || a.position - b.position || a.created_at.localeCompare(b.created_at));
  const catIds = new Set(cats.map(c => c.id));
  return {
    loose: chans.filter(c => !c.category_id || !catIds.has(c.category_id)),
    cats: cats.map(cat => ({ cat, chans: chans.filter(c => c.category_id === cat.id) })),
  };
}

/* Glisser-déposer : un salon sur un salon (se place avant), sur une catégorie
   (va à la fin de la catégorie) ; une catégorie sur une catégorie (se place avant). */
let dragItem = null;
function makeDraggable(el, item) {
  el.draggable = true;
  el.addEventListener('dragstart', e => {
    dragItem = item;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', item.id);
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => { dragItem = null; el.classList.remove('dragging'); document.querySelectorAll('.drop-before,.drop-into').forEach(x => x.classList.remove('drop-before', 'drop-into')); });
}
function makeDropTarget(el, target) {
  el.addEventListener('dragover', e => {
    if (!dragItem || dragItem.id === target.id) return;
    if (dragItem.type === 'category' && target.type !== 'category') return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.add(target.type === 'category' && dragItem.type === 'channel' ? 'drop-into' : 'drop-before');
  });
  el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-into'));
  el.addEventListener('drop', e => {
    if (!dragItem) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('drop-before', 'drop-into');
    applyDrop(dragItem, target);
  });
}

async function applyDrop(item, target) {
  const sid = S.view.serverId;
  const cats = (S.categories.get(sid) || []).slice().sort((a, b) => a.position - b.position);
  const chans = S.channels.get(sid) || [];
  let catChanges = [];
  let chanChanges = [];
  if (item.type === 'category') {
    const moving = cats.find(c => c.id === item.id);
    const rest = cats.filter(c => c.id !== item.id);
    const idx = rest.findIndex(c => c.id === target.id);
    rest.splice(idx < 0 ? rest.length : idx, 0, moving);
    rest.forEach((c, i) => { c.position = i; });
    catChanges = rest.map(c => ({ id: c.id, position: c.position }));
  } else {
    const moving = chans.find(c => c.id === item.id);
    if (!moving) return;
    let destCat;
    let beforeId = null;
    if (target.type === 'category') destCat = target.id;
    else if (target.type === 'loose-end') destCat = null;
    else {
      const t = chans.find(c => c.id === target.id);
      if (!t) return;
      destCat = t.category_id || null;
      beforeId = t.id;
      if ((KIND_RANK[t.kind] || 0) !== (KIND_RANK[moving.kind] || 0)) beforeId = null;
    }
    const group = chans.filter(c => (c.category_id || null) === destCat && (KIND_RANK[c.kind] || 0) === (KIND_RANK[moving.kind] || 0) && c.id !== moving.id)
      .sort((a, b) => a.position - b.position);
    const idx = beforeId ? group.findIndex(c => c.id === beforeId) : group.length;
    group.splice(idx < 0 ? group.length : idx, 0, moving);
    moving.category_id = destCat;
    group.forEach((c, i) => { c.position = i; });
    chanChanges = group.map(c => ({ id: c.id, position: c.position, category_id: c.category_id || '' }));
  }
  renderSidebar();
  const { error } = await sb.rpc('reorder_layout', { sid, cats: catChanges, chans: chanChanges });
  if (error) { toast(friendlyError(error), 'error'); loadServers(); }
}

/* ------------------------------ Catégories & salons ------------------- */
function openCreateCategory(sid) {
  const name = h('input', { class: 'input', placeholder: 'Nouvelle catégorie', maxlength: 60 });
  const err = formError();
  openModal({
    title: 'Créer une catégorie', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Nom de la catégorie'), name, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Créer', submit: true, onClick: async () => {
      if (!name.value.trim()) { err.textContent = 'Donne un nom à la catégorie.'; return false; }
      const position = (S.categories.get(sid) || []).length;
      const { error } = await sb.from('categories').insert({ id: uuid(), server_id: sid, name: name.value.trim(), position });
      if (error) { err.textContent = friendlyError(error); return false; }
      await loadServers();
    } }],
  });
}

function openEditCategory(cat) {
  const name = h('input', { class: 'input', value: cat.name, maxlength: 60 });
  const err = formError();
  openModal({
    title: 'Modifier la catégorie', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Nom'), name, err,
      h('button', { class: 'btn red outline', type: 'button', onclick: async () => {
        if (!(await confirmModal('Supprimer la catégorie', `Supprimer « ${cat.name} » ? Ses salons ne seront pas supprimés.`, 'Supprimer', true))) return;
        const { error } = await sb.from('categories').delete().eq('id', cat.id);
        if (error) return toast(friendlyError(error), 'error');
        modalStack[modalStack.length - 1]?.();
        loadServers();
      } }, icon('trash', 16), 'Supprimer la catégorie')),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Enregistrer', submit: true, onClick: async () => {
      if (!name.value.trim()) { err.textContent = 'Le nom ne peut pas être vide.'; return false; }
      const { error } = await sb.from('categories').update({ name: name.value.trim() }).eq('id', cat.id);
      if (error) { err.textContent = friendlyError(error); return false; }
      await loadServers();
    } }],
  });
}

/* Choix des rôles pour un salon privé */
function rolePicker(sid, selected) {
  const sel = new Set(selected || []);
  const list = rolesOf(sid);
  const wrap = h('div', { class: 'role-picker' });
  if (!list.length) wrap.append(h('p', { class: 'muted small' }, 'Crée d’abord des rôles dans les paramètres du serveur.'));
  for (const r of list) {
    const cb = h('input', { type: 'checkbox', checked: sel.has(r.id), onchange: e => { if (e.target.checked) sel.add(r.id); else sel.delete(r.id); } });
    wrap.append(h('label', { class: 'check role-check' }, cb, h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), r.name));
  }
  return { el: wrap, get value() { return [...sel]; } };
}

function categorySelect(sid, current) {
  const sel = h('select', { class: 'input' }, h('option', { value: '' }, 'Aucune catégorie'));
  for (const c of S.categories.get(sid) || []) sel.append(h('option', { value: c.id, selected: c.id === current }, c.name));
  return sel;
}

function openChannelEditor(sid, c, presetKind = 'text', presetCat = null) {
  const editing = !!c;
  let kind = c ? c.kind : presetKind;
  const name = h('input', { class: 'input', value: c ? c.name : '', placeholder: 'nouveau-salon', maxlength: 60 });
  const topic = h('textarea', { class: 'input', rows: 2, maxlength: 300, placeholder: 'De quoi parle ce salon ?' });
  topic.value = c ? (c.topic || '') : '';
  const cat = categorySelect(sid, c ? c.category_id : presetCat);
  const isPrivate = h('input', { type: 'checkbox', class: 'switch', checked: !!(c && c.allowed_roles && c.allowed_roles.length) });
  const picker = rolePicker(sid, c ? c.allowed_roles : []);
  const pickerWrap = h('div', { class: 'stack' + (isPrivate.checked ? '' : ' hidden') }, h('label', null, 'Rôles qui peuvent voir ce salon'), picker.el);
  isPrivate.addEventListener('change', () => pickerWrap.classList.toggle('hidden', !isPrivate.checked));
  const err = formError();
  const tagsEd = forumTagsEditor(c ? c.forum_tags : []);
  const tagsWrap = h('div', { class: 'stack' + (kind === 'forum' ? '' : ' hidden') }, h('label', null, 'Étiquettes des publications'),
    h('p', { class: 'muted small' }, 'Les membres les choisissent en publiant, et tout le monde peut filtrer le forum avec.'), tagsEd.el);
  const syncKind = () => { topicWrap.classList.toggle('hidden', kind === 'voice'); tagsWrap.classList.toggle('hidden', kind !== 'forum'); };
  const kindOpts = editing ? null : (() => {
    const opt = (id, label, desc, ic) => {
      const el = h('label', { class: 'kind-opt' + (kind === id ? ' active' : '') }, icon(ic, 22), h('div', null, h('strong', null, label), h('small', null, desc)), h('input', { type: 'radio', name: 'kind', checked: kind === id }));
      el.addEventListener('click', () => { kind = id; for (const o of el.parentNode.children) o.classList.toggle('active', o === el); syncKind(); });
      return el;
    };
    return h('div', { class: 'kind-opts' }, opt('text', 'Textuel', 'Messages, images, fichiers', 'hash'), opt('voice', 'Vocal', 'Voix, vidéo et partage d’écran', 'volume'),
      opt('forum', 'Forum', 'Des publications avec un titre, chacune avec ses réponses', 'forum'),
      opt('announcement', 'Annonces', 'Seuls les annonceurs écrivent ; d’autres serveurs peuvent le suivre', 'megaphone'));
  })();
  const topicWrap = h('div', { class: 'stack' + (kind !== 'voice' ? '' : ' hidden') }, h('label', null, kind === 'forum' ? 'Consignes du forum' : 'Sujet du salon'), topic);
  const body = h('div', { class: 'stack' },
    kindOpts,
    h('label', null, 'Nom du salon'), name,
    topicWrap, tagsWrap,
    h('label', null, 'Catégorie'), cat,
    h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, icon('lock', 14), ' Salon privé'), h('small', null, 'Seuls les rôles choisis (et les administrateurs) le voient.')), isPrivate),
    pickerWrap, err);
  if (editing) {
    body.append(h('button', { class: 'btn red outline', type: 'button', onclick: async () => {
      if (!(await confirmModal('Supprimer le salon', `Supprimer #${c.name} et tous ses messages ?`, 'Supprimer', true))) return;
      const { error } = await sb.from('channels').delete().eq('id', c.id);
      if (error) return toast(friendlyError(error), 'error');
      modalStack[modalStack.length - 1]?.();
      if (S.voice && S.voice.channelId === c.id) leaveVoice();
      await loadServers();
      if (S.view.channelId === c.id) openServer(c.server_id);
    } }, icon('trash', 16), 'Supprimer le salon'));
  }
  openModal({
    title: editing ? 'Modifier le salon' : 'Créer un salon', cls: 'small', body,
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: editing ? 'Enregistrer' : 'Créer le salon', submit: true, onClick: async () => {
      let v = name.value.trim();
      if (!v) { err.textContent = 'Donne un nom au salon.'; return false; }
      if (kind !== 'voice') v = v.toLowerCase().replace(/\s+/g, '-');
      if (isPrivate.checked && !picker.value.length && rolesOf(sid).length) { err.textContent = 'Choisis au moins un rôle, ou désactive « Salon privé ».'; return false; }
      const row = {
        name: v,
        topic: kind !== 'voice' ? topic.value.trim() : '',
        category_id: cat.value || null,
        allowed_roles: isPrivate.checked && picker.value.length ? picker.value : null,
      };
      if (kind === 'forum') row.forum_tags = tagsEd.value;
      let error;
      let id = c ? c.id : uuid();
      if (editing) ({ error } = await sb.from('channels').update(row).eq('id', c.id));
      else {
        const position = (S.channels.get(sid) || []).filter(x => (KIND_RANK[x.kind] || 0) === (KIND_RANK[kind] || 0) && (x.category_id || null) === row.category_id).length;
        ({ error } = await sb.from('channels').insert({ id, server_id: sid, kind, position, ...row }));
      }
      if (error) { err.textContent = friendlyError(error); return false; }
      await loadServers();
      if (!editing && kind !== 'voice') go({ kind: 'server', serverId: sid, channelId: id });
      else renderMain();
    } }],
  });
}

/* ------------------------------ Modération ---------------------------- */
async function moderate(action, sid, uid) {
  const name = displayName(uid, sid);
  const s = serverById(sid);
  if (action === 'kick') {
    if (await confirmModal('Expulser', `Expulser ${name} de ${s.name} ? Il pourra revenir avec une invitation.`, 'Expulser', true)) kickMember(sid, uid);
  } else if (action === 'ban') {
    const reason = h('input', { class: 'input', placeholder: 'Raison (facultatif)', maxlength: 200 });
    openModal({
      title: `Bannir ${name}`, cls: 'small', subtitle: 'Il sera retiré du serveur et ne pourra plus revenir, même avec une invitation.',
      body: h('div', { class: 'stack' }, h('label', null, 'Raison'), reason),
      actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Bannir', kind: 'red', submit: true, onClick: async () => {
        const { error } = await sb.rpc('ban_member', { sid, uid, why: reason.value.trim() });
        if (error) { toast(friendlyError(error), 'error'); return false; }
        toast(`${name} a été banni.`, 'info');
        loadMembers(sid);
      } }],
    });
  } else if (action === 'purge') {
    let hours = 24;
    const opts = h('div', { class: 'stack' }, [[1, 'La dernière heure'], [24, 'Les dernières 24 heures'], [168, 'Les 7 derniers jours']].map(([v, label]) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'purge', checked: v === hours, onchange: () => { hours = v; } }), label)));
    openModal({
      title: `Supprimer les messages de ${name}`, cls: 'small', subtitle: 'Dans tous les salons du serveur. Pratique contre le spam. Impossible d’annuler.',
      body: opts,
      actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Supprimer', kind: 'red', submit: true, onClick: async () => {
        const { data, error } = await sb.rpc('purge_member_messages', { sid, uid, hours });
        if (error) { toast(friendlyError(error), 'error'); return false; }
        toast(`${data || 0} message${data > 1 ? 's' : ''} supprimé${data > 1 ? 's' : ''}.`, 'info');
        for (const k of S.messages.keys()) if (!k.startsWith('t:')) S.messages.get(k).loaded = false;
        reloadCurrentMessages();
      } }],
    });
  } else if (action === 'timeout') {
    const until = timedOutUntil(sid, uid);
    const choices = [[0, until ? 'Lever l’exclusion' : null], [1, '1 minute'], [5, '5 minutes'], [10, '10 minutes'], [60, '1 heure'], [1440, '1 jour'], [10080, '1 semaine']].filter(c => c[1]);
    let minutes = until ? 0 : 10;
    const opts = h('div', { class: 'stack' }, choices.map(([m, label]) => h('label', { class: 'check' },
      h('input', { type: 'radio', name: 'to', checked: m === minutes, onchange: () => { minutes = m; } }), label)));
    openModal({
      title: `Exclure temporairement ${name}`, cls: 'small',
      subtitle: until ? `Exclu jusqu’à ${until.toLocaleString('fr-FR')}.` : 'Il ne pourra plus écrire, réagir ni parler en vocal pendant cette durée.',
      body: opts,
      actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Valider', kind: 'red', submit: true, onClick: async () => {
        const { error } = await sb.rpc('timeout_member', { sid, uid, minutes });
        if (error) { toast(friendlyError(error), 'error'); return false; }
        loadMembers(sid);
      } }],
    });
  }
}

async function toggleMemberRole(sid, uid, role, on) {
  const q = on
    ? sb.from('member_roles').insert({ server_id: sid, user_id: uid, role_id: role.id })
    : sb.from('member_roles').delete().eq('user_id', uid).eq('role_id', role.id);
  const { error } = await q;
  if (error) toast(friendlyError(error), 'error');
  await loadMembers(sid);
}

/* Menu d'attribution des rôles pour un membre */
function openRoleMenu(sid, uid, anchor) {
  const roles = rolesOf(sid).filter(r => canManageRole(sid, r));
  if (!roles.length) return toast('Aucun rôle que tu peux attribuer. Crée-en dans les paramètres du serveur.', 'info');
  const mine = memberRoleIds(sid, uid);
  openPopover(anchor, h('div', { class: 'menu role-menu' },
    h('div', { class: 'menu-title' }, 'Rôles'),
    roles.map(r => h('label', { class: 'menu-item check' },
      h('input', { type: 'checkbox', checked: mine.has(r.id), onchange: e => toggleMemberRole(sid, uid, r, e.target.checked) }),
      h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), h('span', null, r.name)))), { side: 'right' });
}

/* ------------------------------ Paramètres du serveur ----------------- */
function openServerSettings(s, startTab) {
  const sid = s.id;
  let tab = startTab || (can(sid, P.MANAGE_SERVER) ? 'overview' : can(sid, P.MANAGE_ROLES) ? 'roles' : isModerator(sid) ? 'moderation' : 'members');
  let selectedRole = null;
  const nav = h('div', { class: 'set-nav' });
  const pane = h('div', { class: 'set-pane' });

  const tabs = [
    ['overview', 'Vue d’ensemble', can(sid, P.MANAGE_SERVER)],
    ['roles', 'Rôles', can(sid, P.MANAGE_ROLES)],
    ['members', 'Membres', true],
    ['invites', 'Invitations', can(sid, P.CREATE_INVITE) || can(sid, P.MANAGE_SERVER)],
    ['bans', 'Bannissements', can(sid, P.BAN)],
    ['emojis', 'Émojis', can(sid, P.MANAGE_EXPRESSIONS)],
    ['stickers', 'Stickers', can(sid, P.MANAGE_EXPRESSIONS)],
    ['sounds', 'Soundboard', can(sid, P.MANAGE_EXPRESSIONS)],
    ['bots', 'Webhooks et bots', can(sid, P.WEBHOOKS) || can(sid, P.MANAGE_SERVER)],
    ['moderation', 'Modération', isModerator(sid)],
    ['automod', 'AutoMod', isModerator(sid)],
    ['onboarding', 'Accueil et règles', can(sid, P.MANAGE_SERVER)],
    ['template', 'Modèle du serveur', can(sid, P.MANAGE_SERVER)],
    ['modlog', 'Journal de modération', isModerator(sid)],
  ];

  const draw = () => {
    const srv = serverById(sid) || s;
    nav.replaceChildren(
      h('div', { class: 'set-cat ellipsis' }, srv.name),
      tabs.filter(t => t[2]).map(([id, label]) => h('button', { type: 'button', class: 'set-item' + (tab === id ? ' active' : ''), onclick: () => { tab = id; draw(); } }, label)),
      isOwner(sid) ? [h('div', { class: 'menu-sep' }), h('button', { type: 'button', class: 'set-item danger', onclick: async () => {
        if (await confirmModal(`Supprimer « ${srv.name} »`, 'Tous les salons et messages seront définitivement supprimés.', 'Supprimer', true)) { modalStack[modalStack.length - 1]?.(); deleteServer(srv); }
      } }, 'Supprimer le serveur')] : null);
    ({
      overview: drawOverview, roles: drawRoles, members: drawMembers, invites: drawInvites, bans: drawBans,
      emojis: () => drawExpressionsTab(pane, sid, 'emojis'),
      stickers: () => drawExpressionsTab(pane, sid, 'stickers'),
      sounds: () => drawSoundsTab(pane, sid),
      bots: () => drawBotsTab(pane, sid, () => tab === 'bots'),
      moderation: () => drawModerationTab(pane, sid),
      modlog: () => drawAuditTab(pane, sid, () => tab === 'modlog'),
      automod: () => drawAutomodTab(pane, sid),
      onboarding: () => drawOnboardingTab(pane, sid),
      template: () => drawTemplateTab(pane, sid),
    })[tab](srv);
  };

  const drawOverview = srv => {
    const icon_ = imagePicker(srv.icon_url, 'Icône');
    const banner = imagePicker(srv.banner_url, 'Bannière', 'banner');
    const name = h('input', { class: 'input', value: srv.name, maxlength: 60 });
    const desc = h('textarea', { class: 'input', rows: 3, maxlength: 300, placeholder: 'Présente ton serveur en quelques mots' });
    desc.value = srv.description || '';
    let bColor = srv.banner_color || '';
    const bColorIn = h('input', { type: 'color', value: bColor || '#5b3df5', oninput: e => { bColor = e.target.value; } });
    const bColorClear = h('button', { class: 'link-btn small', type: 'button', onclick: () => { bColor = ''; toast('Couleur retirée (pense à enregistrer).', 'info'); } }, 'Sans couleur');
    const err = formError();
    const ok = h('div', { class: 'form-info' });
    pane.replaceChildren(h('h2', null, 'Vue d’ensemble'),
      h('div', { class: 'overview-grid' }, h('div', { class: 'stack' }, h('label', null, 'Icône'), icon_.el),
        h('div', { class: 'stack grow' }, h('label', null, 'Nom du serveur'), name, h('label', null, 'Description'), desc)),
      h('label', null, 'Bannière (en haut de la liste des salons et dans les invitations)'), banner.el,
      h('p', { class: 'muted small' }, 'GIF animé accepté : choisis « Garder l’original (animé) » au recadrage.'),
      h('div', { class: 'row' }, h('label', null, 'Couleur de bannière (sans image)'), bColorIn, bColorClear),
      err, ok,
      h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
        err.textContent = ''; ok.textContent = '';
        try {
          const patch = { name: name.value.trim() || srv.name, description: desc.value.trim() };
          if (S.v13) patch.banner_color = bColor || null;
          if (icon_.file) patch.icon_url = (await uploadFile(icon_.file)).url;
          if (banner.file) patch.banner_url = (await uploadFile(banner.file)).url;
          if (banner.removed) patch.banner_url = null;
          const { error } = await sb.from('servers').update(patch).eq('id', sid);
          if (error) throw error;
          await loadServers();
          ok.textContent = 'Modifications enregistrées.';
        } catch (ex) { err.textContent = friendlyError(ex); }
      } }, 'Enregistrer')));
  };

  const drawRoles = srv => {
    const roles = rolesOf(sid);
    const list = h('div', { class: 'role-list' },
      h('button', { class: 'btn small', type: 'button', onclick: async () => {
        const top = isOwner(sid) ? (roles[0]?.position || 0) + 1 : Math.max(1, topPosition(sid, S.me.id) - 1);
        const id = uuid();
        const { error } = await sb.from('roles').insert({ id, server_id: sid, name: 'nouveau rôle', color: ROLE_COLORS[roles.length % ROLE_COLORS.length], permissions: 0, position: Math.max(1, top) });
        if (error) return toast(friendlyError(error), 'error');
        selectedRole = id;
        await loadServers();
        draw();
      } }, icon('plus', 14), 'Créer un rôle'),
      h('button', { type: 'button', class: 'role-item' + (selectedRole === 'everyone' ? ' active' : ''), onclick: () => { selectedRole = 'everyone'; draw(); } },
        h('span', { class: 'role-dot', style: { background: '#99aab5' } }), '@everyone'),
      roles.map(r => h('button', { type: 'button', class: 'role-item' + (selectedRole === r.id ? ' active' : ''), onclick: () => { selectedRole = r.id; draw(); } },
        h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), h('span', { class: 'ellipsis' }, r.name),
        !canManageRole(sid, r) ? icon('lock', 12) : null)));
    const editor = h('div', { class: 'role-editor' });
    if (!selectedRole) editor.append(h('p', { class: 'muted' }, 'Choisis un rôle à gauche, ou crée-en un. Les rôles les plus hauts dans la liste sont au-dessus des autres : on ne peut gérer que les rôles en dessous du sien.'));
    else if (selectedRole === 'everyone') editor.append(...permissionEditor(srv, null));
    else {
      const r = roleById(sid, selectedRole);
      if (r) editor.append(...roleEditor(srv, r));
    }
    pane.replaceChildren(h('h2', null, 'Rôles'), h('div', { class: 'roles-layout' }, list, editor));
  };

  const permToggles = (value, editable, onChange) => {
    let v = Number(value);
    const myPerms = permsOf(sid);
    return [h('div', { class: 'perm-list' }, PERM_LIST.map(([key, label, desc]) => {
      const bit = P[key];
      const allowed = editable && (myPerms & bit) === bit;
      return h('label', { class: 'toggle-row' + (allowed ? '' : ' disabled') },
        h('div', null, h('strong', null, label), h('small', null, desc)),
        h('input', { type: 'checkbox', class: 'switch', checked: (v & bit) === bit, disabled: !allowed, onchange: e => { v = e.target.checked ? (v | bit) : (v & ~bit); onChange(v); } }));
    }))];
  };

  const permissionEditor = srv => {
    let value = Number(srv.default_permissions ?? 40704);
    const editable = can(sid, P.MANAGE_ROLES);
    const err = formError();
    return [
      h('h3', null, 'Permissions de @everyone'),
      h('p', { class: 'muted small' }, 'Ce que tous les membres peuvent faire, même sans rôle.'),
      ...permToggles(value, editable, v => { value = v; }),
      err,
      editable ? h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
        const { error } = await sb.from('servers').update({ default_permissions: value }).eq('id', sid);
        if (error) return (err.textContent = friendlyError(error));
        await loadServers();
        toast('Permissions enregistrées.', 'info');
      } }, 'Enregistrer')) : null,
    ];
  };

  const roleEditor = (srv, r) => {
    const editable = canManageRole(sid, r);
    const name = h('input', { class: 'input', value: r.name, maxlength: 40, disabled: !editable });
    let color = r.color || '';
    const colorInput = h('input', { type: 'color', value: color || '#99aab5', disabled: !editable, oninput: e => { color = e.target.value; swatches.querySelectorAll('.swatch').forEach(x => x.classList.remove('active')); } });
    const swatches = h('div', { class: 'swatches' },
      ROLE_COLORS.map(c => h('button', { type: 'button', class: 'swatch' + (c === color ? ' active' : ''), style: { background: c }, disabled: !editable, onclick: e => { color = c; colorInput.value = c; swatches.querySelectorAll('.swatch').forEach(x => x.classList.toggle('active', x === e.currentTarget)); } })),
      colorInput);
    const hoist = h('input', { type: 'checkbox', class: 'switch', checked: r.hoist, disabled: !editable });
    const mentionable = h('input', { type: 'checkbox', class: 'switch', checked: r.mentionable !== false, disabled: !editable });
    let perms = Number(r.permissions);
    const err = formError();
    const members = (S.members.get(sid) || []).filter(uid => memberRoleIds(sid, uid).has(r.id));
    const move = async dir => {
      const roles = rolesOf(sid);
      const i = roles.findIndex(x => x.id === r.id);
      const other = roles[i + (dir === 'up' ? -1 : 1)];
      if (!other) return;
      if (!canManageRole(sid, other) || !canManageRole(sid, r)) return toast('Tu ne peux déplacer que des rôles en dessous du tien.', 'error');
      const a = r.position;
      const b = other.position === a ? a + (dir === 'up' ? 1 : -1) : other.position;
      const r1 = await sb.from('roles').update({ position: b }).eq('id', r.id);
      const r2 = await sb.from('roles').update({ position: a }).eq('id', other.id);
      if (r1.error || r2.error) toast(friendlyError(r1.error || r2.error), 'error');
      await loadServers();
      draw();
    };
    return [
      h('div', { class: 'row' }, h('h3', { class: 'grow' }, 'Modifier le rôle'),
        editable ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => move('up') }, h('span', { style: { transform: 'rotate(180deg)', display: 'inline-flex' } }, icon('chevron', 18))), 'Monter') : null,
        editable ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => move('down') }, icon('chevron', 18)), 'Descendre') : null),
      !editable ? h('p', { class: 'muted small' }, 'Ce rôle est au même niveau que le tien ou au-dessus : tu ne peux pas le modifier.') : null,
      h('label', null, 'Nom du rôle'), name,
      h('label', null, 'Couleur'), swatches,
      h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Afficher séparément'), h('small', null, 'Les membres avec ce rôle forment un groupe à part dans la liste des membres.')), hoist),
      S.v15 ? h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Tout le monde peut le mentionner'), h('small', null, `@${r.name} notifie tous les membres qui ont ce rôle. Sinon, seuls ceux qui ont « Mentionner @everyone » peuvent.`)), mentionable) : null,
      h('h3', null, 'Permissions'),
      ...permToggles(perms, editable, v => { perms = v; }),
      h('h3', null, `Membres (${members.length})`),
      h('p', { class: 'muted small' }, members.length ? members.map(uid => displayName(uid, sid)).join(', ') : 'Personne. Attribue ce rôle depuis l’onglet Membres ou la liste des membres.'),
      err,
      editable ? h('div', { class: 'row' },
        h('button', { class: 'btn', type: 'button', onclick: async () => {
          const { error } = await sb.from('roles').update({ name: name.value.trim() || r.name, color: color || null, hoist: hoist.checked, permissions: perms, ...(S.v15 ? { mentionable: mentionable.checked } : {}) }).eq('id', r.id);
          if (error) return (err.textContent = friendlyError(error));
          await loadServers();
          toast('Rôle enregistré.', 'info');
          draw();
        } }, 'Enregistrer'),
        h('button', { class: 'btn red outline', type: 'button', onclick: async () => {
          if (!(await confirmModal('Supprimer le rôle', `Supprimer le rôle « ${r.name} » ?`, 'Supprimer', true))) return;
          const { error } = await sb.from('roles').delete().eq('id', r.id);
          if (error) return toast(friendlyError(error), 'error');
          selectedRole = null;
          await loadServers();
          draw();
        } }, 'Supprimer le rôle')) : null,
    ];
  };

  const drawMembers = () => {
    const q = h('input', { class: 'input', placeholder: 'Rechercher un membre' });
    const list = h('div', { class: 'member-admin' });
    const fill = () => {
      const term = q.value.trim().toLowerCase();
      const ids = (S.members.get(sid) || []).filter(uid => !term || displayName(uid, sid).toLowerCase().includes(term) || profile(uid).username.toLowerCase().includes(term))
        .sort((a, b) => displayName(a, sid).localeCompare(displayName(b, sid)));
      list.replaceChildren(ids.map(uid => {
        const roles = memberRolesSorted(sid, uid);
        const to = timedOutUntil(sid, uid);
        const rank = outranks(sid, uid);
        return h('div', { class: 'member-admin-row' },
          avatarEl(uid, 36, { sid }),
          h('div', { class: 'grow', style: { minWidth: 0 } },
            h('div', null, h('strong', { style: { color: roleColor(sid, uid) || '' } }, displayName(uid, sid)), h('span', { class: 'muted' }, ' @' + profile(uid).username),
              isOwner(sid, uid) ? h('span', { class: 'crown' }, ' ', icon('crown', 13)) : null,
              to ? h('span', { class: 'timeout-tag' }, `exclu jusqu’à ${fmtTime(to.toISOString())}`) : null),
            h('div', { class: 'role-chips' }, roles.map(r => h('span', { class: 'role-chip' }, h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), r.name)),
              can(sid, P.MANAGE_ROLES) ? h('button', { class: 'role-chip add', type: 'button', onclick: e => openRoleMenu(sid, uid, e.currentTarget) }, icon('plus', 12)) : null)),
          h('div', { class: 'row' },
            rank && can(sid, P.TIMEOUT) ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => moderate('timeout', sid, uid) }, icon('clock', 18)), 'Exclure temporairement') : null,
            rank && can(sid, P.KICK) ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => moderate('kick', sid, uid) }, icon('logout', 18)), 'Expulser') : null,
            rank && can(sid, P.BAN) ? tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: () => moderate('ban', sid, uid) }, icon('ban', 18)), 'Bannir') : null));
      }));
    };
    q.addEventListener('input', fill);
    pane.replaceChildren(h('h2', null, `Membres (${(S.members.get(sid) || []).length})`), q, list);
    fill();
  };

  const drawInvites = async srv => {
    pane.replaceChildren(h('h2', null, 'Invitations'), h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    const { data } = await sb.from('invites').select('*').eq('server_id', sid).order('created_at', { ascending: false });
    await ensureProfiles((data || []).map(i => i.created_by).filter(Boolean));
    if (tab !== 'invites') return;
    const hours = h('select', { class: 'input' }, [[1, '1 heure'], [24, '1 jour'], [168, '7 jours'], [0, 'Jamais']].map(([v, l]) => h('option', { value: v, selected: v === 168 }, l)));
    const uses = h('select', { class: 'input' }, [[0, 'Illimité'], [1, '1 utilisation'], [5, '5'], [10, '10'], [25, '25']].map(([v, l]) => h('option', { value: v }, l)));
    const now = new Date();
    pane.replaceChildren(
      h('h2', null, 'Invitations'),
      h('div', { class: 'invite-perm' },
        h('div', null, h('strong', null, 'Code permanent'), h('small', { class: 'muted' }, ' — ne expire jamais')),
        h('div', { class: 'copy-row' }, h('input', { class: 'input code', value: srv.invite_code, readonly: true }),
          h('button', { class: 'btn', type: 'button', onclick: () => { navigator.clipboard.writeText(srv.invite_code); toast('Code copié.', 'info'); } }, 'Copier'),
          can(sid, P.MANAGE_SERVER) ? h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
            const { data: c, error } = await sb.rpc('regenerate_invite', { sid });
            if (error) return toast(friendlyError(error), 'error');
            await loadServers();
            toast("Nouveau code permanent : l'ancien ne marche plus.", 'info');
            draw();
          } }, 'Changer') : null)),
      can(sid, P.CREATE_INVITE) ? h('div', { class: 'invite-new' },
        h('h3', null, 'Nouvelle invitation'),
        h('div', { class: 'grid2' }, h('div', { class: 'stack' }, h('label', null, 'Expire après'), hours), h('div', { class: 'stack' }, h('label', null, 'Nombre d’utilisations'), uses)),
        h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
          const { data: code, error } = await sb.rpc('create_invite', { sid, hours: Number(hours.value), max_uses: Number(uses.value) });
          if (error) return toast(friendlyError(error), 'error');
          navigator.clipboard.writeText(code).catch(() => {});
          toast(`Invitation ${code} créée et copiée.`, 'info');
          drawInvites(serverById(sid));
        } }, 'Créer et copier'))) : null,
      h('h3', null, 'Invitations actives'),
      (data || []).length ? h('div', { class: 'invite-list' }, data.map(inv => {
        const expired = (inv.expires_at && new Date(inv.expires_at) < now) || (inv.max_uses && inv.uses >= inv.max_uses);
        return h('div', { class: 'invite-row' + (expired ? ' expired' : '') },
          h('code', null, inv.code),
          h('span', { class: 'muted small grow' },
            `par ${inv.created_by ? displayName(inv.created_by, sid) : '?'} · ${inv.uses}${inv.max_uses ? '/' + inv.max_uses : ''} utilisation${inv.uses > 1 ? 's' : ''} · `,
            inv.expires_at ? (expired && new Date(inv.expires_at) < now ? 'expirée' : 'expire le ' + new Date(inv.expires_at).toLocaleString('fr-FR')) : 'sans expiration'),
          tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => { navigator.clipboard.writeText(inv.code); toast('Code copié.', 'info'); } }, icon('copy', 16)), 'Copier'),
          (inv.created_by === S.me.id || can(sid, P.MANAGE_SERVER)) ? tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
            const { error } = await sb.from('invites').delete().eq('code', inv.code);
            if (error) return toast(friendlyError(error), 'error');
            drawInvites(serverById(sid));
          } }, icon('trash', 16)), 'Révoquer') : null);
      })) : h('p', { class: 'muted small' }, 'Aucune invitation temporaire pour l’instant.'));
  };

  const drawBans = async () => {
    pane.replaceChildren(h('h2', null, 'Bannissements'), h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    const { data } = await sb.from('bans').select('*').eq('server_id', sid).order('created_at', { ascending: false });
    await ensureProfiles((data || []).flatMap(b => [b.user_id, b.banned_by]).filter(Boolean));
    if (tab !== 'bans') return;
    pane.replaceChildren(h('h2', null, `Bannissements (${(data || []).length})`),
      (data || []).length ? h('div', { class: 'member-admin' }, data.map(b => h('div', { class: 'member-admin-row' },
        avatarEl(b.user_id, 36),
        h('div', { class: 'grow' }, h('strong', null, nameOf(b.user_id)), h('span', { class: 'muted' }, ' @' + profile(b.user_id).username),
          h('div', { class: 'muted small' }, (b.reason ? `« ${b.reason} » · ` : '') + `par ${b.banned_by ? nameOf(b.banned_by) : '?'} le ${new Date(b.created_at).toLocaleDateString('fr-FR')}`)),
        h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
          const { error } = await sb.from('bans').delete().eq('server_id', sid).eq('user_id', b.user_id);
          if (error) return toast(friendlyError(error), 'error');
          toast(`${nameOf(b.user_id)} peut de nouveau rejoindre le serveur.`, 'info');
          drawBans();
        } }, 'Révoquer le bannissement')))) : h('p', { class: 'muted' }, 'Personne n’est banni de ce serveur.'));
  };

  const onMembers = e => { if (e.detail === sid && ['members', 'roles', 'moderation'].includes(tab)) draw(); };
  const onExpr = () => { if (['emojis', 'stickers'].includes(tab)) draw(); };
  const onInvites = () => { if (tab === 'invites') drawInvites(serverById(sid)); };
  window.addEventListener('members-loaded', onMembers);
  window.addEventListener('invites-changed', onInvites);
  window.addEventListener('expressions-changed', onExpr);
  loadMembers(sid);
  draw();
  openModal({
    cls: 'settings', body: h('div', { class: 'settings-wrap' }, nav, pane),
    onClose: () => { window.removeEventListener('members-loaded', onMembers); window.removeEventListener('invites-changed', onInvites); window.removeEventListener('expressions-changed', onExpr); },
  });
}

/* ------------------------------ Profil de serveur --------------------- */
function openServerProfile(sid) {
  const info = memberInfo(sid, S.me.id) || {};
  const nick = h('input', { class: 'input', value: info.nickname || '', maxlength: 32, placeholder: S.me.display_name || S.me.username, disabled: !can(sid, P.NICKNAME) });
  const pic = imagePicker(info.avatar_url || S.me.avatar_url, 'Avatar');
  const err = formError();
  openModal({
    title: 'Profil sur ce serveur', subtitle: `Ton pseudo et ton avatar sur « ${serverById(sid)?.name} » uniquement.`, cls: 'small',
    body: h('div', { class: 'stack center' }, pic.el,
      h('label', null, 'Pseudo sur le serveur'), nick,
      !can(sid, P.NICKNAME) ? h('p', { class: 'muted small' }, 'Tu n’as pas la permission de changer de pseudo sur ce serveur.') : null,
      info.avatar_url ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        const { error } = await sb.rpc('set_server_profile', { sid, nick: nick.value.trim(), avatar: '' });
        if (error) return (err.textContent = friendlyError(error));
        modalStack[modalStack.length - 1]?.();
        loadMembers(sid);
      } }, 'Revenir à mon avatar habituel') : null,
      err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Enregistrer', submit: true, onClick: async () => {
      try {
        let avatar = info.avatar_url || '';
        if (pic.file) avatar = (await uploadFile(pic.file)).url;
        const { error } = await sb.rpc('set_server_profile', { sid, nick: nick.value.trim(), avatar });
        if (error) throw error;
        await loadMembers(sid);
      } catch (ex) { err.textContent = friendlyError(ex); return false; }
    } }],
  });
}

/* ------------------------------ Messages épinglés & recherche --------- */
async function openPinned(anchor) {
  const key = currentKey();
  if (!key) return;
  const [kind, id] = key.split(':');
  let q = sb.from('messages').select('*').eq('pinned', true).order('pinned_at', { ascending: false }).limit(50);
  q = kind === 'c' ? (S.v13 ? q.eq('channel_id', id).is('post_id', null) : q.eq('channel_id', id)) : kind === 'p' ? q.eq('post_id', id) : q.eq('thread_id', id);
  const { data, error } = await q;
  if (error) return toast(friendlyError(error), 'error');
  await ensureProfiles((data || []).map(m => m.author_id));
  const sid = currentServerId();
  const panel = h('div', { class: 'menu pinned-panel' },
    h('div', { class: 'menu-title' }, icon('pin', 14), ' Messages épinglés'),
    (data || []).length ? data.map(m => h('div', { class: 'pinned-item', onclick: () => { popoverClose?.(); jumpOrLoad(m); } },
      avatarEl(m.author_id, 28, { sid }),
      h('div', { class: 'grow', style: { minWidth: 0 } },
        h('div', null, h('strong', null, displayName(m.author_id, sid)), h('span', { class: 'muted small' }, ' ' + fmtDate(m.created_at))),
        h('div', { class: 'pinned-text', html: renderMarkdown(m.content || (m.attachments?.length ? '📎 Pièce jointe' : '')) })),
      (sid ? can(sid, P.MANAGE_MESSAGES) : true) ? tip(h('button', { class: 'icon-btn small', onclick: async e => { e.stopPropagation(); popoverClose?.(); await setPinned(m, false); } }, icon('x', 14)), 'Désépingler') : null))
      : h('p', { class: 'muted small', style: { padding: '8px' } }, 'Aucun message épinglé ici. Survole un message et clique sur l’épingle pour l’ajouter.'));
  openPopover(anchor, panel, { side: 'bottom' });
  const pop = panel.closest('.popover');
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, r.right - pop.offsetWidth) + 'px';
}

async function runSearch(query) {
  const key = currentKey();
  if (!key || !query.trim()) { S.search = null; renderMembers(); return; }
  const [kind, id] = key.split(':');
  let q = sb.from('messages').select('*').ilike('content', `%${query.trim().replace(/[\\%_]/g, '\\$&')}%`).order('created_at', { ascending: false }).limit(50);
  q = kind === 'c' ? (S.v13 ? q.eq('channel_id', id).is('post_id', null) : q.eq('channel_id', id)) : kind === 'p' ? q.eq('post_id', id) : q.eq('thread_id', id);
  S.search = { key, query, results: null };
  renderMembers();
  const { data, error } = await q;
  if (error) return toast(friendlyError(error), 'error');
  await ensureProfiles((data || []).map(m => m.author_id));
  if (!S.search || S.search.key !== key) return;
  S.search.results = data || [];
  renderMembers();
}

/* Va au message : s'il n'est pas chargé, charge l'historique jusqu'à lui */
async function jumpOrLoad(m) {
  const key = keyOfMessage(m);
  if (key !== currentKey()) return;
  const b = box(key);
  let guard = 0;
  while (!b.list.some(x => x.id === m.id) && b.hasMore && guard++ < 20) {
    if (!(await loadOlder(key))) break;
  }
  refreshMessages();
  requestAnimationFrame(() => jumpTo(m.id));
}
