'use strict';
/* =====================================================================
 *  Ednid Chat — fenêtres, menus, paramètres
 * ===================================================================== */

function toast(text, type = 'info', duration = 4500) {
  const el = h('div', { class: 'toast ' + type }, text);
  $('#toasts').append(el);
  if (duration) setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 300); }, duration);
  return el;
}

let modalStack = [];
function openModal({ title, subtitle, body, actions = [], onClose, cls = '' }) {
  const root = $('#modal-root');
  const close = () => {
    overlay.remove();
    modalStack = modalStack.filter(m => m !== close);
    document.removeEventListener('keydown', onKey, true);
    if (onClose) onClose();
  };
  const onKey = e => {
    if (e.key === 'Escape' && modalStack[modalStack.length - 1] === close) { e.stopPropagation(); close(); }
  };
  const footer = actions.length ? h('div', { class: 'modal-foot' }, actions.map(a => h('button', {
    class: 'btn ' + (a.kind || ''),
    type: a.submit ? 'submit' : 'button',
    onclick: a.submit ? null : async () => { if ((await a.onClick?.()) !== false) close(); },
  }, a.label))) : null;
  const form = h('form', { class: 'modal ' + cls, onsubmit: async e => {
    e.preventDefault();
    const a = actions.find(x => x.submit);
    if (a && (await a.onClick?.()) !== false) close();
  } },
  h('button', { class: 'modal-x icon-btn', type: 'button', onclick: () => close() }, icon('x', 22)),
  title ? h('div', { class: 'modal-head' }, h('h2', null, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null) : null,
  h('div', { class: 'modal-body' }, body),
  footer);
  const overlay = h('div', { class: 'overlay', onmousedown: e => { if (e.target === overlay) close(); } }, form);
  root.append(overlay);
  modalStack.push(close);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => form.querySelector('input:not([type=file]):not([type=checkbox]), textarea')?.focus(), 0);
  return close;
}

function confirmModal(title, text, okLabel = 'Confirmer', danger = false) {
  return new Promise(resolve => {
    let ok = false;
    openModal({
      title, body: h('p', null, text), cls: 'small',
      onClose: () => resolve(ok),
      actions: [
        { label: 'Annuler', kind: 'ghost' },
        { label: okLabel, kind: danger ? 'red' : '', submit: true, onClick: () => { ok = true; } },
      ],
    });
  });
}

function formError() { return h('div', { class: 'form-error' }); }

