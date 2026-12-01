'use strict';
/* =====================================================================
 *  Midcord 1.5 — dossiers de serveurs dans la barre de gauche
 *  Glisse un serveur sur un autre pour créer un dossier, sur un dossier
 *  pour l'y ajouter, ou entre deux icônes pour le déplacer.
 *  Ordre et dossiers suivent ton compte (préférences synchronisées).
 * ===================================================================== */

const FOLDER_COLORS = ['#7c5cff', '#5865f2', '#23a55a', '#f0b232', '#f0464a', '#eb459e', '#3ba7d6', '#858694'];

/* Liste ordonnée pour la barre : { server } ou { folder, servers } */
function railEntries() {
  const known = new Set(S.servers.map(s => s.id));
  const folders = (S.prefs.folders || []).map(f => ({ ...f, ids: (f.ids || []).filter(id => known.has(id)) })).filter(f => f.ids.length);
  const inFolder = new Map();
  for (const f of folders) for (const id of f.ids) inFolder.set(id, f);
  const order = (S.prefs.order || []).filter(x => x.startsWith('f:') ? folders.some(f => 'f:' + f.id === x) : known.has(x) && !inFolder.has(x));
  for (const s of S.servers) if (!inFolder.has(s.id) && !order.includes(s.id)) order.push(s.id);
  for (const f of folders) if (!order.includes('f:' + f.id)) order.push('f:' + f.id);
  return order.map(x => x.startsWith('f:')
    ? (f => ({ folder: f, servers: f.ids.map(serverById).filter(Boolean) }))(folders.find(f => 'f:' + f.id === x))
    : { server: serverById(x) }).filter(e => e.server || e.folder);
}
function saveRail(entries) {
  S.prefs.order = entries.map(e => e.folder ? 'f:' + e.folder.id : e.server.id);
  S.prefs.folders = entries.filter(e => e.folder).map(e => ({ id: e.folder.id, name: e.folder.name || '', color: e.folder.color, open: !!e.folder.open, ids: e.servers.map(s => s.id) }));
  savePrefs();
  renderRail();
}

function serverStats(s) {
  const chans = S.channels.get(s.id) || [];
  const serverMuted = isMuted(s.id);
  const unread = !serverMuted && chans.some(c => S.unread.has('c:' + c.id) && !channelMuted(c));
  let mentions = chans.reduce((n, c) => n + (S.mentions.get('c:' + c.id) || 0), 0);
  for (const [k, n] of S.mentions) if (k.startsWith('p:') && chans.some(c => c.id === postById(k.slice(2))?.channel_id)) mentions += n;
  return { unread, mentions, muted: serverMuted };
}

function serverRailItem(s, inFolder) {
  const { unread, mentions, muted } = serverStats(s);
  const active = S.view.kind === 'server' && S.view.serverId === s.id;
  const inVoice = S.voice && S.voice.serverId === s.id;
  const el = tip(h('div', { class: 'rail-item' + (active ? ' active' : '') + (unread ? ' unread' : '') + (muted ? ' muted' : '') + (inFolder ? ' in-folder' : ''),
    dataset: { rail: s.id }, onclick: () => openServer(s.id) },
  h('div', { class: 'pill' }),
  serverIconEl(s),
  inVoice ? h('div', { class: 'voice-badge' }, icon('volume', 12)) : null,
  mentions ? h('div', { class: 'badge' }, mentions > 99 ? '99+' : mentions) : null), s.name);
  railDrag(el, { kind: 'server', id: s.id });
  return el;
}

