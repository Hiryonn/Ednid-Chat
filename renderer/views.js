'use strict';
/* =====================================================================
 *  Midcord — affichage
 * ===================================================================== */

function avatarEl(userId, size = 32, { status = false, speaking = false, sid = null } = {}) {
  const p = profile(userId);
  const el = h('div', { class: 'avatar' + (speaking ? ' speaking' : ''), style: { width: size + 'px', height: size + 'px' } });
  const url = serverAvatar(sid, userId) || p.avatar_url;
  if (url) el.append(h('img', { src: url, alt: '', draggable: 'false' }));
  else {
    el.style.background = colorFor(userId);
    el.append(h('span', { style: { fontSize: Math.round(size * 0.4) + 'px' } }, initials(p.display_name || p.username)));
  }
  if (status) el.append(h('i', { class: 'status-dot ' + statusOf(userId) }));
  return applyDecoration(el, p.avatar_decoration, size, p.custom_frame);
}

function serverIconEl(s, size = 48) {
  const el = h('div', { class: 'server-icon', style: { width: size + 'px', height: size + 'px' } });
  if (s.icon_url) el.append(h('img', { src: s.icon_url, alt: '' }));
  else el.append(h('span', null, initials(s.name)));
  return el;
}

function tip(el, text) { el.dataset.tip = text; return el; }

/* ------------------------------ Squelette ----------------------------- */
function renderShell() {
  $('#app').replaceChildren(h('div', { class: 'shell' },
    h('nav', { id: 'rail' }),
    h('aside', { id: 'sidebar' },
      h('div', { id: 'side-head' }),
      h('div', { id: 'side-body' }),
      h('div', { id: 'voice-panel' }),
      h('div', { id: 'user-panel' })),
    h('main', { id: 'main' }),
    h('aside', { id: 'members' })));
  setupDragDrop();
  setupTooltips();
}

function setupTooltips() {
  const tipEl = h('div', { class: 'tooltip' });
  document.body.append(tipEl);
  document.addEventListener('mouseover', e => {
    const t = e.target.closest('[data-tip]');
    if (!t) { tipEl.classList.remove('show'); return; }
    tipEl.textContent = t.dataset.tip;
    const r = t.getBoundingClientRect();
    const right = t.closest('#rail');
    tipEl.classList.toggle('right', !!right);
    tipEl.classList.add('show');
    const tr = tipEl.getBoundingClientRect();
    if (right) { tipEl.style.left = r.right + 12 + 'px'; tipEl.style.top = r.top + r.height / 2 - tr.height / 2 + 'px'; }
    else {
      tipEl.style.left = Math.max(6, Math.min(innerWidth - tr.width - 6, r.left + r.width / 2 - tr.width / 2)) + 'px';
      tipEl.style.top = r.top - tr.height - 8 + 'px';
    }
  });
  document.addEventListener('mousedown', () => tipEl.classList.remove('show'));
}

/* ------------------------------ Barre des serveurs -------------------- */
function renderRail() {
  const rail = $('#rail');
  if (!rail || !S.me) return;
  const dmUnread = S.threads.reduce((n, t) => n + (S.mentions.get('t:' + t.id) || 0), 0);
  const pending = S.friends.filter(f => f.status === 'pending' && f.addressee === S.me.id).length;
  const homeBadge = dmUnread + pending;
  const isHome = S.view.kind === 'home' || S.view.kind === 'dm';

  const items = [
    tip(h('div', { class: 'rail-item' + (isHome ? ' active' : ''), onclick: () => go({ kind: 'home', tab: 'online' }) },
      h('div', { class: 'pill' }),
      h('div', { class: 'server-icon home' }, brandMark(48)),
      homeBadge ? h('div', { class: 'badge' }, homeBadge > 99 ? '99+' : homeBadge) : null), 'Messages privés'),
    h('div', { class: 'rail-sep' }),
  ];
  // Serveurs et dossiers (folders.js)
  for (const e of railEntries()) {
    if (e.folder) items.push(...folderRailItems(e.folder, e.servers));
    else items.push(serverRailItem(e.server, null));
  }
  items.push(tip(h('div', { class: 'rail-item', onclick: () => openAddServer() },
    h('div', { class: 'server-icon add' }, icon('plus', 24))), 'Ajouter un serveur'));
  rail.replaceChildren(...items);
}

/* ------------------------------ Barre latérale ------------------------ */
function renderSidebar() {
  const head = $('#side-head');
  const body = $('#side-body');
  if (!head || !S.me) return;
  if (S.view.kind === 'server') {
    const s = serverById(S.view.serverId);
    if (!s) return;
    const manage = can(s.id, P.MANAGE_CHANNELS);
    head.className = 'server-head' + (s.banner_url ? ' with-banner' : s.banner_color ? ' with-color' : '');
    head.style.backgroundImage = s.banner_url ? `linear-gradient(rgba(0,0,0,.15), rgba(0,0,0,.55)), url("${s.banner_url}")`
      : s.banner_color ? `linear-gradient(135deg, ${s.banner_color}, rgba(0,0,0,.35))` : '';
    head.replaceChildren(h('span', { class: 'ellipsis' }, s.name), icon('chevron', 18));
    head.onclick = () => openServerMenu(s, head);

    const layout = serverLayout(s.id);
    const loose = h('div', { class: 'chan-section loose' }, eventsRowEl(s.id), layout.loose.map(c => channelRow(c, manage)));
    if (manage) makeDropTarget(loose, { type: 'loose-end', id: '__loose' });
    const sections = layout.cats.map(({ cat, chans }) => {
      const collapsed = S.collapsed.has(cat.id);
      const title = h('div', { class: 'chan-title cat-title' + (collapsed ? ' collapsed' : ''), onclick: () => {
        if (S.collapsed.has(cat.id)) S.collapsed.delete(cat.id); else S.collapsed.add(cat.id);
        LS.set('collapsed', [...S.collapsed]);
        renderSidebar();
      } },
      h('span', { class: 'cat-chev' }, icon('chevron', 12)), h('span', { class: 'ellipsis grow' }, cat.name),
      manage ? tip(h('button', { class: 'icon-btn small cat-gear', onclick: e => { e.stopPropagation(); openEditCategory(cat); } }, icon('settings', 13)), 'Modifier la catégorie') : null,
      manage ? tip(h('button', { class: 'icon-btn small', onclick: e => { e.stopPropagation(); openChannelEditor(s.id, null, 'text', cat.id); } }, icon('plus', 16)), 'Créer un salon') : null);
      if (manage) { makeDraggable(title, { type: 'category', id: cat.id }); makeDropTarget(title, { type: 'category', id: cat.id }); }
      const activeHidden = collapsed ? chans.filter(c => c.id === S.view.channelId || (c.kind === 'voice' && voiceUsers('ch-' + c.id).length)) : chans;
      return h('div', { class: 'chan-section' }, title, activeHidden.map(c => channelRow(c, manage)));
    });
    const empty = !layout.loose.length && !layout.cats.length;
    body.replaceChildren(
      loose, sections,
      empty ? h('div', { class: 'empty-side' }, 'Aucun salon visible pour toi ici.') : null,
      manage ? h('div', { class: 'side-actions' },
        h('button', { class: 'link-btn', onclick: () => openChannelEditor(s.id, null, 'text') }, icon('plus', 14), 'Salon'),
        h('button', { class: 'link-btn', onclick: () => openCreateCategory(s.id) }, icon('plus', 14), 'Catégorie')) : null);
  } else {
    head.className = 'home-head';
    head.onclick = null;
    head.replaceChildren(h('span', null, 'Messages privés'));
    const friendsBtn = h('div', { class: 'side-item' + (S.view.kind === 'home' ? ' active' : ''), onclick: () => go({ kind: 'home', tab: 'online' }) },
      icon('friends', 22), h('span', null, 'Amis'));
    const pending = S.friends.filter(f => f.status === 'pending' && f.addressee === S.me.id).length;
    if (pending) friendsBtn.append(h('span', { class: 'badge inline' }, pending));
    const list = S.threads.map(t => {
      const key = 't:' + t.id;
      const active = S.view.kind === 'dm' && S.view.threadId === t.id;
      const inCall = voiceUsers('dm-' + t.id).length > 0;
      const p = profile(t.other);
      return applyNameplate(h('div', { class: 'side-item dm' + (active ? ' active' : '') + (S.unread.has(key) ? ' unread' : ''), onclick: () => go({ kind: 'dm', threadId: t.id }) },
        avatarEl(t.other, 32, { status: true }),
        h('div', { class: 'dm-text' },
          h('span', { class: 'ellipsis' }, nameOf(t.other)),
          launcherActivityEl(t.other) || (p.status_text ? h('small', { class: 'ellipsis' }, p.status_text) : null)),
        inCall ? h('span', { class: 'in-call' }, icon('phone', 14)) : null,
        S.mentions.has(key) ? h('span', { class: 'badge inline' }, S.mentions.get(key)) : null), t.other);
    });
    body.replaceChildren(friendsBtn,
      h('div', { class: 'chan-title dm-title' }, h('span', null, 'Messages privés')),
      list.length ? list : h('div', { class: 'empty-side' }, 'Tes conversations privées apparaîtront ici.'));
  }
  renderUserPanel();
  renderVoicePanel();
}