/* Petit menu flottant à côté d'un élément */
let popoverClose = null;
function openPopover(anchor, content, { x, y, side = 'right' } = {}) {
  if (popoverClose) popoverClose();
  const el = h('div', { class: 'popover' }, content);
  document.body.append(el);
  const place = () => {
    const r = anchor ? anchor.getBoundingClientRect() : { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
    const pr = el.getBoundingClientRect();
    let left = side === 'right' ? r.right + 8 : side === 'top' ? r.left : r.left;
    let top = side === 'right' ? r.top : side === 'top' ? r.top - pr.height - 8 : r.bottom + 8;
    if (x != null) { left = x; top = y; }
    left = Math.max(8, Math.min(innerWidth - pr.width - 8, left));
    top = Math.max(8, Math.min(innerHeight - pr.height - 8, top));
    el.style.left = left + 'px';
    el.style.top = top + 'px';
  };
  place();
  const onDown = e => { if (!el.contains(e.target) && (!anchor || !anchor.contains(e.target))) close(); };
  const onKey = e => { if (e.key === 'Escape') close(); };
  const close = () => {
    el.remove();
    document.removeEventListener('mousedown', onDown, true);
    document.removeEventListener('keydown', onKey);
    if (popoverClose === close) popoverClose = null;
  };
  setTimeout(() => { document.addEventListener('mousedown', onDown, true); document.addEventListener('keydown', onKey); }, 0);
  popoverClose = close;
  return close;
}

function menu(items) {
  return h('div', { class: 'menu' }, items.filter(Boolean).map(it => it === '-' ? h('div', { class: 'menu-sep' })
    : h('button', { class: 'menu-item' + (it.danger ? ' danger' : ''), onclick: () => { popoverClose?.(); it.onClick(); } },
      h('span', null, it.label), it.icon ? icon(it.icon, 16) : null)));
}

/* ------------------------------ Serveurs ------------------------------ */
function imagePicker(initialUrl, label) {
  let file = null;
  const preview = h('div', { class: 'img-pick' + (initialUrl ? ' has' : '') });
  if (initialUrl) preview.style.backgroundImage = `url("${initialUrl}")`;
  preview.append(h('span', null, label || 'Image'));
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
  input.addEventListener('change', () => {
    file = input.files[0] || null;
    if (file) { preview.style.backgroundImage = `url("${URL.createObjectURL(file)}")`; preview.classList.add('has'); }
  });
  preview.addEventListener('click', () => input.click());
  return { el: h('div', null, preview, input), get file() { return file; } };
}

function openAddServer() {
  const pane = h('div', { class: 'add-server' });
  const close = openModal({ title: 'Ajouter un serveur', subtitle: 'Crée ton serveur ou rejoins celui de tes amis.', body: pane, cls: 'small' });
  const choose = () => pane.replaceChildren(
    h('button', { class: 'choice', type: 'button', onclick: create }, h('div', { class: 'choice-ico' }, icon('plus', 24)), h('div', null, h('strong', null, 'Créer mon serveur'), h('small', null, 'Pour toi et tes amis')), icon('chevron', 18)),
    h('div', { class: 'or' }, 'ou'),
    h('button', { class: 'choice', type: 'button', onclick: join }, h('div', { class: 'choice-ico' }, icon('link', 24)), h('div', null, h('strong', null, 'Rejoindre un serveur'), h('small', null, "Avec un code d'invitation")), icon('chevron', 18)));
  const create = () => {
    close();
    const name = h('input', { class: 'input', value: `Le serveur de ${S.me.display_name || S.me.username}`, maxlength: 60 });
    const pic = imagePicker(null, 'Icône');
    const err = formError();
    openModal({
      title: 'Personnalise ton serveur', subtitle: 'Donne-lui un nom et une icône. Tu pourras les changer plus tard.', cls: 'small',
      body: h('div', { class: 'stack center' }, pic.el, h('label', null, 'Nom du serveur'), name, err),
      actions: [{ label: 'Retour', kind: 'ghost', onClick: () => { openAddServer(); } }, { label: 'Créer', submit: true, onClick: async () => {
        const v = name.value.trim();
        if (!v) { err.textContent = 'Donne un nom au serveur.'; return false; }
        try { await createServer(v, pic.file); } catch (ex) { err.textContent = friendlyError(ex); return false; }
      } }],
    });
  };
  const join = () => {
    close();
    const code = h('input', { class: 'input', placeholder: 'ex. a1b2c3d4', maxlength: 64 });
    const err = formError();
    openModal({
      title: 'Rejoindre un serveur', subtitle: "Entre le code d'invitation que ton ami t'a donné.", cls: 'small',
      body: h('div', { class: 'stack' }, h('label', null, "Code d'invitation"), code, err),
      actions: [{ label: 'Retour', kind: 'ghost', onClick: () => { openAddServer(); } }, { label: 'Rejoindre', submit: true, onClick: async () => {
        if (!code.value.trim()) { err.textContent = 'Entre un code.'; return false; }
        try { await joinServer(code.value); } catch (ex) { err.textContent = friendlyError(ex); return false; }
      } }],
    });
  };
  choose();
}

function openServerMenu(s, anchor) {
  const owner = s.owner_id === S.me.id;
  openPopover(anchor, menu([
    { label: 'Inviter des amis', icon: 'users', onClick: () => openInvite(s) },
    owner && { label: 'Paramètres du serveur', icon: 'settings', onClick: () => openServerSettings(s) },
    owner && { label: 'Créer un salon', icon: 'plus', onClick: () => openCreateChannel(s.id, 'text') },
    '-',
    !owner && { label: 'Quitter le serveur', icon: 'logout', danger: true, onClick: async () => {
      if (await confirmModal(`Quitter « ${s.name} »`, 'Tu ne pourras revenir qu\'avec une nouvelle invitation.', 'Quitter', true)) leaveServer(s);
    } },
    owner && { label: 'Supprimer le serveur', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmModal(`Supprimer « ${s.name} »`, 'Tous les salons et messages seront définitivement supprimés.', 'Supprimer', true)) deleteServer(s);
    } },
  ]), { side: 'bottom' });
}