function folderRailItems(f, servers) {
  let unread = false, mentions = 0;
  for (const s of servers) { const st = serverStats(s); unread = unread || st.unread; mentions += st.mentions; }
  const active = servers.some(s => S.view.kind === 'server' && S.view.serverId === s.id);
  const toggle = () => { f.open = !f.open; const entries = railEntries(); const e = entries.find(x => x.folder && x.folder.id === f.id); if (e) e.folder.open = f.open; saveRail(entries); };
  const head = tip(h('div', { class: 'rail-item folder' + (f.open ? ' open' : '') + (unread && !f.open ? ' unread' : '') + (active && !f.open ? ' active' : ''), dataset: { rail: 'f:' + f.id }, onclick: toggle },
    h('div', { class: 'pill' }),
    f.open ? h('div', { class: 'folder-icon open', style: { color: f.color || '#7c5cff' } }, icon('folder', 22))
      : h('div', { class: 'folder-icon', style: { background: (f.color || '#7c5cff') + '40' } }, servers.slice(0, 4).map(s => serverIconEl(s, 18))),
    !f.open && mentions ? h('div', { class: 'badge' }, mentions > 99 ? '99+' : mentions) : null), f.name || servers.map(s => s.name).slice(0, 3).join(', '));
  railDrag(head, { kind: 'folder', id: f.id });
  if (!f.open) return [head];
  return [h('div', { class: 'folder-open', style: { background: (f.color || '#7c5cff') + '22' } }, head, servers.map(s => serverRailItem(s, f)))];
}

/* ------------------------------ Glisser-déposer ----------------------- */
let railDragging = null;
function railDrag(el, what) {
  el.draggable = true;
  el.addEventListener('dragstart', e => { railDragging = what; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'rail'); el.classList.add('dragging'); });
  el.addEventListener('dragend', () => { railDragging = null; el.classList.remove('dragging'); document.querySelectorAll('.rail-drop').forEach(x => x.classList.remove('rail-drop', 'before', 'after', 'merge')); });
  el.addEventListener('dragover', e => {
    if (!railDragging) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    const y = (e.clientY - r.top) / r.height;
    const zone = y < 0.28 ? 'before' : y > 0.72 ? 'after' : 'merge';
    el.classList.add('rail-drop');
    el.classList.toggle('before', zone === 'before');
    el.classList.toggle('after', zone === 'after');
    el.classList.toggle('merge', zone === 'merge' && !(railDragging.kind === 'folder'));
  });
  el.addEventListener('dragleave', () => el.classList.remove('rail-drop', 'before', 'after', 'merge'));
  el.addEventListener('drop', e => {
    e.preventDefault();
    const zone = el.classList.contains('before') ? 'before' : el.classList.contains('after') ? 'after' : 'merge';
    el.classList.remove('rail-drop', 'before', 'after', 'merge');
    if (railDragging) railDrop(railDragging, what, zone);
    railDragging = null;
  });
}
function railDrop(src, dst, zone) {
  if (src.kind === dst.kind && src.id === dst.id) return;
  const entries = railEntries();
  // Retire la source de là où elle est
  let moving;
  if (src.kind === 'folder') {
    const i = entries.findIndex(e => e.folder && e.folder.id === src.id);
    if (i < 0) return;
    moving = entries.splice(i, 1)[0];
    if (dst.kind === 'server' && entries.some(e => e.folder && e.servers.some(s => s.id === dst.id))) dst = { kind: 'folder', id: entries.find(e => e.folder && e.servers.some(s => s.id === dst.id)).folder.id };
    zone = zone === 'merge' ? 'after' : zone;
  } else {
    const s = serverById(src.id);
    for (const e of entries) if (e.folder) e.servers = e.servers.filter(x => x.id !== src.id);
    const i = entries.findIndex(e => e.server && e.server.id === src.id);
    if (i >= 0) entries.splice(i, 1);
    moving = { server: s };
  }
  const clean = () => entries.filter(e => !e.folder || e.servers.length > 0 || e === moving);
  // Destination dans un dossier ouvert ?
  const hostFolder = dst.kind === 'server' ? entries.find(e => e.folder && e.servers.some(s => s.id === dst.id)) : null;
  if (moving.server && hostFolder && zone !== 'merge') {
    const j = hostFolder.servers.findIndex(s => s.id === dst.id);
    hostFolder.servers.splice(zone === 'after' ? j + 1 : j, 0, moving.server);
    return saveRail(clean());
  }
  if (moving.server && zone === 'merge') {
    if (dst.kind === 'folder' || hostFolder) {
      const f = hostFolder || entries.find(e => e.folder && e.folder.id === dst.id);
      f.servers.push(moving.server);
      return saveRail(clean());
    }
    const j = entries.findIndex(e => e.server && e.server.id === dst.id);
    if (j < 0) return;
    const folder = { folder: { id: uuid().slice(0, 8), name: '', color: FOLDER_COLORS[(S.prefs.folders || []).length % FOLDER_COLORS.length], open: false }, servers: [entries[j].server, moving.server] };
    entries.splice(j, 1, folder);
    toast('Dossier créé : clic droit dessus pour le renommer.', 'info');
    return saveRail(clean());
  }
  const j = entries.findIndex(e => dst.kind === 'folder' ? e.folder && e.folder.id === dst.id : (e.server && e.server.id === dst.id) || (e.folder && e.servers.some(s => s.id === dst.id)));
  entries.splice(j < 0 ? entries.length : zone === 'after' ? j + 1 : j, 0, moving);
  saveRail(clean());
}