function channelRow(c, manage) {
  const active = S.view.kind === 'server' && S.view.channelId === c.id && !(S.view.postId && c.kind !== 'forum');
  const key = 'c:' + c.id;
  const priv = c.allowed_roles && c.allowed_roles.length;
  const muted = channelMuted(c);
  const row = h('div', {
    class: 'chan' + (active ? ' active' : '') + (S.unread.has(key) && !active && !muted ? ' unread' : '') + (muted ? ' muted' : ''),
    onclick: () => openChannel(c),
  },
  h('span', { class: 'chan-ico' }, icon(kindIcon(c.kind), 18), priv ? h('span', { class: 'chan-lock' }, icon('lock', 10)) : null),
  h('span', { class: 'ellipsis' }, c.name),
  S.mentions.has(key) ? h('span', { class: 'badge inline' }, S.mentions.get(key) > 99 ? '99+' : S.mentions.get(key)) : null,
  manage ? tip(h('button', { class: 'icon-btn small chan-gear', onclick: e => { e.stopPropagation(); openChannelEditor(c.server_id, c); } }, icon('settings', 14)), 'Modifier le salon') : null);
  if (priv) row.dataset.tip = 'Salon privé';
  const wrap = h('div', { class: 'chan-wrap', dataset: { channel: c.id } }, row);
  if (manage) { makeDraggable(row, { type: 'channel', id: c.id }); makeDropTarget(row, { type: 'channel', id: c.id }); }
  if (c.kind === 'voice') wrap.append(voiceUserList(c));
  else if (c.kind === 'text' || c.kind === 'announcement') { const t = activeThreadsEl(c); if (t) wrap.append(t); }
  return wrap;
}

function voiceUserList(c) {
  const room = 'ch-' + c.id;
  const users = voiceUsers(room);
  const live = S.voice && S.voice.roomId === room && !S.voice.connecting ? S.voice.room : null;
  return h('div', { class: 'voice-users' }, users.map(u => {
    const speaking = live ? live.speaking.has(u.id) : false;
    return h('div', { class: 'voice-user', 'data-user': u.id, 'data-sid': c.server_id, onclick: e => { e.stopPropagation(); openProfileCard(u.id, e.currentTarget); } },
      avatarEl(u.id, 22, { speaking, sid: c.server_id }),
      h('span', { class: 'ellipsis' }, displayName(u.id, c.server_id)),
      h('span', { class: 'vu-icons' },
        u.screen ? tip(h('span', { class: 'live-tag clickable', onclick: e => {
          e.stopPropagation();
          if (live && u.id !== S.me.id) { go({ kind: 'server', serverId: c.server_id, channelId: c.id }); watchStream(u.id, true); }
          else openChannel(c);
        } }, 'LIVE'), live && u.id !== S.me.id ? 'Regarder le stream' : 'Rejoindre pour regarder') : null,
        u.video ? icon('video', 14) : null,
        u.id !== S.me.id && isLocalMuted(u.id) ? tip(h('span', { class: 'local-mute' }, icon('volume', 14)), 'Muet pour toi') : null,
        u.deafened ? icon('headphonesOff', 14) : u.muted ? icon('micOff', 14) : null));
  }));
}

function renderSidebarVoiceOnly() {
  if (S.view.kind !== 'server') return;
  for (const wrap of document.querySelectorAll('.chan-wrap[data-channel]')) {
    const c = channelById(wrap.dataset.channel);
    if (!c || c.kind !== 'voice') continue;
    wrap.querySelector('.voice-users')?.replaceWith(voiceUserList(c));
  }
}

function renderUserPanel() {
  const el = $('#user-panel');
  if (!el || !S.me) return;
  const muted = S.voice && !S.voice.connecting ? S.voice.room.muted : S.selfMuted;
  const deaf = S.voice && !S.voice.connecting ? S.voice.room.deafened : S.selfDeafened;
  const myNp = nameplateBgOf(profile(S.me.id));
  el.classList.toggle('has-np', !!myNp && settings.showNameplates !== false);
  const me = h('div', { class: 'me', onclick: e => openStatusMenu(e.currentTarget) },
    avatarEl(S.me.id, 34, { status: true }),
    h('div', { class: 'me-text' },
      styledName(S.me.id, S.me.display_name || S.me.username, null, { class: 'ellipsis' }),
      h('small', { class: 'ellipsis' }, STATUS_LABEL[settings.status] || S.me.username)));
  el.replaceChildren(me,
    tip(h('button', { class: 'icon-btn' + (muted ? ' danger' : ''), onclick: toggleMute }, icon(muted ? 'micOff' : 'mic', 20)), muted ? 'Réactiver le micro' : 'Couper le micro'),
    tip(h('button', { class: 'icon-btn' + (deaf ? ' danger' : ''), onclick: toggleDeafen }, icon(deaf ? 'headphonesOff' : 'headphones', 20)), deaf ? 'Réactiver le son' : 'Mettre en sourdine'),
    tip(h('button', { class: 'icon-btn', onclick: () => openSettings() }, icon('settings', 20)), 'Paramètres'));
  if (myNp && settings.showNameplates !== false) el.prepend(h('i', { class: 'np-layer', style: { backgroundImage: myNp } }));
}

function voicePlaceName() {
  if (!S.voice) return '';
  if (S.voice.threadId) {
    const t = threadById(S.voice.threadId);
    return t ? 'Appel avec ' + nameOf(t.other) : 'Appel privé';
  }
  const c = channelById(S.voice.channelId);
  const s = serverById(S.voice.serverId);
  return c && s ? `${c.name} / ${s.name}` : 'Salon vocal';
}

function renderVoicePanel() {
  const el = $('#voice-panel');
  if (!el) return;
  if (!S.voice) { el.replaceChildren(); el.classList.remove('on'); return; }
  el.classList.add('on');
  const r = S.voice.room;
  const goBack = () => {
    if (S.voice.threadId) go({ kind: 'dm', threadId: S.voice.threadId });
    else go({ kind: 'server', serverId: S.voice.serverId, channelId: S.voice.channelId });
  };
  el.replaceChildren(
    h('div', { class: 'vp-top' },
      h('div', { class: 'vp-text', onclick: goBack },
        h('span', { class: 'vp-state' + (S.voice.connecting ? ' connecting' : '') }, icon('signal', 16), S.voice.connecting ? 'Connexion…' : 'Vocal connecté'),
        h('small', { class: 'ellipsis' }, gameModeBadge(), voicePlaceName())),
      tip(h('button', { class: 'icon-btn', onclick: () => leaveVoice() }, icon('hangup', 20)), 'Se déconnecter')),
    h('div', { class: 'vp-actions' },
      tip(h('button', { class: 'vp-btn' + (r.cam ? ' on' : ''), onclick: toggleCamera, disabled: S.voice.connecting || S.camBusy }, icon(r.cam ? 'video' : 'videoOff', 18)), S.camBusy ? 'Un instant…' : r.cam ? 'Couper la caméra' : 'Activer la caméra'),
      tip(h('button', { class: 'vp-btn' + (r.screen ? ' on' : ''), onclick: toggleScreen, disabled: S.voice.connecting }, icon('screen', 18)), r.screen ? "Arrêter le partage d'écran" : 'Partager ton écran'),
      tip(h('button', { class: 'vp-btn', onclick: e => openSoundboard(e.currentTarget), disabled: S.voice.connecting }, icon('sparkles', 18)), 'Soundboard')),
    pttEnabled() ? h('div', { class: 'ptt-hint' + (PTT.down ? ' on' : '') }, icon(PTT.down ? 'mic' : 'micOff', 12), PTT.down ? ' Tu parles' : ` Maintiens ${keyLabel(settings.pttKey)} pour parler`) : null);
}