function openInvite(s) {
  const codeEl = h('input', { class: 'input code', value: s.invite_code, readonly: true });
  const copy = h('button', { class: 'btn', type: 'button', onclick: () => { navigator.clipboard.writeText(codeEl.value); copy.textContent = 'Copié !'; setTimeout(() => { copy.textContent = 'Copier'; }, 1500); } }, 'Copier');
  const body = h('div', { class: 'stack' },
    h('p', { class: 'muted' }, 'Envoie ce code à tes amis. Dans Ednid Chat, ils cliquent sur « + » puis « Rejoindre un serveur ».'),
    h('div', { class: 'copy-row' }, codeEl, copy));
  if (s.owner_id === S.me.id) {
    body.append(h('a', { href: '#', class: 'small-link', onclick: async e => {
      e.preventDefault();
      const { data, error } = await sb.rpc('regenerate_invite', { sid: s.id });
      if (error) return toast(friendlyError(error), 'error');
      s.invite_code = data;
      codeEl.value = data;
      toast("Nouveau code créé : l'ancien ne marche plus.", 'info');
    } }, 'Créer un nouveau code (désactive l\'ancien)'));
  }
  openModal({ title: `Inviter des amis sur ${s.name}`, body, cls: 'small' });
}

function openServerSettings(s) {
  const name = h('input', { class: 'input', value: s.name, maxlength: 60 });
  const pic = imagePicker(s.icon_url, 'Icône');
  const err = formError();
  openModal({
    title: 'Paramètres du serveur', cls: 'small',
    body: h('div', { class: 'stack center' }, pic.el, h('label', null, 'Nom du serveur'), name, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Enregistrer', submit: true, onClick: async () => {
      try {
        const patch = { name: name.value.trim() || s.name };
        if (pic.file) patch.icon_url = (await uploadFile(pic.file)).url;
        const { error } = await sb.from('servers').update(patch).eq('id', s.id);
        if (error) throw error;
        await loadServers();
      } catch (ex) { err.textContent = friendlyError(ex); return false; }
    } }],
  });
}

function openCreateChannel(serverId, kind = 'text') {
  let k = kind;
  const name = h('input', { class: 'input', placeholder: 'nouveau-salon', maxlength: 60 });
  const err = formError();
  const opt = (id, label, desc, ic) => {
    const el = h('label', { class: 'kind-opt' + (k === id ? ' active' : '') },
      icon(ic, 22), h('div', null, h('strong', null, label), h('small', null, desc)),
      h('input', { type: 'radio', name: 'kind', checked: k === id }));
    el.addEventListener('click', () => { k = id; for (const o of el.parentNode.children) o.classList.toggle('active', o === el); });
    return el;
  };
  openModal({
    title: 'Créer un salon', cls: 'small',
    body: h('div', { class: 'stack' },
      h('div', { class: 'kind-opts' },
        opt('text', 'Textuel', 'Messages, images, fichiers', 'hash'),
        opt('voice', 'Vocal', 'Voix, vidéo et partage d\'écran', 'volume')),
      h('label', null, 'Nom du salon'), name, err),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Créer le salon', submit: true, onClick: async () => {
      if (!name.value.trim()) { err.textContent = 'Donne un nom au salon.'; return false; }
      try { await createChannel(serverId, name.value, k); } catch (ex) { err.textContent = friendlyError(ex); return false; }
    } }],
  });
}