/* ------------------------------ Clic droit ---------------------------- */
function openFolderMenu(fid, x, y) {
  const entries = railEntries();
  const e = entries.find(z => z.folder && z.folder.id === fid);
  if (!e) return;
  const name = h('input', { class: 'input', value: e.folder.name || '', maxlength: 40, placeholder: 'Nom du dossier' });
  name.addEventListener('change', () => { e.folder.name = name.value.trim(); saveRail(entries); });
  name.addEventListener('keydown', ev => { if (ev.key === 'Enter') { e.folder.name = name.value.trim(); saveRail(entries); popoverClose?.(); } });
  openPopover(null, h('div', { class: 'menu folder-menu' },
    h('div', { class: 'um-vol' }, h('span', { class: 'small' }, 'Nom'), name),
    h('div', { class: 'um-vol' }, h('span', { class: 'small' }, 'Couleur'), h('div', { class: 'row swatches' }, FOLDER_COLORS.map(c => h('button', { type: 'button', class: 'swatch' + (e.folder.color === c ? ' active' : ''), style: { background: c },
      onclick: () => { e.folder.color = c; saveRail(entries); popoverClose?.(); } })))),
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item', onclick: () => { popoverClose?.(); for (const s of e.servers) markServerRead(s.id); } }, h('span', null, 'Tout marquer comme lu'), icon('check', 16)),
    h('button', { class: 'menu-item danger', onclick: () => {
      popoverClose?.();
      const i = entries.indexOf(e);
      entries.splice(i, 1, ...e.servers.map(s => ({ server: s })));
      saveRail(entries);
    } }, h('span', null, 'Dissoudre le dossier'), icon('x', 16))), { x, y });
  setTimeout(() => name.focus(), 0);
}
function openRailServerMenu(sid, x, y) {
  const s = serverById(sid);
  if (!s) return;
  const entries = railEntries();
  const host = entries.find(e => e.folder && e.servers.some(z => z.id === sid));
  const item = (label, ic, fn, cls = '') => h('button', { class: 'menu-item ' + cls, onclick: () => { popoverClose?.(); fn(); } }, h('span', null, label), icon(ic, 16));
  openPopover(null, h('div', { class: 'menu' },
    item('Marquer comme lu', 'check', () => markServerRead(sid)),
    item(isMuted(sid) ? 'Réactiver le serveur' : 'Rendre muet le serveur', 'volume', () => {
      const p = { ...notifPref(sid) };
      if (isMuted(sid)) delete p.muteUntil; else p.muteUntil = 'forever';
      if (Object.keys(p).length) S.prefs.notif[sid] = p; else delete S.prefs.notif[sid];
      savePrefs(); renderRail(); renderSidebar();
    }),
    item('Notifications…', 'settings', () => openNotifSettings({ id: sid, name: s.name, server: true })),
    host ? item('Sortir du dossier', 'folder', () => {
      host.servers = host.servers.filter(z => z.id !== sid);
      const i = entries.indexOf(host);
      entries.splice(i + 1, 0, { server: s });
      saveRail(entries.filter(e => !e.folder || e.servers.length));
    }) : null,
    h('div', { class: 'menu-sep' }),
    item('Inviter des amis', 'users', () => openInvite(s)),
    item('Paramètres du serveur', 'settings', () => openServerSettings(s))), { x, y });
}
document.addEventListener('contextmenu', e => {
  const el = e.target.closest('#rail [data-rail]');
  if (!el) return;
  e.preventDefault();
  const id = el.dataset.rail;
  if (id.startsWith('f:')) openFolderMenu(id.slice(2), e.clientX, e.clientY);
  else openRailServerMenu(id, e.clientX, e.clientY);
});