/* ------------------------------ Zone principale ----------------------- */
function renderMain() {
  const main = $('#main');
  if (!main || !S.me) return;
  const v = S.view;
  main.classList.remove('voice-view');
  if (v.kind === 'home') return renderFriends(main);
  if (v.kind === 'dm') return renderDm(main);
  if (v.kind === 'server') {
    const c = channelById(v.channelId);
    if (!c) {
      main.replaceChildren(h('div', { class: 'empty-main' }, h('h2', null, 'Aucun salon'), h('p', { class: 'muted' }, 'Ce serveur n\'a pas encore de salon textuel.')));
      return;
    }
    if (c.kind === 'voice') return renderVoiceChannel(main, c);
    if (c.kind === 'forum') return renderForum(main, c);
    if (S.view.postId) return renderPost(main, c);
    const announce = c.kind === 'announcement';
    main.replaceChildren(
      h('header', { class: 'main-head' },
        icon(kindIcon(c.kind), 22), h('h3', null, c.name),
        c.topic ? h('div', { class: 'head-topic ellipsis', title: c.topic }, c.topic) : null,
        h('div', { class: 'spacer' }),
        announce ? h('button', { class: 'btn small ghost', onclick: () => openFollowChannel(c) }, icon('megaphone', 14), 'Suivre') : null,
        S.v15 ? tip(h('button', { class: 'icon-btn', onclick: () => openThreadList(c) }, icon('forum', 20)), 'Fils') : null,
        tip(h('button', { class: 'icon-btn' + (channelMuted(c) ? ' on' : ''), onclick: e => { const r = e.currentTarget.getBoundingClientRect(); openChannelMenu(c, r.left, r.bottom + 6); } }, icon(channelMuted(c) ? 'bellOff' : 'bell', 20)), 'Notifications du salon'),
        ...headerTools(),
        tip(h('button', { class: 'icon-btn' + (S.showMembers ? ' on' : ''), onclick: () => { S.showMembers = !S.showMembers; LS.set('showMembers', S.showMembers); S.search = null; renderMain(); renderMembers(); } }, icon('friends', 20)), 'Liste des membres')),
      buildChat('c:' + c.id, `Envoyer un message dans ${announce ? '' : '#'}${c.name}`));
  }
}

function renderDm(main) {
  const t = threadById(S.view.threadId);
  if (!t) { main.replaceChildren(h('div', { class: 'empty-main' }, 'Conversation introuvable.')); return; }
  const inThisCall = S.voice && S.voice.roomId === 'dm-' + t.id;
  main.replaceChildren(
    h('header', { class: 'main-head' },
      avatarEl(t.other, 26, { status: true }),
      h('h3', null, nameOf(t.other)),
      h('small', { class: 'muted head-sub' }, '@' + profile(t.other).username),
      h('div', { class: 'spacer' }),
      inThisCall ? null : tip(h('button', { class: 'icon-btn', onclick: () => startDmCall(t.id, false) }, icon('phone', 20)), 'Lancer un appel vocal'),
      inThisCall ? null : tip(h('button', { class: 'icon-btn', onclick: () => startDmCall(t.id, true) }, icon('video', 20)), 'Lancer un appel vidéo'),
      ...headerTools()),
    h('div', { id: 'dm-banner' }),
    h('div', { id: 'dm-stage' }),
    buildChat('t:' + t.id, `Envoyer un message à @${nameOf(t.other)}`));
  renderDmCallBanner();
  renderDmStage();
}

/* Boutons « messages épinglés » et recherche, en haut à droite */
function headerTools() {
  const input = h('input', { class: 'search-input', placeholder: 'Rechercher', value: S.search && S.search.key === currentKey() ? S.search.query : '' });
  const go_ = debounce(() => runSearch(input.value), 350);
  input.addEventListener('input', go_);
  input.addEventListener('keydown', e => { if (e.key === 'Escape') { input.value = ''; S.search = null; renderMembers(); } });
  return [
    tip(h('button', { class: 'icon-btn', onclick: e => openPinned(e.currentTarget) }, icon('pin', 20)), 'Messages épinglés'),
    h('div', { class: 'search-box' }, input, icon('search', 14)),
  ];
}

function renderDmCallBanner() {
  const el = $('#dm-banner');
  if (!el || S.view.kind !== 'dm') return;
  const room = 'dm-' + S.view.threadId;
  const users = voiceUsers(room).filter(u => u.id !== S.me.id);
  if (!users.length || (S.voice && S.voice.roomId === room)) { el.replaceChildren(); el.className = ''; return; }
  el.className = 'call-banner';
  el.replaceChildren(
    h('div', { class: 'avatars' }, users.map(u => avatarEl(u.id, 28))),
    h('span', null, `${users.map(u => nameOf(u.id)).join(', ')} ${users.length > 1 ? 'sont' : 'est'} en appel`),
    h('div', { class: 'spacer' }),
    h('button', { class: 'btn green', onclick: () => startDmCall(S.view.threadId, false) }, icon('phone', 16), 'Rejoindre'));
}

function renderDmStage() {
  const el = $('#dm-stage');
  if (!el || S.view.kind !== 'dm') return;
  const room = 'dm-' + S.view.threadId;
  if (!S.voice || S.voice.roomId !== room) { el.replaceChildren(); el.className = ''; return; }
  el.className = 'dm-stage';
  if (!el.querySelector('.stage')) el.replaceChildren(buildStage());
  renderStage();
}

function renderVoiceChannel(main, c) {
  main.classList.add('voice-view');
  const room = 'ch-' + c.id;
  const connected = S.voice && S.voice.roomId === room;
  const head = h('header', { class: 'main-head' }, icon('volume', 22), h('h3', null, c.name));
  if (!connected) {
    const users = voiceUsers(room);
    main.replaceChildren(head, h('div', { class: 'voice-splash' },
      h('h2', null, c.name),
      h('p', { class: 'muted' }, users.length ? `${users.map(u => displayName(u.id, c.server_id)).join(', ')} ${users.length > 1 ? 'sont' : 'est'} dans le salon.` : "Personne n'est dans le salon pour l'instant."),
      h('button', { class: 'btn green big', onclick: () => openChannel(c) }, 'Rejoindre le salon vocal')));
    return;
  }
  main.replaceChildren(head, buildStage());
  renderStage();
}

/* ------------------------------ Scène vocale / vidéo ------------------ */
const tiles = new Map();

function buildStage() {
  return h('div', { class: 'stage' },
    h('div', { class: 'stage-grid' }),
    h('div', { class: 'stage-controls' }));
}

function stageVisible() {
  return document.querySelector('.stage');
}
function renderStageIfVisible() { if (stageVisible()) renderStage(); }

function clearTiles() {
  for (const t of tiles.values()) { t.video.srcObject = null; t.el.remove(); }
  tiles.clear();
}

function createTile(key) {
  const video = h('video', { autoplay: true, playsinline: true });
  video.muted = true;
  const el = h('div', { class: 'tile', dataset: { key } },
    video,
    h('div', { class: 'tile-avatar' }),
    h('div', { class: 'tile-name' }),
    h('button', { class: 'tile-full icon-btn', onclick: e => { e.stopPropagation(); (el.requestFullscreen ? el.requestFullscreen() : null); } }, icon('maximize', 16)),
    h('div', { class: 'tile-watch' },
      h('span', { class: 'live-tag big' }, 'EN DIRECT'),
      h('strong', { class: 'tile-watch-name' }),
      h('button', { class: 'btn', onclick: e => { e.stopPropagation(); watchStream(key.split(':')[0], true); } }, icon('screen', 16), 'Regarder le stream')),
    h('button', { class: 'tile-stop btn small ghost', onclick: e => { e.stopPropagation(); watchStream(key.split(':')[0], false); } }, icon('x', 14), 'Arrêter de regarder'));
  el.addEventListener('click', () => {
    S.stageFocus = S.stageFocus === key ? null : key;
    renderStage();
  });
  el.dataset.user = key.split(':')[0]; // clic droit : menu du membre (fonts.js)
  const t = { el, video, key, avatarFor: null };
  tiles.set(key, t);
  return t;
}