function openEditChannel(c) {
  const name = h('input', { class: 'input', value: c.name, maxlength: 60 });
  const err = formError();
  openModal({
    title: 'Modifier le salon', cls: 'small',
    body: h('div', { class: 'stack' }, h('label', null, 'Nom du salon'), name, err,
      h('button', { class: 'btn red outline', type: 'button', onclick: async () => {
        if (!(await confirmModal('Supprimer le salon', `Supprimer #${c.name} et tous ses messages ?`, 'Supprimer', true))) return;
        const { error } = await sb.from('channels').delete().eq('id', c.id);
        if (error) return toast(friendlyError(error), 'error');
        modalStack[modalStack.length - 1]?.();
        if (S.voice && S.voice.channelId === c.id) leaveVoice();
        await loadServers();
        if (S.view.channelId === c.id) openServer(c.server_id);
      } }, icon('trash', 16), 'Supprimer le salon')),
    actions: [{ label: 'Annuler', kind: 'ghost' }, { label: 'Enregistrer', submit: true, onClick: async () => {
      const v = c.kind === 'text' ? name.value.trim().toLowerCase().replace(/\s+/g, '-') : name.value.trim();
      if (!v) { err.textContent = 'Le nom ne peut pas être vide.'; return false; }
      const { error } = await sb.from('channels').update({ name: v }).eq('id', c.id);
      if (error) { err.textContent = friendlyError(error); return false; }
      await loadServers();
      renderMain();
    } }],
  });
}

/* ------------------------------ Profils ------------------------------- */
function openProfileCard(userId, anchor) {
  const p = profile(userId);
  const f = friendship(userId);
  const isMe = userId === S.me.id;
  const s = S.view.kind === 'server' ? serverById(S.view.serverId) : null;
  const canKick = s && s.owner_id === S.me.id && !isMe;
  const actions = h('div', { class: 'pc-actions' });
  if (!isMe) {
    actions.append(h('button', { class: 'btn small', onclick: () => { popoverClose?.(); openDm(userId); } }, icon('message', 16), 'Message'));
    if (!f) actions.append(h('button', { class: 'btn small ghost', onclick: async () => {
      try { await sendFriendRequest(p.username); toast("Demande d'ami envoyée !", 'info'); popoverClose?.(); } catch (ex) { toast(friendlyError(ex), 'error'); }
    } }, icon('users', 16), 'Ajouter'));
    else if (f.status === 'pending' && f.addressee === S.me.id) actions.append(h('button', { class: 'btn small green', onclick: () => { popoverClose?.(); acceptFriend(f); } }, 'Accepter la demande'));
  } else {
    actions.append(h('button', { class: 'btn small ghost', onclick: () => { popoverClose?.(); openSettings(); } }, 'Modifier mon profil'));
  }
  if (canKick) actions.append(h('button', { class: 'btn small red outline', onclick: async () => {
    popoverClose?.();
    if (await confirmModal('Expulser', `Expulser ${nameOf(userId)} de ${s.name} ?`, 'Expulser', true)) kickMember(s.id, userId);
  } }, 'Expulser'));
  const card = h('div', { class: 'profile-card' },
    h('div', { class: 'pc-banner', style: { background: colorFor(userId) } }),
    h('div', { class: 'pc-avatar' }, avatarEl(userId, 80, { status: true })),
    h('div', { class: 'pc-body' },
      h('h3', null, nameOf(userId)),
      h('div', { class: 'muted' }, '@' + p.username),
      p.status_text ? h('p', { class: 'pc-status' }, p.status_text) : null,
      h('small', { class: 'muted' }, STATUS_LABEL[statusOf(userId)]),
      actions));
  openPopover(anchor, card, { side: anchor && anchor.closest('#members') ? 'left' : 'right' });
  if (anchor && anchor.closest('#members')) {
    const pop = document.querySelector('.popover:last-of-type');
    const r = anchor.getBoundingClientRect();
    pop.style.left = Math.max(8, r.left - pop.offsetWidth - 12) + 'px';
  }
}