function renderStage() {
  const stage = stageVisible();
  if (!stage || !S.voice) return;
  const grid = stage.querySelector('.stage-grid');
  if (S.voice.connecting) {
    grid.replaceChildren(h('div', { class: 'stage-wait' }, 'Connexion au vocal…'));
    renderStageControls();
    return;
  }
  grid.querySelector('.stage-wait')?.remove();
  const parts = S.voice.room.participants();
  const want = [];
  for (const p of parts) {
    want.push({ key: p.id + ':cam', p, stream: p.camera, screen: false });
    // Streams des autres : fermés par défaut, on choisit de les regarder
    if (p.me ? p.screen : (p.live || p.screen)) {
      const offer = !p.me && !p.watched;
      want.push({ key: p.id + ':screen', p, stream: offer ? null : p.screen, screen: true, offer });
    }
  }
  if (S.stageFocus && !want.some(w => w.key === S.stageFocus)) S.stageFocus = null;
  const focused = S.stageFocus;
  grid.classList.toggle('focus', !!focused);
  grid.dataset.count = String(Math.min(want.length, 9));

  for (const [k, t] of tiles) if (!want.some(w => w.key === k)) { t.video.srcObject = null; t.el.remove(); tiles.delete(k); }

  const strip = focused ? (grid.querySelector('.strip') || h('div', { class: 'strip' })) : null;
  if (!focused) grid.querySelector('.strip')?.remove();

  for (const w of want) {
    const t = tiles.get(w.key) || createTile(w.key);
    const { p } = w;
    if (t.video.srcObject !== (w.stream || null)) {
      t.video.srcObject = w.stream || null;
      if (w.stream) t.video.play().catch(() => {});
    }
    t.el.classList.toggle('has-video', !!w.stream);
    t.el.classList.toggle('screen', w.screen);
    t.el.classList.toggle('offer', !!w.offer);
    t.el.classList.toggle('watching', w.screen && !p.me && !w.offer);
    if (w.offer) t.el.querySelector('.tile-watch-name').textContent = `${displayName(p.id, S.voice.serverId)} partage son écran`;
    t.el.classList.toggle('mirror', p.me && !w.screen);
    t.el.classList.toggle('speaking', !w.screen && p.speaking);
    t.el.classList.toggle('focused', w.key === focused);
    t.el.classList.toggle('connecting', !p.me && p.state !== 'connected');
    if (t.avatarFor !== p.id + (profile(p.id).avatar_url || '')) {
      t.avatarFor = p.id + (profile(p.id).avatar_url || '');
      t.el.querySelector('.tile-avatar').replaceChildren(avatarEl(p.id, 80, { sid: S.voice.serverId }));
    }
    t.el.querySelector('.tile-name').replaceChildren(
      w.screen ? icon('screen', 14) : null,
      h('span', null, w.screen ? `Écran de ${displayName(p.id, S.voice.serverId)}` : displayName(p.id, S.voice.serverId) + (p.me ? ' (toi)' : '')),
      !w.screen && p.deafened ? icon('headphonesOff', 14) : !w.screen && p.muted ? icon('micOff', 14) : null,
      !p.me && p.state !== 'connected' && p.state !== 'new' ? h('small', null, p.state === 'failed' ? 'échec' : 'connexion…') : null);
    if (focused && w.key !== focused) strip.append(t.el);
    else grid.append(t.el);
  }
  if (focused) {
    grid.append(strip);
    const f = tiles.get(focused);
    if (f) grid.prepend(f.el);
  }
  for (const t of tiles.values()) if (t.video.srcObject && t.video.paused) t.video.play().catch(() => {});
  layoutGrid(grid);
  if (!grid._ro) {
    grid._ro = new ResizeObserver(() => layoutGrid(grid));
    grid._ro.observe(grid);
  }
  renderStageControls();
  // Mini-jeux : la zone de jeu suit la scène (recréée si on revient dans le salon)
  if (typeof gAskSync === 'function') {
    gAskSync();
    if (GS.cur && !GS.panelHidden && !stage.querySelector('.game-area')) renderGameArea();
  }
}

/* Regarder / arrêter de regarder un stream */
function watchStream(uid, on) {
  if (!S.voice || S.voice.connecting) return;
  S.voice.room.setWatching(uid, on);
  const key = uid + ':screen';
  if (on) S.stageFocus = key;
  else if (S.stageFocus === key) S.stageFocus = null;
  renderStage();
}

/* Choisit le nombre de colonnes qui donne les plus grandes vignettes 16:9 */
function layoutGrid(grid) {
  if (grid.classList.contains('focus')) { grid.style.gridTemplateColumns = ''; return; }
  const n = grid.querySelectorAll(':scope > .tile').length;
  if (!n) return;
  const gap = 10;
  const W = grid.clientWidth - 28;
  const H = grid.clientHeight - 28;
  let best = { w: 0, c: 1 };
  for (let c = 1; c <= n; c++) {
    const rows = Math.ceil(n / c);
    const w = Math.min((W - gap * (c - 1)) / c, ((H - gap * (rows - 1)) / rows) * 16 / 9);
    if (w > best.w) best = { w, c };
  }
  grid.style.gridTemplateColumns = `repeat(${best.c}, ${Math.max(120, Math.floor(best.w))}px)`;
}

function renderStageControls() {
  const bar = document.querySelector('.stage-controls');
  if (!bar || !S.voice) return;
  const r = S.voice.room;
  const muted = !S.voice.connecting ? r.muted : S.selfMuted;
  const deaf = !S.voice.connecting ? r.deafened : S.selfDeafened;
  bar.replaceChildren(
    tip(h('button', { class: 'round-btn' + (muted ? ' off' : ''), onclick: toggleMute }, icon(muted ? 'micOff' : 'mic', 22)), muted ? 'Réactiver le micro' : 'Couper le micro'),
    tip(h('button', { class: 'round-btn' + (deaf ? ' off' : ''), onclick: toggleDeafen }, icon(deaf ? 'headphonesOff' : 'headphones', 22)), deaf ? 'Réactiver le son' : 'Sourdine'),
    tip(h('button', { class: 'round-btn' + (r.cam ? ' active' : ''), onclick: toggleCamera, disabled: S.voice.connecting || S.camBusy }, icon(r.cam ? 'video' : 'videoOff', 22)), S.camBusy ? 'Un instant…' : r.cam ? 'Couper la caméra' : 'Activer la caméra'),
    tip(h('button', { class: 'round-btn' + (r.screen ? ' active' : ''), onclick: toggleScreen, disabled: S.voice.connecting }, icon('screen', 22)), r.screen ? 'Arrêter le partage' : "Partager l'écran"),
    typeof gameStageButton === 'function' ? gameStageButton() : null,
    tip(h('button', { class: 'round-btn hangup', onclick: () => leaveVoice() }, icon('hangup', 22)), 'Quitter'));
  // « Regarder avec » / « Écouter avec » des gens du salon (games.js)
  const stage = bar.closest('.stage');
  stage?.querySelector('.stage-together')?.remove();
  const together = typeof stageActivityBar === 'function' ? stageActivityBar() : null;
  if (together && stage) stage.insertBefore(together, bar);
}

/* ------------------------------ Chat ---------------------------------- */
function buildChat(key, placeholder) {
  const scroller = h('div', { class: 'messages' }, h('div', { class: 'msgs-inner' }));
  scroller.addEventListener('scroll', async () => {
    if (scroller.scrollTop < 200) {
      const prevH = scroller.scrollHeight;
      const prevTop = scroller.scrollTop;
      if (await loadOlder(key)) {
        renderMessageList(key);
        scroller.scrollTop = scroller.scrollHeight - prevH + prevTop;
      }
    }
  });
  const chat = h('div', { class: 'chat', dataset: { key } },
    scroller,
    h('div', { class: 'typing' }),
    buildComposer(key, placeholder));
  const b = box(key);
  if (b.loaded) requestAnimationFrame(() => refreshMessages(true));
  else scroller.firstChild.replaceChildren(h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
  return chat;
}

function refreshMessages(forceBottom) {
  const key = currentKey();
  const chat = document.querySelector(`.chat[data-key="${key}"]`);
  if (!chat) return;
  const scroller = chat.querySelector('.messages');
  const atBottom = forceBottom || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 80;
  const prevTop = scroller.scrollTop;
  renderMessageList(key);
  if (atBottom) scroller.scrollTop = scroller.scrollHeight;
  else scroller.scrollTop = prevTop;
  if (atBottom) {
    for (const img of scroller.querySelectorAll('img.att-img:not([data-l])')) {
      img.dataset.l = '1';
      img.addEventListener('load', () => { scroller.scrollTop = scroller.scrollHeight; }, { once: true });
    }
  }
}

function mentionNames() {
  const names = new Set([S.me.username.toLowerCase()]);
  for (const p of S.profiles.values()) names.add(p.username.toLowerCase());
  return names;
}

function renderMessageList(key) {
  const chat = document.querySelector(`.chat[data-key="${key}"]`);
  if (!chat) return;
  const inner = chat.querySelector('.msgs-inner');
  const b = box(key);
  const nodes = [];
  if (!b.hasMore || (b.loaded && !b.list.length)) nodes.push(welcomeBlock(key));
  else if (b.hasMore) nodes.push(h('div', { class: 'loading small' }, h('div', { class: 'spinner' })));
  const names = mentionNames();
  const firstNew = newDivider(key, b.list);
  let prev = null;
  for (const m of b.list) {
    if (!prev || !sameDay(prev.created_at, m.created_at)) nodes.push(h('div', { class: 'day-sep' }, h('span', null, fmtDay(m.created_at))));
    if (m.id === firstNew) nodes.push(h('div', { class: 'new-sep' }, h('span', null, 'Nouveaux messages')));
    const compact = prev && prev.author_id === m.author_id && !m.reply_to && sameDay(prev.created_at, m.created_at) &&
      m.id !== firstNew && !m.bot && !prev.bot && !m.poll &&
      new Date(m.created_at) - new Date(prev.created_at) < 7 * 60000;
    nodes.push(messageEl(m, compact, names));
    prev = m;
  }
  inner.replaceChildren(...nodes);
  chat.querySelector('.new-banner')?.remove();
  const banner = newBanner(key);
  if (banner) chat.prepend(banner);
}

function welcomeBlock(key) {
  const [kind, id] = key.split(':');
  if (kind === 't') {
    const t = threadById(id);
    const other = t ? t.other : null;
    return h('div', { class: 'welcome' },
      other ? avatarEl(other, 80) : null,
      h('h1', null, other ? nameOf(other) : ''),
      h('p', { class: 'muted' }, other ? `C'est le début de ta conversation privée avec @${profile(other).username}.` : ''));
  }
  if (kind === 'p') {
    const p = postById(id);
    const pc = p && channelById(p.channel_id);
    if (p && p.kind === 'thread') return threadWelcome(p);
    return h('div', { class: 'welcome' },
      h('div', { class: 'welcome-icon' }, icon('forum', 40)),
      h('h1', null, p ? p.title : ''),
      h('p', { class: 'muted' }, p ? `Publication de ${displayName(p.author_id)} dans ${pc ? pc.name : 'le forum'}, ${fmtDate(p.created_at).toLowerCase()}.` : ''),
      p && (p.tags || []).length && pc ? h('div', { class: 'post-tags' }, p.tags.map(t => tagChip(pc, t))) : null);
  }
  const c = channelById(id);
  const announce = c && c.kind === 'announcement';
  return h('div', { class: 'welcome' },
    h('div', { class: 'welcome-icon' }, icon(announce ? 'megaphone' : 'hash', 40)),
    h('h1', null, `Bienvenue dans ${announce ? '' : '#'}${c ? c.name : ''} !`),
    h('p', { class: 'muted' }, announce
      ? 'Salon d’annonces : les annonceurs y écrivent, et chaque annonce peut être publiée vers les serveurs qui suivent ce salon (bouton « Suivre » en haut).'
      : `C'est le début du salon #${c ? c.name : ''}.`));
}

function messageEl(m, compact, names) {
  const mine = m.author_id === S.me.id;
  const mentioned = !mine && mentionsMe(m);
  const el = h('div', { class: 'msg' + (compact ? ' compact' : '') + (m.pending ? ' pending' : '') + (m.failed ? ' failed' : '') + (mentioned ? ' mentioned' : ''), dataset: { id: m.id } });

  const sid = m.channel_id ? channelById(m.channel_id)?.server_id : null;
  if (m.reply_to) {
    const r = findMessage(m.reply_to);
    el.append(h('div', { class: 'reply-ref', onclick: () => jumpTo(m.reply_to) },
      r ? avatarEl(r.author_id, 16, { sid }) : null,
      r ? h('strong', { style: { color: roleColor(sid, r.author_id) || '' } }, displayName(r.author_id, sid)) : null,
      h('span', { class: 'ellipsis' }, r ? (channelPlain(emojiPlain(r.content)) || (r.sticker ? 'Sticker' : '📎 Pièce jointe')) : 'Message supprimé')));
  }
  const row = h('div', { class: 'msg-row' });
  const xp = m.crosspost && typeof m.crosspost === 'object' ? m.crosspost : null;
  if (compact) row.append(h('span', { class: 'msg-hover-time' }, fmtTime(m.created_at)));
  else if (m.bot) row.append(h('div', { class: 'msg-avatar' }, botAuthorEl(m).av));
  else if (xp) {
    const av = h('div', { class: 'server-icon xp-icon', style: { width: '40px', height: '40px' } }, xp.icon ? h('img', { src: xp.icon, alt: '' }) : h('span', null, initials(xp.server)));
    row.append(h('div', { class: 'msg-avatar' }, av));
  } else row.append(h('div', { class: 'msg-avatar', 'data-user': m.author_id, 'data-sid': sid || '', onclick: e => openProfileCard(m.author_id, e.currentTarget) }, avatarEl(m.author_id, 40, { sid })));

  const bodyEl = h('div', { class: 'msg-body' });
  if (!compact && m.bot) {
    bodyEl.append(h('div', { class: 'msg-head' }, ...botAuthorEl(m).name, h('span', { class: 'time' }, fmtDate(m.created_at))));
  } else if (!compact && xp) {
    bodyEl.append(h('div', { class: 'msg-head' },
      h('span', { class: 'author' }, `${xp.server} #${xp.channel}`),
      h('span', { class: 'xp-tag' }, icon('megaphone', 11), 'SUIVI'),
      h('span', { class: 'time' }, fmtDate(m.created_at)),
      h('span', { class: 'muted small' }, 'par ' + nameOf(m.author_id))));
  } else if (!compact) {
    bodyEl.append(h('div', { class: 'msg-head' },
      styledName(m.author_id, displayName(m.author_id, sid), sid ? (roleColor(sid, m.author_id) || '') : colorFor(m.author_id),
        { class: 'author', 'data-user': m.author_id, 'data-sid': sid || '', onclick: e => openProfileCard(m.author_id, e.currentTarget) }),
      h('span', { class: 'time' }, fmtDate(m.created_at)),
      m.pinned ? tip(h('span', { class: 'pin-mark' }, icon('pin', 12)), 'Message épinglé') : null,
      m.published_at ? tip(h('span', { class: 'xp-tag pub' }, icon('megaphone', 11), 'PUBLIÉ'), 'Publié vers les serveurs qui suivent ce salon') : null));
  }
  if (m.content) {
    const content = h('div', { class: 'msg-content' + (isEmojiOnly(m.content) ? ' jumbo' : ''), html: renderMarkdown(m.content, names) });
    if (m.edited_at) content.append(h('span', { class: 'edited' }, ' (modifié)'));
    bodyEl.append(content);
  }
  if (m.poll) { const pe = pollEl(m); if (pe) bodyEl.append(pe); }
  if (m.sticker && m.sticker.url) bodyEl.append(h('div', { class: 'sticker-wrap' }, stickerEl(m.sticker)));
  if (m.attachments && m.attachments.length) bodyEl.append(h('div', { class: 'attachments' }, m.attachments.map(attachmentEl)));
  if (m.embeds) { const we = webhookEmbedsEl(m); if (we) bodyEl.append(we); }
  if (m.content && !m.pending) { const lp = linkPreviewsEl(m); if (lp) bodyEl.append(lp); }
  if (m.failed) bodyEl.append(h('div', { class: 'msg-failed' }, m.blocked || "Échec de l'envoi."));
  const reacts = S.reactions.get(m.id);
  const canReact = !sid || (can(sid, P.REACT) && !timedOutUntil(sid));
  const react = (emo, sup) => toggleReaction(m, emo, sup);
  if (reacts && reacts.size) {
    const entries = [...reacts.entries()].sort((a, b) => (b[0][0] === '*') - (a[0][0] === '*'));
    bodyEl.append(h('div', { class: 'reactions' }, entries.map(([key, users]) => {
      const sup = key[0] === '*';
      const emo = sup ? key.slice(1) : key;
      const names = [...users].map(u => displayName(u, sid));
      const btn = h('button', {
        class: 'reaction' + (sup ? ' super' : '') + (users.has(S.me.id) ? ' mine' : ''),
        onclick: () => canReact ? toggleReaction(m, emo, sup) : toast("Tu n'as pas la permission de réagir ici.", 'error'),
      }, emojiNode(emo), h('span', null, users.size));
      if (sup) btn.addEventListener('mouseenter', () => superBurst(m.id, emo));
      return tip(btn, `${names.slice(0, 6).join(', ')}${names.length > 6 ? '…' : ''} ${names.length > 1 ? 'ont' : 'a'} ${sup ? 'super-réagi' : 'réagi'} avec ${emojiLabel(emo)}`);
    }), canReact ? tip(h('button', { class: 'reaction add', onclick: e => openEmojiPicker(e.currentTarget, react, { superToggle: true }) }, icon('smile', 16)), 'Ajouter une réaction') : null));
  }
  const rrEl = typeof reactionRolesEl === 'function' ? reactionRolesEl(m, sid) : null; // rôles par réaction
  if (rrEl) bodyEl.append(rrEl);
  const chip = threadChipEl(m);
  if (chip) bodyEl.append(chip);
  row.append(bodyEl);
  el.append(row);

  if (!m.pending && !m.failed) {
    const modo = sid ? can(sid, P.MANAGE_MESSAGES) : false;
    const canPin = sid ? modo : true;
    const ch = m.channel_id ? channelById(m.channel_id) : null;
    const canPublish = ch && ch.kind === 'announcement' && !m.published_at && !xp && (mine || can(sid, P.ANNOUNCE));
    const canThread = S.v15 && ch && (ch.kind === 'text' || ch.kind === 'announcement') && !m.post_id && !S.threadByParent.has(m.id) && can(sid, P.SEND) && !timedOutUntil(sid);
    el.append(h('div', { class: 'msg-actions' },
      canReact ? tip(h('button', { onclick: e => openEmojiPicker(e.currentTarget, react, { superToggle: true }) }, icon('smile', 16)), 'Ajouter une réaction') : null,
      canReact ? tip(h('button', { class: 'super-btn', onclick: e => openEmojiPicker(e.currentTarget, emo => toggleReaction(m, emo, true)) }, icon('sparkles', 16)), 'Super réaction') : null,
      canPublish ? tip(h('button', { onclick: () => publishAnnouncement(m) }, icon('megaphone', 16)), 'Publier vers les serveurs qui suivent ce salon') : null,
      tip(h('button', { onclick: () => startReply(m) }, icon('reply', 16)), 'Répondre'),
      canThread ? tip(h('button', { onclick: () => openCreateThread(ch, m) }, icon('forum', 16)), 'Créer un fil') : null,
      canPin ? tip(h('button', { onclick: () => setPinned(m, !m.pinned) }, icon('pin', 16)), m.pinned ? 'Désépingler' : 'Épingler') : null,
      S.v18 && ch && ch.kind !== 'forum' && can(sid, P.MANAGE_ROLES) ? tip(h('button', { onclick: () => openReactionRoles(m, sid) }, icon('shield', 16)), 'Rôles par réaction') : null,
      mine && !xp && !m.bot && !m.poll ? tip(h('button', { onclick: () => startEdit(m, el) }, icon('edit', 16)), 'Modifier') : null,
      mine || modo ? tip(h('button', { class: 'danger', onclick: e => e.shiftKey ? deleteMessage(m) : confirmDelete(m) }, icon('trash', 16)), 'Supprimer (Maj+clic : sans confirmation)') : null));
  }
  bmRender(el, m); // plugins Better Midcord
  return el;
}

function attachmentEl(a) {
  if (isSpoilerAtt(a) && (a.type || '').match(/^(image|video)\//)) return spoilerWrap(attachmentElRaw(a));
  return attachmentElRaw(a);
}
function attachmentElRaw(a) {
  const type = a.type || '';
  if (type.startsWith('image/')) {
    return h('img', { class: 'att-img', src: a.url, alt: a.name, loading: 'lazy', onclick: () => openLightbox(a) });
  }
  if (type.startsWith('video/')) return h('video', { class: 'att-video', src: a.url, controls: true, preload: 'metadata' });
  if (a.voice) return voiceMsgEl(a);
  if (type.startsWith('audio/')) {
    return h('div', { class: 'att-file' }, icon('file', 26), h('div', { class: 'att-meta' }, h('a', { href: a.url, target: '_blank' }, a.name), h('small', null, fmtSize(a.size))),
      h('audio', { src: a.url, controls: true, preload: 'metadata' }));
  }
  return h('div', { class: 'att-file' }, icon('file', 30),
    h('div', { class: 'att-meta' }, h('a', { href: a.url, target: '_blank' }, a.name), h('small', null, fmtSize(a.size || 0))),
    tip(h('a', { class: 'icon-btn', href: a.url, target: '_blank' }, icon('download', 18)), 'Télécharger'));
}

function jumpTo(id) {
  const el = document.querySelector(`.msg[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.add('flash');
  setTimeout(() => el.classList.remove('flash'), 1500);
}

function startReply(m) {
  S.replyTo = m;
  renderComposerExtras();
  document.querySelector('.composer textarea')?.focus();
}

function startEdit(m, el) {
  const content = el.querySelector('.msg-content');
  const body = el.querySelector('.msg-body');
  const ta = h('textarea', { class: 'edit-box', rows: 1 });
  ta.value = roleMentionPlain(channelPlain(emojiPlain(m.content)));
  const sidOf = msgChannel(m)?.server_id || null;
  const hint = h('div', { class: 'edit-hint' }, 'Échap pour ', h('a', { href: '#', onclick: e => { e.preventDefault(); refreshMessages(); } }, 'annuler'), ' • Entrée pour ', h('a', { href: '#', onclick: e => { e.preventDefault(); save(); } }, 'enregistrer'));
  const save = () => {
    const v = prepareOutgoing(ta.value.trim(), sidOf);
    if (!v && !(m.attachments || []).length && !m.sticker) return confirmDelete(m);
    if (v !== m.content) editMessage(m, v);
    else refreshMessages();
  };
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); refreshMessages(); }
  });
  ta.addEventListener('input', () => autosize(ta));
  const wrap = h('div', { class: 'edit-wrap' }, ta, hint);
  if (content) content.replaceWith(wrap); else body.append(wrap);
  el.querySelector('.msg-actions')?.remove();
  autosize(ta);
  ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
}

async function confirmDelete(m) {
  if (await confirmModal('Supprimer le message', 'Veux-tu vraiment supprimer ce message ?', 'Supprimer', true)) deleteMessage(m);
}

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight, 300) + 'px';
}

function renderTyping() {
  const el = document.querySelector('.chat .typing');
  if (!el) return;
  const ids = [...S.typing.keys()];
  if (!ids.length) { el.replaceChildren(); return; }
  const names = ids.map(id => displayName(id));
  const text = names.length === 1 ? `${names[0]} est en train d'écrire…`
    : names.length <= 3 ? `${names.join(', ')} sont en train d'écrire…` : 'Plusieurs personnes écrivent…';
  el.replaceChildren(h('span', { class: 'dots' }, h('i'), h('i'), h('i')), h('strong', null, text));
}

/* ------------------------------ Zone de saisie ------------------------ */
function buildComposer(key, placeholder) {
  const ta = h('textarea', { rows: 1, placeholder, maxlength: 4000 });
  const fileInput = h('input', { type: 'file', multiple: true, hidden: true });
  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });

  const send = async () => {
    const text = ta.value.trim();
    const files = S.pendingFiles.slice();
    if (!text && !files.length) return;
    // Commandes /nom des plugins Better Midcord
    if (text.startsWith('/') && !files.length && BM.commands.size) {
      const ctx = composerCtx(ta, key);
      ta.value = '';
      autosize(ta);
      if (await bmRunCommand(text, ctx)) return;
      ta.value = text;
      autosize(ta);
    }
    if (text.length > 4000) return toast('Message trop long (4000 caractères maximum).', 'error');
    const reply = S.replyTo ? S.replyTo.id : null;
    ta.value = '';
    autosize(ta);
    S.pendingFiles = [];
    S.replyTo = null;
    renderComposerExtras();
    sendMessage(key, prepareOutgoing(text, currentServerId()), files, reply);
  };
  const sendSticker = st => {
    const reply = S.replyTo ? S.replyTo.id : null;
    S.replyTo = null;
    renderComposerExtras();
    sendMessage(key, '', [], reply, { sticker: st });
  };

  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); return; }
    if (e.key === 'Escape') { S.replyTo = null; S.pendingFiles = []; renderComposerExtras(); }
    if (e.key === 'ArrowUp' && !ta.value) {
      const b = box(key);
      const last = [...b.list].reverse().find(m => m.author_id === S.me.id && !m.pending && !m.failed);
      const el = last && document.querySelector(`.msg[data-id="${last.id}"]`);
      if (el) { e.preventDefault(); startEdit(last, el); }
    }
  });
  ta.addEventListener('input', () => { autosize(ta); if (ta.value) sendTyping(); });
  ta.addEventListener('paste', e => {
    const files = [...(e.clipboardData?.files || [])];
    if (files.length) { e.preventDefault(); addFiles(files); }
  });

  const emojiBtn = tip(h('button', { class: 'icon-btn', onclick: e => openEmojiPicker(e.currentTarget, emo => insertAtCursor(ta, emojiPlain(emo))) }, icon('smile', 22)), 'Émojis');
  const stickerBtn = tip(h('button', { class: 'icon-btn', onclick: e => openStickerPicker(e.currentTarget, sendSticker) }, icon('sticker', 22)), 'Stickers');
  const comp = h('div', { class: 'composer', dataset: { key } },
    h('div', { class: 'composer-extras' }),
    h('div', { class: 'composer-box' },
      tip(h('button', { class: 'icon-btn plus-btn', onclick: e => openPlusMenu(e.currentTarget, key, fileInput) }, icon('plus', 20)), 'Fichier, sondage…'),
      ta, h('span', { class: 'bm-slot' }, composerButtons(ta, key)), h('span', { class: 'rec-wrap' }, voiceRecordButton(key)), stickerBtn, emojiBtn, fileInput),
    h('div', { class: 'composer-block' }));
  attachAutocomplete(ta, comp);
  attachFormatting(ta, comp.querySelector('.composer-box'));
  setTimeout(() => refreshComposerState(), 0);
  setTimeout(() => ta.focus(), 0);
  return comp;
}