function openStatusMenu(anchor) {
  const opt = (id, desc) => h('button', { class: 'menu-item status-opt' + (settings.status === id ? ' active' : ''), onclick: () => { popoverClose?.(); setStatus(id); } },
    h('i', { class: 'status-dot static ' + id }), h('div', null, h('span', null, STATUS_LABEL[id]), desc ? h('small', null, desc) : null));
  openPopover(anchor, h('div', { class: 'menu' },
    opt('online'), opt('idle'), opt('dnd', 'Pas de notifications ni de sonnerie'),
    h('div', { class: 'menu-sep' }),
    h('button', { class: 'menu-item', onclick: () => { popoverClose?.(); navigator.clipboard.writeText(S.me.username); toast("Nom d'utilisateur copié.", 'info'); } }, h('span', null, `Copier @${S.me.username}`), icon('copy', 16))), { side: 'top' });
}

function openVolumeMenu(userId, x, y) {
  const cur = Math.round(((settings.volumes || {})[userId] ?? 1) * 100);
  const val = h('span', null, cur + ' %');
  const range = h('input', { type: 'range', min: 0, max: 100, value: cur });
  range.addEventListener('input', () => {
    const v = Number(range.value) / 100;
    val.textContent = range.value + ' %';
    settings.volumes[userId] = v;
    saveSettings();
    S.voice?.room.setUserVolume(userId, v);
  });
  openPopover(null, h('div', { class: 'menu vol-menu' }, h('strong', null, `Volume de ${nameOf(userId)}`), range, val), { x, y });
}

function openEmojiPicker(anchor, onPick) {
  openPopover(anchor, h('div', { class: 'emoji-grid' }, EMOJIS.map(e => h('button', { type: 'button', onclick: () => onPick(e) }, e))), { side: 'top' });
}

function openLightbox(a) {
  openModal({
    cls: 'lightbox',
    body: h('div', null,
      h('img', { src: a.url, alt: a.name }),
      h('a', { href: a.url, target: '_blank', class: 'small-link' }, 'Ouvrir dans le navigateur')),
  });
}

/* ------------------------------ Partage d'écran ----------------------- */
function showScreenPicker(list) {
  let chosen = list.find(s => s.screen) || list[0];
  let audio = true;
  let tab = 'screen';
  let answered = false;
  const grid = h('div', { class: 'screen-grid' });
  const tabs = h('div', { class: 'tabs-row' });
  const draw = () => {
    tabs.replaceChildren(
      h('button', { type: 'button', class: 'tab' + (tab === 'screen' ? ' active' : ''), onclick: () => { tab = 'screen'; draw(); } }, 'Écrans'),
      h('button', { type: 'button', class: 'tab' + (tab === 'window' ? ' active' : ''), onclick: () => { tab = 'window'; draw(); } }, 'Fenêtres'));
    grid.replaceChildren(...list.filter(s => (tab === 'screen') === s.screen).map(s => h('button', {
      type: 'button',
      class: 'screen-opt' + (chosen && chosen.id === s.id ? ' active' : ''),
      onclick: () => { chosen = s; draw(); },
      ondblclick: () => { chosen = s; finish(true); },
    },
    s.thumb ? h('img', { src: s.thumb }) : h('div', { class: 'no-thumb' }),
    h('div', { class: 'screen-name' }, s.icon ? h('img', { src: s.icon }) : null, h('span', { class: 'ellipsis' }, s.name)))));
  };
  const finish = ok => {
    answered = true;
    window.ednid?.screenPicked(ok && chosen ? { id: chosen.id, audio } : null);
    close();
  };
  const audioBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { audio = e.target.checked; } }), "Partager aussi le son de l'ordinateur");
  draw();
  const close = openModal({
    title: "Partager ton écran", cls: 'wide',
    body: h('div', { class: 'stack' }, tabs, grid, audioBox),
    onClose: () => { if (!answered) window.ednid?.screenPicked(null); },
    actions: [{ label: 'Annuler', kind: 'ghost', onClick: () => { finish(false); } }, { label: 'Partager', submit: true, onClick: () => { finish(true); } }],
  });
}