/* Exclusion temporaire / pas le droit d'écrire / pas le droit de joindre des fichiers */
function refreshComposerState() {
  const comp = document.querySelector('.composer');
  if (!comp) return;
  const key = comp.dataset.key;
  const post = key && key.startsWith('p:') ? postById(key.slice(2)) : null;
  const c = key && key.startsWith('c:') ? channelById(key.slice(2)) : post ? channelById(post.channel_id) : null;
  const sid = c ? c.server_id : null;
  const block = comp.querySelector('.composer-block');
  const boxEl = comp.querySelector('.composer-box');
  let msg = '';
  if (sid) {
    const to = timedOutUntil(sid);
    if (to) msg = `Tu es exclu temporairement de ce serveur jusqu’à ${to.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}${to.toDateString() !== new Date().toDateString() ? ' le ' + to.toLocaleDateString('fr-FR') : ''}.`;
    else if (typeof mustAcceptRules === 'function' && mustAcceptRules(sid)) msg = 'Accepte les règles du serveur pour écrire ici. (clique pour les lire)';
    else if (!can(sid, P.SEND)) msg = "Tu n'as pas la permission d'envoyer des messages dans ce salon.";
    else if (c.kind === 'announcement' && !can(sid, P.ANNOUNCE)) msg = 'Seuls les membres qui ont « Publier des annonces » écrivent ici. Tu peux suivre ce salon depuis un de tes serveurs.';
    else if (post && post.locked && !can(sid, P.MANAGE_MESSAGES)) msg = 'Cette publication est verrouillée : on ne peut plus y répondre.';
    comp.querySelector('.rec-wrap').style.display = can(sid, P.ATTACH) ? '' : 'none';
    clearTimeout(refreshComposerState._t);
    if (to) refreshComposerState._t = setTimeout(refreshComposerState, Math.min(to - new Date() + 500, 2 ** 31 - 1));
  }
  block.textContent = msg;
  block.style.display = msg ? '' : 'none';
  block.classList.toggle('clickable', !!(sid && typeof mustAcceptRules === 'function' && mustAcceptRules(sid)));
  block.onclick = block.classList.contains('clickable') ? () => openOnboarding(sid, true) : null;
  boxEl.style.display = msg ? 'none' : '';
}

function insertAtCursor(ta, text) {
  const s = ta.selectionStart ?? ta.value.length;
  const e = ta.selectionEnd ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
  ta.selectionStart = ta.selectionEnd = s + text.length;
  ta.focus();
  autosize(ta);
}

function addFiles(files) {
  if (!document.querySelector('.composer')) return;
  for (const f of files) {
    if (f.size > 50 * 1024 * 1024) { toast(`« ${f.name} » dépasse 50 Mo.`, 'error'); continue; }
    if (S.pendingFiles.length >= 10) { toast('10 fichiers maximum par message.', 'error'); break; }
    S.pendingFiles.push(f);
  }
  renderComposerExtras();
  document.querySelector('.composer textarea')?.focus();
}

function renderComposerExtras() {
  const el = document.querySelector('.composer-extras');
  if (!el) return;
  const parts = [];
  if (S.pendingFiles.length) {
    parts.push(h('div', { class: 'pending-files' }, S.pendingFiles.map((f, i) => {
      const preview = f.type.startsWith('image/') ? h('img', { src: URL.createObjectURL(f) }) : icon('file', 32);
      const media = /^(image|video)\//.test(f.type);
      return h('div', { class: 'pending-file' + (f.spoiler ? ' spoiler' : '') }, preview,
        media ? tip(h('button', { class: 'spoiler-btn' + (f.spoiler ? ' on' : ''), onclick: () => { f.spoiler = !f.spoiler; renderComposerExtras(); } }, '▒'), f.spoiler ? 'Retirer le spoiler' : 'Marquer comme spoiler') : null,
        h('span', { class: 'ellipsis' }, f.name),
        h('small', null, fmtSize(f.size)),
        h('button', { class: 'remove', onclick: () => { S.pendingFiles.splice(i, 1); renderComposerExtras(); } }, icon('x', 14)));
    })));
  }
  if (S.replyTo) {
    parts.push(h('div', { class: 'reply-bar' },
      h('span', null, 'Réponse à ', h('strong', null, displayName(S.replyTo.author_id))),
      h('button', { class: 'icon-btn small', onclick: () => { S.replyTo = null; renderComposerExtras(); } }, icon('x', 14))));
  }
  el.replaceChildren(...parts);
}

function setupDragDrop() {
  const overlay = h('div', { class: 'drop-overlay' }, h('div', null, icon('clip', 40), h('p', null, 'Dépose tes fichiers pour les envoyer')));
  document.body.append(overlay);
  let depth = 0;
  document.addEventListener('dragenter', e => {
    if (![...(e.dataTransfer?.types || [])].includes('Files') || !document.querySelector('.composer')) return;
    depth++;
    overlay.classList.add('show');
  });
  document.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) overlay.classList.remove('show'); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', e => {
    e.preventDefault();
    depth = 0;
    overlay.classList.remove('show');
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) addFiles(files);
  });
}

/* ------------------------------ Amis ---------------------------------- */
function renderFriends(main) {
  const tab = S.view.tab || 'online';
  const pendingIn = S.friends.filter(f => f.status === 'pending' && f.addressee === S.me.id);
  const tabBtn = (id, label, badge) => h('button', {
    class: 'tab' + (tab === id ? ' active' : '') + (id === 'add' ? ' add' : ''),
    onclick: () => { S.view.tab = id; renderMain(); },
  }, label, badge ? h('span', { class: 'badge inline' }, badge) : null);

  const head = h('header', { class: 'main-head' },
    icon('friends', 22), h('h3', null, 'Amis'), h('div', { class: 'head-sep' }),
    tabBtn('online', 'En ligne'), tabBtn('all', 'Tous'), tabBtn('pending', 'En attente', pendingIn.length), tabBtn('add', 'Ajouter un ami'));

  let content;
  if (tab === 'add') {
    const input = h('input', { class: 'input', placeholder: "Nom d'utilisateur, ex. hiryonn", maxlength: 33 });
    const msg = h('div', { class: 'add-msg' });
    const submit = async e => {
      e.preventDefault();
      msg.className = 'add-msg';
      msg.textContent = '';
      try {
        const p = await sendFriendRequest(input.value);
        msg.classList.add('ok');
        msg.textContent = p ? `Demande d'ami envoyée à ${p.display_name || p.username} !` : 'Demande acceptée !';
        input.value = '';
      } catch (err) {
        msg.classList.add('err');
        msg.textContent = friendlyError(err);
      }
    };
    content = h('div', { class: 'friends-add' },
      h('h2', null, 'Ajouter un ami'),
      h('p', { class: 'muted' }, `Tu peux ajouter des amis grâce à leur nom d'utilisateur. Le tien : @${S.me.username}`),
      h('form', { class: 'add-row', onsubmit: submit }, input, h('button', { class: 'btn', type: 'submit' }, "Envoyer une demande d'ami")),
      msg);
    setTimeout(() => input.focus(), 0);
  } else {
    let list;
    if (tab === 'pending') list = S.friends.filter(f => f.status === 'pending');
    else list = S.friends.filter(f => f.status === 'accepted' && (tab === 'all' || statusOf(friendOf(f)) !== 'offline'));
    list.sort((a, b) => nameOf(friendOf(a)).localeCompare(nameOf(friendOf(b))));
    const title = tab === 'pending' ? `En attente — ${list.length}` : tab === 'all' ? `Tous les amis — ${list.length}` : `En ligne — ${list.length}`;
    content = h('div', { class: 'friends-list' },
      h('div', { class: 'list-title' }, title),
      list.length ? list.map(friendRow) : h('div', { class: 'empty-main' },
        h('div', { class: 'empty-art' }, icon('friends', 56)),
        h('p', { class: 'muted' }, tab === 'pending' ? "Aucune demande d'ami en attente."
          : tab === 'online' ? "Aucun ami en ligne pour l'instant." : "Tu n'as pas encore d'amis ici. Clique sur « Ajouter un ami » !")));
  }
  main.replaceChildren(head, h('div', { class: 'friends-body' }, content));
}