/* ------------------------------ Paramètres ---------------------------- */
function openSettings(startTab = 'account') {
  let tab = startTab;
  let testStream = null;
  let testTimer = null;
  let camPreview = null;
  const nav = h('div', { class: 'set-nav' });
  const pane = h('div', { class: 'set-pane' });

  const stopTests = () => {
    clearInterval(testTimer);
    testStream?.getTracks().forEach(t => t.stop());
    testStream = null;
    camPreview?.getTracks().forEach(t => t.stop());
    camPreview = null;
  };

  const draw = () => {
    stopTests();
    const item = (id, label) => h('button', { type: 'button', class: 'set-item' + (tab === id ? ' active' : ''), onclick: () => { tab = id; draw(); } }, label);
    nav.replaceChildren(
      h('div', { class: 'set-cat' }, 'Paramètres'),
      item('account', 'Mon compte'), item('voice', 'Voix et vidéo'), item('notif', 'Notifications'),
      h('div', { class: 'menu-sep' }),
      h('button', { type: 'button', class: 'set-item danger', onclick: async () => { if (await confirmModal('Déconnexion', 'Te déconnecter d\'Ednid Chat ?', 'Se déconnecter', true)) logout(); } }, 'Se déconnecter'),
      h('div', { class: 'set-version', id: 'set-version' }));
    window.ednid?.version().then(v => { const el = document.getElementById('set-version'); if (el) el.textContent = 'Ednid Chat ' + v; });
    if (tab === 'account') drawAccount();
    if (tab === 'voice') drawVoice();
    if (tab === 'notif') drawNotif();
  };

  const drawAccount = () => {
    const pic = imagePicker(S.me.avatar_url, 'Avatar');
    const dname = h('input', { class: 'input', value: S.me.display_name || '', maxlength: 32 });
    const status = h('input', { class: 'input', value: S.me.status_text || '', maxlength: 128, placeholder: 'ex. En train de jouer à mon jeu 🎮' });
    const err = formError();
    const ok = h('div', { class: 'form-info' });
    pane.replaceChildren(
      h('h2', null, 'Mon compte'),
      h('div', { class: 'account-card' },
        h('div', { class: 'acc-avatar' }, pic.el),
        h('div', { class: 'stack grow' },
          h('label', null, "Nom d'utilisateur"), h('div', { class: 'readonly' }, '@' + S.me.username),
          h('label', null, "Nom d'affichage"), dname,
          h('label', null, 'Statut personnalisé'), status,
          err, ok,
          h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
            err.textContent = ''; ok.textContent = '';
            try {
              const patch = { display_name: dname.value.trim() || S.me.username, status_text: status.value.trim() };
              if (pic.file) patch.avatar_url = (await uploadFile(pic.file)).url;
              await updateProfile(patch);
              ok.textContent = 'Profil enregistré.';
            } catch (ex) { err.textContent = friendlyError(ex); }
          } }, 'Enregistrer')))));
  };

  const select = (kind, current, onChange, devices) => {
    const sel = h('select', { class: 'input' });
    sel.append(h('option', { value: '' }, 'Par défaut'));
    for (const d of devices.filter(x => x.kind === kind)) {
      if (d.deviceId === 'default' || d.deviceId === 'communications') continue;
      sel.append(h('option', { value: d.deviceId, selected: d.deviceId === current }, d.label || 'Périphérique'));
    }
    sel.addEventListener('change', () => onChange(sel.value));
    return sel;
  };
  const toggle = (label, desc, key, after) => h('label', { class: 'toggle-row' },
    h('div', null, h('strong', null, label), desc ? h('small', null, desc) : null),
    h('input', { type: 'checkbox', class: 'switch', checked: !!settings[key], onchange: e => { settings[key] = e.target.checked; saveSettings(); after?.(); } }));

  const applyAudio = () => { if (S.voice && !S.voice.connecting) S.voice.room.setAudioConstraints(audioConstraints()); startTest(); };
  const meterBar = h('div', { class: 'meter' }, h('div', { class: 'meter-fill' }));
  const startTest = async () => {
    clearInterval(testTimer);
    testStream?.getTracks().forEach(t => t.stop());
    try {
      testStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() });
      const ctx = Sounds.context();
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(testStream).connect(an);
      const buf = new Uint8Array(an.fftSize);
      testTimer = setInterval(() => {
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) { const x = (v - 128) / 128; sum += x * x; }
        const lvl = Math.min(1, Math.sqrt(sum / buf.length) * 6);
        const fill = meterBar.firstChild;
        fill.style.width = (lvl * 100).toFixed(0) + '%';
        fill.classList.toggle('hot', lvl > 0.2);
      }, 60);
    } catch {
      meterBar.firstChild.style.width = '0%';
    }
  };

  const drawVoice = async () => {
    pane.replaceChildren(h('h2', null, 'Voix et vidéo'), h('div', { class: 'loading' }, h('div', { class: 'spinner' })));
    try { const s = await navigator.mediaDevices.getUserMedia({ audio: true }); s.getTracks().forEach(t => t.stop()); } catch { /* pas de micro */ }
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (tab !== 'voice') return;
    const camBox = h('div', { class: 'cam-preview' }, h('span', { class: 'muted' }, 'Aperçu de la caméra'));
    const camBtn = h('button', { class: 'btn ghost', type: 'button', onclick: async () => {
      if (camPreview) { camPreview.getTracks().forEach(t => t.stop()); camPreview = null; camBox.replaceChildren(h('span', { class: 'muted' }, 'Aperçu de la caméra')); camBtn.textContent = 'Tester la caméra'; return; }
      try {
        camPreview = await navigator.mediaDevices.getUserMedia({ video: settings.camId ? { deviceId: { exact: settings.camId } } : true });
        const v = h('video', { autoplay: true, playsinline: true });
        v.muted = true;
        v.srcObject = camPreview;
        camBox.replaceChildren(v);
        camBtn.textContent = "Arrêter l'aperçu";
      } catch (ex) { toast('Caméra indisponible : ' + friendlyError(ex), 'error'); }
    } }, 'Tester la caméra');
    pane.replaceChildren(
      h('h2', null, 'Voix et vidéo'),
      h('div', { class: 'grid2' },
        h('div', { class: 'stack' }, h('label', null, "Périphérique d'entrée (micro)"),
          select('audioinput', settings.micId, v => { settings.micId = v; saveSettings(); applyAudio(); }, devices)),
        h('div', { class: 'stack' }, h('label', null, 'Périphérique de sortie'),
          select('audiooutput', settings.speakerId, v => { settings.speakerId = v; saveSettings(); S.voice?.room.setOutput(v); }, devices))),
      h('label', null, 'Test du micro — parle pour voir la barre bouger'), meterBar,
      h('h3', null, 'Traitement de la voix'),
      toggle('Suppression du bruit', 'Retire les bruits de fond (clavier, ventilateur…)', 'noiseSuppression', applyAudio),
      toggle("Annulation de l'écho", "Évite que les autres s'entendent dans tes haut-parleurs", 'echoCancellation', applyAudio),
      toggle('Gain automatique', 'Ajuste le volume de ton micro tout seul', 'autoGain', applyAudio),
      h('h3', null, 'Vidéo'),
      h('div', { class: 'stack' }, h('label', null, 'Caméra'), select('videoinput', settings.camId, v => { settings.camId = v; saveSettings(); }, devices)),
      camBox, h('div', null, camBtn),
      h('p', { class: 'muted small' }, 'Raccourcis : Ctrl+Maj+M couper le micro, Ctrl+Maj+D sourdine. Clic droit sur quelqu\'un dans un appel pour régler son volume.'));
    startTest();
  };

  const drawNotif = () => {
    pane.replaceChildren(
      h('h2', null, 'Notifications'),
      toggle('Notifications sur le bureau', 'Messages privés, mentions @toi et appels', 'notifications', () => {
        if (settings.notifications && 'Notification' in window && Notification.permission !== 'granted') Notification.requestPermission();
      }),
      toggle('Sons', 'Messages, arrivées et départs en vocal, sonnerie', 'sounds'),
      h('p', { class: 'muted small' }, 'En mode « Ne pas déranger », aucune notification ni sonnerie.'));
  };

  draw();
  openModal({ cls: 'settings', body: h('div', { class: 'settings-wrap' }, nav, pane), onClose: stopTests });
}