function friendRow(f) {
  const uid = friendOf(f);
  const p = profile(uid);
  const incoming = f.status === 'pending' && f.addressee === S.me.id;
  const outgoing = f.status === 'pending' && f.requester === S.me.id;
  const sub = incoming ? "Demande d'ami reçue" : outgoing ? "Demande d'ami envoyée" : (p.status_text || STATUS_LABEL[statusOf(uid)]);
  const activity = f.status === 'accepted' ? launcherActivityEl(uid, 'la-friend') : null;
  const actions = [];
  if (f.status === 'accepted') {
    actions.push(tip(h('button', { class: 'round-icon', onclick: e => { e.stopPropagation(); openDm(uid); } }, icon('message', 18)), 'Envoyer un message'));
    actions.push(tip(h('button', { class: 'round-icon', onclick: async e => { e.stopPropagation(); await openDm(uid); startDmCall(S.view.threadId, false); } }, icon('phone', 18)), 'Appeler'));
    actions.push(tip(h('button', { class: 'round-icon danger', onclick: async e => {
      e.stopPropagation();
      if (await confirmModal("Retirer l'ami", `Retirer ${nameOf(uid)} de tes amis ?`, 'Retirer', true)) removeFriend(f);
    } }, icon('x', 18)), "Retirer l'ami"));
  } else if (incoming) {
    actions.push(tip(h('button', { class: 'round-icon ok', onclick: e => { e.stopPropagation(); acceptFriend(f); } }, icon('check', 18)), 'Accepter'));
    actions.push(tip(h('button', { class: 'round-icon danger', onclick: e => { e.stopPropagation(); removeFriend(f); } }, icon('x', 18)), 'Refuser'));
  } else {
    actions.push(tip(h('button', { class: 'round-icon danger', onclick: e => { e.stopPropagation(); removeFriend(f); } }, icon('x', 18)), 'Annuler'));
  }
  return applyNameplate(h('div', { class: 'friend-row', onclick: () => f.status === 'accepted' && openDm(uid) },
    avatarEl(uid, 36, { status: f.status === 'accepted' }),
    h('div', { class: 'friend-text' },
      h('div', null, h('strong', null, nameOf(uid)), h('span', { class: 'muted uname' }, ' @' + p.username)),
      activity || h('small', { class: 'muted' }, sub)),
    h('div', { class: 'friend-actions' }, actions)), uid);
}

/* ------------------------------ Membres ------------------------------- */
function renderMembers() {
  const el = $('#members');
  if (!el) return;
  const v = S.view;
  const c = v.kind === 'server' ? channelById(v.channelId) : null;
  const searching = S.search && S.search.key === currentKey();
  const show = (v.kind === 'server' && (S.showMembers || searching) && (!c || c.kind !== 'voice')) || (v.kind === 'dm' && searching);
  el.classList.toggle('hidden', !show);
  if (!show) { el.replaceChildren(); return; }
  if (v.kind === 'dm') return renderSearchResults(el, null);
  const sid = v.serverId;
  if (S.search && S.search.key === currentKey()) return renderSearchResults(el, sid);
  const s = serverById(sid);
  const ids = S.members.get(sid) || [];
  const sortFn = (a, b) => displayName(a, sid).localeCompare(displayName(b, sid));
  const row = id => applyNameplate(h('div', { class: 'member' + (statusOf(id) === 'offline' ? ' offline' : ''), 'data-user': id, 'data-sid': sid || '', onclick: e => openProfileCard(id, e.currentTarget) },
    avatarEl(id, 32, { status: true, sid }),
    h('div', { class: 'member-text' },
      applyNameStyle(h('span', { class: 'ellipsis' }, displayName(id, sid),
        s && s.owner_id === id ? tip(h('span', { class: 'crown' }, icon('crown', 14)), 'Propriétaire du serveur') : null,
        timedOutUntil(sid, id) ? tip(h('span', { class: 'to-ico' }, icon('clock', 13)), 'Exclu temporairement') : null), profile(id).name_style, roleColor(sid, id) || ''),
      launcherActivityEl(id) || (profile(id).status_text ? h('small', { class: 'ellipsis' }, profile(id).status_text) : null))), id);
  // Les membres en ligne sont regroupés sous leur rôle le plus haut « affiché séparément »
  const hoisted = rolesOf(sid).filter(r => r.hoist);
  const groups = new Map(hoisted.map(r => [r.id, []]));
  const online = [];
  const offline = [];
  for (const id of ids) {
    if (statusOf(id) === 'offline') { offline.push(id); continue; }
    const top = memberRolesSorted(sid, id).find(r => r.hoist);
    if (top) groups.get(top.id).push(id); else online.push(id);
  }
  const parts = [];
  for (const r of hoisted) {
    const list = groups.get(r.id);
    if (!list.length) continue;
    parts.push(h('div', { class: 'list-title' }, `${r.name} — ${list.length}`), ...list.sort(sortFn).map(row));
  }
  parts.push(h('div', { class: 'list-title' }, `En ligne — ${online.length}`), ...online.sort(sortFn).map(row));
  if (offline.length) parts.push(h('div', { class: 'list-title' }, `Hors ligne — ${offline.length}`), ...offline.sort(sortFn).map(row));
  el.replaceChildren(...parts);
}

function renderSearchResults(el, sid) {
  const sr = S.search;
  const names = mentionNames();
  el.replaceChildren(
    h('div', { class: 'search-head' }, h('span', { class: 'list-title' }, sr.results ? `${sr.results.length} résultat${sr.results.length > 1 ? 's' : ''}` : 'Recherche…'),
      tip(h('button', { class: 'icon-btn small', onclick: () => { S.search = null; const i = document.querySelector('.search-input'); if (i) i.value = ''; renderMembers(); } }, icon('x', 14)), 'Fermer la recherche')),
    !sr.results ? h('div', { class: 'loading' }, h('div', { class: 'spinner' }))
      : sr.results.length ? sr.results.map(m => h('div', { class: 'search-hit', onclick: () => jumpOrLoad(m) },
        h('div', { class: 'row' }, avatarEl(m.author_id, 20, { sid }), h('strong', { style: { color: roleColor(sid, m.author_id) || '' } }, displayName(m.author_id, sid)), h('span', { class: 'muted small' }, fmtDate(m.created_at))),
        h('div', { class: 'hit-text', html: renderMarkdown(m.content, names) })))
        : h('p', { class: 'muted small', style: { padding: '8px' } }, `Aucun message ne contient « ${sr.query} ».`));
}

/* ------------------------------ Appel entrant ------------------------- */
function showCallToast(t, room) {
  const el = h('div', { class: 'call-toast', dataset: { room } },
    avatarEl(t.other, 64),
    h('strong', null, nameOf(t.other)),
    h('span', { class: 'muted' }, "t'appelle…"),
    h('div', { class: 'row' },
      tip(h('button', { class: 'round-btn hangup', onclick: () => { S.ignoredCalls.add(room); checkIncomingCalls(); } }, icon('hangup', 22)), 'Ignorer'),
      tip(h('button', { class: 'round-btn accept', onclick: () => { el.remove(); startDmCall(t.id, false); } }, icon('phone', 22)), 'Rejoindre')));
  document.body.append(el);
  if (settings.notifications && settings.status !== 'dnd' && !document.hasFocus() && 'Notification' in window && Notification.permission === 'granted') {
    const n = new Notification(`${nameOf(t.other)} t'appelle`, { body: 'Clique pour ouvrir Midcord', silent: true });
    n.onclick = () => { window.ednid?.show(); go({ kind: 'dm', threadId: t.id }); };
    window.ednid?.flash();
  }
}
