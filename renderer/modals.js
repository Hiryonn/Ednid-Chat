'use strict';
/* =====================================================================
 *  Midcord — fenêtres, menus, paramètres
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
  // Position de l'ancre mémorisée AVANT de fermer le menu précédent : un sous-menu
  // (ex. Rôles depuis le clic droit) a son ancre dans ce menu, qui va disparaître.
  let lastRect = anchor && anchor.isConnected ? anchor.getBoundingClientRect() : null;
  if (popoverClose) popoverClose();
  const el = h('div', { class: 'popover' }, content);
  document.body.append(el);
  const place = () => {
    if (anchor && anchor.isConnected) lastRect = anchor.getBoundingClientRect();
    const r = anchor ? lastRect || { left: 8, right: 8, top: 8, bottom: 8, width: 0, height: 0 } : { left: x, right: x, top: y, bottom: y, width: 0, height: 0 };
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
/* Recadrage avant envoi : glisser pour déplacer, molette ou curseur pour zoomer.
   Renvoie un fichier recadré (WebP), le fichier d'origine (GIF gardé animé) ou null (annulé). */
function cropImage(file, { aspect = 1, round = false, outW = 512 } = {}) {
  return new Promise(resolve => {
    let done = false;
    const finish = v => { if (!done) { done = true; resolve(v); } };
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { toast("Impossible d'ouvrir cette image.", 'error'); finish(null); };
    img.onload = () => {
      const VW = aspect >= 2 ? 480 : 320;
      const VH = Math.round(VW / aspect);
      const dpr = window.devicePixelRatio || 1;
      const canvas = h('canvas', { class: 'crop-canvas', width: VW * dpr, height: VH * dpr, style: { width: VW + 'px', height: VH + 'px' } });
      const g = canvas.getContext('2d');
      const iw = img.naturalWidth, ih = img.naturalHeight;
      const base = Math.max(VW / iw, VH / ih); // l'image couvre tout le cadre
      let zoom = 1, x = 0, y = 0;
      const scale = () => base * zoom;
      const clamp = () => {
        const s = scale();
        x = Math.min(0, Math.max(VW - iw * s, x));
        y = Math.min(0, Math.max(VH - ih * s, y));
      };
      const draw = () => {
        const s = scale();
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, VW, VH);
        g.imageSmoothingQuality = 'high';
        g.drawImage(img, x, y, iw * s, ih * s);
        if (round) { // le rond tel qu'il sera affiché
          g.fillStyle = 'rgba(0,0,0,.55)';
          g.beginPath();
          g.rect(0, 0, VW, VH);
          g.arc(VW / 2, VH / 2, Math.min(VW, VH) / 2 - 1, 0, Math.PI * 2, true);
          g.fill('evenodd');
        }
      };
      const setZoom = (z, cx = VW / 2, cy = VH / 2) => {
        const before = scale();
        zoom = Math.max(1, Math.min(5, z));
        const k = scale() / before;
        x = cx - (cx - x) * k;
        y = cy - (cy - y) * k;
        clamp();
        draw();
        range.value = String(Math.round(zoom * 100));
      };
      // position de départ : centré
      x = (VW - iw * base) / 2;
      y = (VH - ih * base) / 2;
      const range = h('input', { type: 'range', min: 100, max: 500, value: 100, style: { flex: 1 } });
      range.addEventListener('input', () => setZoom(Number(range.value) / 100));
      let drag = null;
      canvas.addEventListener('pointerdown', e => { drag = { px: e.clientX, py: e.clientY, x, y }; canvas.setPointerCapture(e.pointerId); });
      canvas.addEventListener('pointermove', e => {
        if (!drag) return;
        x = drag.x + e.clientX - drag.px;
        y = drag.y + e.clientY - drag.py;
        clamp();
        draw();
      });
      canvas.addEventListener('pointerup', () => { drag = null; });
      canvas.addEventListener('wheel', e => {
        e.preventDefault();
        const r = canvas.getBoundingClientRect();
        setZoom(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1), e.clientX - r.left, e.clientY - r.top);
      }, { passive: false });
      draw();

      const exportCrop = () => new Promise(res => {
        const s = scale();
        const outH = Math.round(outW / aspect);
        const c = document.createElement('canvas');
        c.width = outW;
        c.height = outH;
        const cg = c.getContext('2d');
        cg.imageSmoothingQuality = 'high';
        cg.drawImage(img, -x / s, -y / s, VW / s, VH / s, 0, 0, outW, outH);
        c.toBlob(b => res(b ? new File([b], (file.name || 'image').replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' }) : null), 'image/webp', 0.9);
      });

      const isGif = file.type === 'image/gif';
      const actions = [{ label: 'Annuler', kind: 'ghost', onClick: () => finish(null) }];
      if (isGif) actions.push({ label: "Garder l'original (animé)", kind: 'ghost', onClick: () => finish(file) });
      actions.push({ label: 'Valider', submit: true, onClick: async () => finish(await exportCrop()) });
      openModal({
        title: round ? 'Recadrer la photo de profil' : 'Recadrer la bannière',
        subtitle: 'Fais glisser l’image pour la placer, et zoome avec la molette ou le curseur.',
        cls: aspect >= 2 ? '' : 'small',
        body: h('div', { class: 'stack center' }, canvas,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', width: VW + 'px' } }, icon('image', 16), range, icon('image', 22)),
          isGif ? h('p', { class: 'muted small' }, 'Un GIF recadré devient une image fixe.') : null),
        actions,
        onClose: () => { URL.revokeObjectURL(url); finish(null); },
      });
    };
    img.src = url;
  });
}

function imagePicker(initialUrl, label, variant = '') {
  let file = null;
  let removed = false;
  const preview = h('div', { class: 'img-pick ' + variant + (initialUrl ? ' has' : '') });
  if (initialUrl) preview.style.backgroundImage = `url("${initialUrl}")`;
  preview.append(h('span', null, label || 'Image'));
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true });
  input.addEventListener('change', async () => {
    const picked = input.files[0] || null;
    input.value = ''; // permet de rechoisir la même image
    if (!picked) return;
    const opts = variant === 'banner' ? { aspect: 3, outW: 1200 } : { aspect: 1, round: label === 'Avatar', outW: 512 };
    const cropped = await cropImage(picked, opts);
    if (!cropped) return;
    file = cropped;
    removed = false;
    preview.style.backgroundImage = `url("${URL.createObjectURL(file)}")`;
    preview.classList.add('has');
  });
  preview.addEventListener('click', () => input.click());
  const remove = variant === 'banner' ? h('button', { type: 'button', class: 'link-btn small', onclick: () => {
    file = null; removed = true; preview.style.backgroundImage = ''; preview.classList.remove('has');
  } }, 'Retirer l’image') : null;
  return { el: h('div', { class: 'img-pick-wrap' }, preview, input, remove), get file() { return file; }, get removed() { return removed; } };
}

function openAddServer() {
  const pane = h('div', { class: 'add-server' });
  const close = openModal({ title: 'Ajouter un serveur', subtitle: 'Crée ton serveur ou rejoins celui de tes amis.', body: pane, cls: 'small' });
  const choose = () => pane.replaceChildren(
    h('button', { class: 'choice', type: 'button', onclick: create }, h('div', { class: 'choice-ico' }, icon('plus', 24)), h('div', null, h('strong', null, 'Créer mon serveur'), h('small', null, 'Pour toi et tes amis')), icon('chevron', 18)),
    h('div', { class: 'or' }, 'ou'),
    h('button', { class: 'choice', type: 'button', onclick: join }, h('div', { class: 'choice-ico' }, icon('link', 24)), h('div', null, h('strong', null, 'Rejoindre un serveur'), h('small', null, "Avec un code d'invitation")), icon('chevron', 18)));
  const create = () => { close(); openTemplatePicker(createWith); };
  const createWith = template => {
    const name = h('input', { class: 'input', value: template && template.id === 'file' ? template.name : `Le serveur de ${S.me.display_name || S.me.username}`, maxlength: 60 });
    const pic = imagePicker(null, 'Icône');
    const err = formError();
    openModal({
      title: 'Personnalise ton serveur', subtitle: 'Donne-lui un nom et une icône. Tu pourras les changer plus tard.', cls: 'small',
      body: h('div', { class: 'stack center' }, pic.el, h('label', null, 'Nom du serveur'), name, err),
      actions: [{ label: 'Retour', kind: 'ghost', onClick: () => { openTemplatePicker(createWith); } }, { label: 'Créer', submit: true, onClick: async () => {
        const v = name.value.trim();
        if (!v) { err.textContent = 'Donne un nom au serveur.'; return false; }
        try { await createServer(v, pic.file, template && template.id !== 'blank' ? template : null); } catch (ex) { err.textContent = friendlyError(ex); return false; }
      } }],
    });
  };
  const join = () => {
    close();
    const code = h('input', { class: 'input', placeholder: 'ex. a1b2c3d4', maxlength: 64 });
    const err = formError();
    const preview = h('div');
    let asked = '';
    code.addEventListener('input', debounce(async () => {
      const v = code.value.trim().replace(/^.*\//, '');
      asked = v;
      if (v.length < 6) { preview.replaceChildren(); return; }
      const { data } = await sb.rpc('invite_preview', { code: v });
      if (asked !== v) return;
      preview.replaceChildren(data ? invitePreviewCard(data) : h('p', { class: 'muted small' }, 'Aucun serveur ne correspond à ce code (ou l’invitation a expiré).'));
    }, 400));
    openModal({
      title: 'Rejoindre un serveur', subtitle: "Entre le code d'invitation que ton ami t'a donné.", cls: 'small',
      body: h('div', { class: 'stack' }, h('label', null, "Code d'invitation"), code, preview, err),
      actions: [{ label: 'Retour', kind: 'ghost', onClick: () => { openAddServer(); } }, { label: 'Rejoindre', submit: true, onClick: async () => {
        if (!code.value.trim()) { err.textContent = 'Entre un code.'; return false; }
        try { await joinServer(code.value); } catch (ex) { err.textContent = friendlyError(ex); return false; }
      } }],
    });
  };
  choose();
}

function openServerMenu(s, anchor) {
  const sid = s.id;
  const owner = isOwner(sid);
  const anyAdmin = can(sid, P.MANAGE_SERVER) || can(sid, P.MANAGE_ROLES) || can(sid, P.KICK) || can(sid, P.BAN) || can(sid, P.TIMEOUT) || can(sid, P.CREATE_INVITE) || can(sid, P.MANAGE_EXPRESSIONS) || isModerator(sid);
  openPopover(anchor, menu([
    can(sid, P.CREATE_INVITE) && { label: 'Inviter des amis', icon: 'users', onClick: () => openInvite(s) },
    S.v15 && { label: 'Évènements', icon: 'calendar', onClick: () => openEvents(sid) },
    S.v18 && s.onboarding && s.onboarding.on && { label: 'Règles et rôles', icon: 'shield', onClick: () => openOnboarding(sid, true) },
    { label: 'Marquer comme lu', icon: 'check', onClick: () => markServerRead(sid) },
    { label: 'Notifications', icon: 'bell', onClick: () => openNotifSettings({ id: sid, name: s.name, server: true }) },
    { label: anyAdmin ? 'Paramètres du serveur' : 'Membres du serveur', icon: 'settings', onClick: () => openServerSettings(s) },
    isModerator(sid) && { label: 'Modération', icon: 'shield', onClick: () => openServerSettings(s, 'moderation') },
    isModerator(sid) && { label: 'Journal de modération', icon: 'history', onClick: () => openServerSettings(s, 'modlog') },
    can(sid, P.MANAGE_EXPRESSIONS) && { label: 'Émojis et stickers', icon: 'smile', onClick: () => openServerSettings(s, 'emojis') },
    (can(sid, P.WEBHOOKS) || can(sid, P.MANAGE_SERVER)) && S.v15 && { label: 'Webhooks et bots', icon: 'link', onClick: () => openServerSettings(s, 'bots') },
    can(sid, P.MANAGE_CHANNELS) && { label: 'Créer un salon', icon: 'plus', onClick: () => openChannelEditor(sid, null, 'text') },
    can(sid, P.MANAGE_CHANNELS) && { label: 'Créer une catégorie', icon: 'plus', onClick: () => openCreateCategory(sid) },
    '-',
    { label: 'Modifier mon profil de serveur', icon: 'edit', onClick: () => openServerProfile(sid) },
    '-',
    !owner && { label: 'Quitter le serveur', icon: 'logout', danger: true, onClick: async () => {
      if (await confirmModal(`Quitter « ${s.name} »`, 'Tu ne pourras revenir qu\'avec une nouvelle invitation.', 'Quitter', true)) leaveServer(s);
    } },
    owner && { label: 'Supprimer le serveur', icon: 'trash', danger: true, onClick: async () => {
      if (await confirmModal(`Supprimer « ${s.name} »`, 'Tous les salons et messages seront définitivement supprimés.', 'Supprimer', true)) deleteServer(s);
    } },
  ]), { side: 'bottom' });
}

/* Carte d'aperçu d'un serveur (bannière, icône, nom, description, membres) */
function invitePreviewCard(d) {
  const banner = h('div', { class: 'ip-banner' });
  if (d.banner_url) banner.style.backgroundImage = `url("${d.banner_url}")`;
  else banner.style.background = d.banner_color || 'linear-gradient(135deg, #5b3df5, #9a80ff)';
  return h('div', { class: 'invite-preview' }, banner,
    h('div', { class: 'ip-body' }, serverIconEl({ name: d.name, icon_url: d.icon_url }, 56),
      h('div', { style: { minWidth: 0 } }, h('strong', { class: 'ellipsis', style: { display: 'block' } }, d.name),
        h('small', { class: 'muted' }, `${d.members} membre${d.members > 1 ? 's' : ''}`, d.member ? ' · tu en fais déjà partie' : ''))),
    d.description ? h('p', { class: 'ip-desc' }, d.description) : null);
}

function openInvite(s) {
  const sid = s.id;
  const codeEl = h('input', { class: 'input code', value: s.invite_code, readonly: true });
  const copy = h('button', { class: 'btn', type: 'button', onclick: () => { navigator.clipboard.writeText(codeEl.value); copy.textContent = 'Copié !'; setTimeout(() => { copy.textContent = 'Copier'; }, 1500); } }, 'Copier');
  const body = h('div', { class: 'stack' },
    invitePreviewCard({ ...s, members: (S.members.get(sid) || []).length || 1 }),
    h('p', { class: 'muted' }, 'Envoie ce code à tes amis. Dans Midcord, ils cliquent sur « + » puis « Rejoindre un serveur » : ils verront cet aperçu avant de rejoindre.'),
    h('div', { class: 'copy-row' }, codeEl, copy),
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
        const { data, error } = await sb.rpc('create_invite', { sid, hours: 24, max_uses: 1 });
        if (error) return toast(friendlyError(error), 'error');
        codeEl.value = data;
        navigator.clipboard.writeText(data).catch(() => {});
        toast('Invitation à usage unique (24 h) créée et copiée.', 'info');
      } }, 'Créer un code à usage unique'),
      can(sid, P.MANAGE_SERVER) || can(sid, P.CREATE_INVITE) ? h('button', { class: 'link-btn', type: 'button', onclick: () => { modalStack[modalStack.length - 1]?.(); openServerSettings(s, 'invites'); } }, 'Gérer les invitations') : null));
  openModal({ title: `Inviter des amis sur ${s.name}`, body, cls: 'small' });
}

/* Compatibilité : anciens noms */
function openCreateChannel(serverId, kind = 'text') { openChannelEditor(serverId, null, kind); }
function openEditChannel(c) { openChannelEditor(c.server_id, c); }

/* ------------------------------ Profils ------------------------------- */
function bannerStyle(p, uid) {
  if (p.banner_url) return { backgroundImage: `url("${p.banner_url}")`, backgroundSize: 'cover', backgroundPosition: 'center' };
  return { background: p.banner_color || colorFor(uid) };
}

function openProfileCard(userId, anchor) {
  const p = profile(userId);
  const f = friendship(userId);
  const isMe = userId === S.me.id;
  const sid = currentServerId();
  const s = sid ? serverById(sid) : null;
  const info = sid ? memberInfo(sid, userId) : null;
  const actions = h('div', { class: 'pc-actions' });
  if (!isMe) {
    actions.append(h('button', { class: 'btn small', onclick: () => { popoverClose?.(); openDm(userId); } }, icon('message', 16), 'Message'));
    if (!f) actions.append(h('button', { class: 'btn small ghost', onclick: async () => {
      try { await sendFriendRequest(p.username); toast("Demande d'ami envoyée !", 'info'); popoverClose?.(); } catch (ex) { toast(friendlyError(ex), 'error'); }
    } }, icon('users', 16), 'Ajouter'));
    else if (f.status === 'pending' && f.addressee === S.me.id) actions.append(h('button', { class: 'btn small green', onclick: () => { popoverClose?.(); acceptFriend(f); } }, 'Accepter la demande'));
  }
  actions.append(h('button', { class: 'btn small ghost', onclick: () => openFullProfile(userId) }, icon('users', 16), 'Voir le profil'));
  if (window.ednid && window.ednid.openLauncher && !LA.unavailable) {
    actions.append(h('button', { class: 'btn small ghost', title: 'Ouvrir son profil dans le launcher Ednid Factory', onclick: () => { popoverClose?.(); openLauncherLink('profile', userId); } }, 'Profil Ednid Factory'));
  }
  if (isMe) {
    actions.append(h('button', { class: 'btn small ghost', onclick: () => { popoverClose?.(); openSettings('profile'); } }, 'Modifier mon profil'));
    if (sid) actions.append(h('button', { class: 'btn small ghost', onclick: () => { popoverClose?.(); openServerProfile(sid); } }, 'Profil de serveur'));
  }
  const mod = [];
  if (sid && isModerator(sid)) mod.push(tip(h('button', { class: 'icon-btn', onclick: () => { popoverClose?.(); openModView(sid, userId); } }, icon('shield', 17)), 'Vue modération'));
  if (sid && info && outranks(sid, userId)) {
    if (can(sid, P.TIMEOUT)) mod.push(tip(h('button', { class: 'icon-btn', onclick: () => { popoverClose?.(); moderate('timeout', sid, userId); } }, icon('clock', 17)), timedOutUntil(sid, userId) ? 'Modifier l’exclusion' : 'Exclure temporairement'));
    if (can(sid, P.KICK)) mod.push(tip(h('button', { class: 'icon-btn', onclick: () => { popoverClose?.(); moderate('kick', sid, userId); } }, icon('logout', 17)), 'Expulser'));
    if (can(sid, P.BAN)) mod.push(tip(h('button', { class: 'icon-btn danger', onclick: () => { popoverClose?.(); moderate('ban', sid, userId); } }, icon('ban', 17)), 'Bannir'));
  }
  const roles = sid && info ? memberRolesSorted(sid, userId) : [];
  const nick = sid ? info?.nickname : null;
  const to = sid ? timedOutUntil(sid, userId) : null;
  const card = applyProfileTheme(h('div', { class: 'profile-card' },
    h('div', { class: 'pc-banner', style: bannerStyle(p, userId) }),
    h('div', { class: 'pc-avatar clickable', onclick: () => openFullProfile(userId), title: 'Voir le profil' }, avatarEl(userId, 80, { status: true, sid })),
    h('div', { class: 'pc-body' },
      applyNameStyle(h('h3', { class: 'clickable', onclick: () => openFullProfile(userId), title: 'Voir le profil' }, nick || nameOf(userId)), p.name_style),
      h('div', { class: 'muted' }, '@' + p.username, p.pronouns ? h('span', null, ' · ' + p.pronouns) : null),
      nick ? h('div', { class: 'muted small' }, 'Nom habituel : ' + nameOf(userId)) : null,
      p.status_text ? h('p', { class: 'pc-status' }, p.status_text) : null,
      launcherActivityCard(userId),
      to ? h('div', { class: 'timeout-tag block' }, icon('clock', 12), ` Exclu jusqu’à ${to.toLocaleString('fr-FR', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })}`) : null,
      p.bio ? [h('div', { class: 'pc-sep' }), h('div', { class: 'pc-label' }, 'À propos de moi'), h('div', { class: 'pc-bio', html: renderMarkdown(p.bio) })] : null,
      sid && info ? [h('div', { class: 'pc-sep' }),
        h('div', { class: 'pc-label' }, 'Membre depuis'),
        h('div', { class: 'small' }, `${new Date(info.joined_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })} sur ${s.name}`),
        h('div', { class: 'pc-label' }, roles.length ? 'Rôles' : 'Aucun rôle'),
        h('div', { class: 'role-chips' }, roles.map(r => h('span', { class: 'role-chip' }, h('span', { class: 'role-dot', style: { background: r.color || '#99aab5' } }), r.name)),
          can(sid, P.MANAGE_ROLES) ? tip(h('button', { class: 'role-chip add', onclick: e => openRoleMenu(sid, userId, e.currentTarget) }, icon('plus', 12)), 'Gérer les rôles') : null)] : null,
      h('div', { class: 'pc-sep' }),
      h('small', { class: 'muted' }, STATUS_LABEL[statusOf(userId)]),
      h('div', { class: 'row pc-foot' }, actions, mod.length ? h('div', { class: 'pc-mod' }, mod) : null))), p);
  openPopover(anchor, card, { side: anchor && anchor.closest('#members') ? 'left' : 'right' });
  if (anchor && anchor.closest('#members')) {
    const pop = card.closest('.popover');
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
  const range = h('input', { type: 'range', min: 0, max: 200, step: 5, value: cur });
  range.addEventListener('input', () => {
    const v = Number(range.value) / 100;
    val.textContent = range.value + ' %';
    settings.volumes[userId] = v;
    saveSettings();
    S.voice?.room.setUserVolume(userId, v);
  });
  openPopover(null, h('div', { class: 'menu vol-menu' }, h('strong', null, `Volume de ${nameOf(userId)}`), range, val), { x, y });
}

/* openEmojiPicker : voir expressions.js (émojis de serveur + super réactions) */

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
  let quality = settings.streamQuality === 'net' ? 'net' : 'fluide';
  let tab = 'screen';
  let answered = false;
  const grid = h('div', { class: 'screen-grid' });
  const tabs = h('div', { class: 'tabs-row' });
  const draw = () => {
    tabs.replaceChildren(
      h('button', { type: 'button', class: 'tab' + (tab === 'screen' ? ' active' : ''), onclick: () => { tab = 'screen'; draw(); } }, 'Écrans'),
      h('button', { type: 'button', class: 'tab' + (tab === 'window' ? ' active' : ''), onclick: () => { tab = 'window'; draw(); } }, 'Fenêtres'));
    hint.hidden = tab !== 'window';
    qualRow.replaceChildren(...[['fluide', 'Fluide', 'Jeux et vidéos · 720p 30 i/s'], ['net', 'Net', 'Texte et code · 1080p 15 i/s']].map(([k, label, desc]) =>
      h('button', { type: 'button', class: 'tab' + (quality === k ? ' active' : ''), title: desc, onclick: () => { quality = k; draw(); } }, label, h('small', { class: 'muted' }, ' · ' + desc))));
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
    if (ok && chosen) {
      settings.streamQuality = quality;
      saveSettings();
      if (S.voice?.room) S.voice.room.streamQuality = quality;
    }
    window.ednid?.screenPicked(ok && chosen ? { id: chosen.id, audio } : null);
    close();
  };
  const qualRow = h('div', { class: 'tabs-row' });
  const hint = h('p', { class: 'muted small' }, "Jeu en plein écran : partage plutôt l'écran entier, c'est plus stable que la fenêtre du jeu.");
  const audioBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: true, onchange: e => { audio = e.target.checked; } }), "Partager aussi le son de l'ordinateur");
  draw();
  const close = openModal({
    title: "Partager ton écran", cls: 'wide',
    body: h('div', { class: 'stack' }, tabs, grid, hint, h('label', null, 'Qualité'), qualRow, window.ednid?.isMac ? null : audioBox),
    onClose: () => { if (!answered) window.ednid?.screenPicked(null); },
    actions: [{ label: 'Annuler', kind: 'ghost', onClick: () => { finish(false); } }, { label: 'Partager', submit: true, onClick: () => { finish(true); } }],
  });
}

/* ------------------------------ Paramètres ---------------------------- */
function openSettings(startTab = 'profile') {
  let tab = startTab;
  let testStream = null;
  let testPipe = null;
  let testEcho = null;
  let testTimer = null;
  let camPreview = null;
  const nav = h('div', { class: 'set-nav' });
  const pane = h('div', { class: 'set-pane' });

  const stopTests = () => {
    clearInterval(testTimer);
    testStream?.getTracks().forEach(t => t.stop());
    testStream = null;
    testPipe?.close();
    testPipe = null;
    if (testEcho) { testEcho.srcObject = null; testEcho.remove(); testEcho = null; }
    camPreview?.getTracks().forEach(t => t.stop());
    camPreview = null;
  };

  const draw = () => {
    stopTests();
    const item = (id, label) => h('button', { type: 'button', class: 'set-item' + (tab === id ? ' active' : ''), onclick: () => {
      // Personnalisation pas enregistrée : on prévient avant de partir
      if (tab === 'customize' && typeof CZ !== 'undefined' && CZ.dirty && !confirm('Tu as des modifications de personnalisation non enregistrées. Les abandonner ?')) return;
      tab = id; draw();
    } }, label);
    nav.replaceChildren(
      h('div', { class: 'set-cat' }, 'Paramètres'),
      item('profile', 'Mon profil'), item('customize', 'Personnalisation'), item('account', 'Mon compte'), item('servers', 'Profils de serveur'),
      h('div', { class: 'set-cat sub' }, 'Appli'),
      item('voice', 'Voix et vidéo'), item('appearance', 'Apparence'), item('notif', 'Notifications'),
      h('div', { class: 'set-cat sub' }, 'Better Midcord'),
      item('better', 'Thèmes et plugins'),
      h('div', { class: 'menu-sep' }),
      h('button', { type: 'button', class: 'set-item danger', onclick: async () => { if (await confirmModal('Déconnexion', 'Te déconnecter de Midcord ?', 'Se déconnecter', true)) logout(); } }, 'Se déconnecter'),
      h('div', { class: 'set-version', id: 'set-version' }));
    window.ednid?.version().then(v => { const el = document.getElementById('set-version'); if (el) el.textContent = 'Midcord ' + v; });
    if (tab === 'profile') drawProfile();
    if (tab === 'customize') drawCustomizePane(pane, () => { tab = 'profile'; draw(); });
    if (tab === 'account') drawAccount();
    if (tab === 'servers') drawServerProfiles();
    if (tab === 'voice') drawVoice();
    if (tab === 'notif') drawNotif();
    if (tab === 'appearance') drawAppearancePane(pane);
    if (tab === 'better') drawBetterPane(pane);
  };

  /* Profil : avatar, bannière, couleur, nom, pronoms, statut, bio + aperçu en direct */
  const drawProfile = () => {
    const pic = imagePicker(S.me.avatar_url, 'Avatar');
    const banner = imagePicker(S.me.banner_url, 'Bannière', 'banner');
    let color = S.me.banner_color || colorFor(S.me.id);
    const colorIn = h('input', { type: 'color', value: color });
    const dname = h('input', { class: 'input', value: S.me.display_name || '', maxlength: 32 });
    const pronouns = h('input', { class: 'input', value: S.me.pronouns || '', maxlength: 40, placeholder: 'ex. il/lui, elle/elle, iel' });
    const status = h('input', { class: 'input', value: S.me.status_text || '', maxlength: 128, placeholder: 'ex. En train de jouer à mon jeu 🎮' });
    const bio = h('textarea', { class: 'input', rows: 4, maxlength: 190, placeholder: 'Parle un peu de toi… (mise en forme possible : **gras**, *italique*, liens)' });
    bio.value = S.me.bio || '';
    const count = h('small', { class: 'muted' });
    const err = formError();
    const ok = h('div', { class: 'form-info' });
    const preview = h('div', { class: 'profile-preview' });
    const drawPreview = () => {
      count.textContent = `${bio.value.length}/190`;
      const fake = { ...S.me, display_name: dname.value || S.me.username, pronouns: pronouns.value, status_text: status.value, bio: bio.value, banner_color: color,
        banner_url: banner.removed ? null : (banner.file ? URL.createObjectURL(banner.file) : S.me.banner_url) };
      const avatarUrl = pic.file ? URL.createObjectURL(pic.file) : S.me.avatar_url;
      const av = h('div', { class: 'avatar', style: { width: '80px', height: '80px', background: avatarUrl ? '' : colorFor(S.me.id) } },
        avatarUrl ? h('img', { src: avatarUrl }) : h('span', { style: { fontSize: '32px' } }, initials(fake.display_name)));
      applyDecoration(av, fake.avatar_decoration, 80, fake.custom_frame);
      preview.replaceChildren(applyProfileTheme(h('div', { class: 'profile-card' },
        h('div', { class: 'pc-banner', style: bannerStyle(fake, S.me.id) }),
        h('div', { class: 'pc-avatar' }, av),
        h('div', { class: 'pc-body' },
          applyNameStyle(h('h3', null, fake.display_name), fake.name_style), h('div', { class: 'muted' }, '@' + S.me.username, fake.pronouns ? ' · ' + fake.pronouns : ''),
          fake.status_text ? h('p', { class: 'pc-status' }, fake.status_text) : null,
          fake.bio ? [h('div', { class: 'pc-sep' }), h('div', { class: 'pc-label' }, 'À propos de moi'), h('div', { class: 'pc-bio', html: renderMarkdown(fake.bio) })] : null)), fake),
        S.v16 ? h('div', { class: 'np-preview' }, h('div', { class: 'pc-label' }, 'Dans la liste des MP de tes amis'),
          applyNameplateBgRow(h('div', { class: 'side-item dm' }, (() => { const a = av.cloneNode(true); a.style.width = a.style.height = '32px'; a.style.setProperty('--deco-size', '32px'); a.append(h('i', { class: 'status-dot ' + statusOf(S.me.id) })); return a; })(),
            h('div', { class: 'dm-text' }, applyNameStyle(h('span', { class: 'ellipsis' }, fake.display_name), fake.name_style), fake.status_text ? h('small', { class: 'ellipsis' }, fake.status_text) : null)), nameplateBgOf(fake))) : null);
    };
    for (const el of [dname, pronouns, status, bio]) el.addEventListener('input', drawPreview);
    colorIn.addEventListener('input', () => { color = colorIn.value; drawPreview(); });
    // seulement tant que l'onglet « Mon profil » est affiché (le panneau sert aussi aux autres onglets)
    const onPane = () => { if (tab === 'profile' && preview.isConnected) drawPreview(); };
    pane.addEventListener('change', onPane);
    pane.addEventListener('click', () => setTimeout(onPane, 0));
    pane.replaceChildren(
      h('h2', null, 'Mon profil'),
      h('div', { class: 'profile-edit' },
        h('div', { class: 'stack grow' },
          h('div', { class: 'row', style: { alignItems: 'flex-start', gap: '20px' } },
            h('div', { class: 'stack' }, h('label', null, 'Avatar'), pic.el),
            h('div', { class: 'stack grow' }, h('label', null, 'Bannière'), banner.el,
              h('div', { class: 'row' }, h('label', null, 'Couleur de bannière (sans image)'), colorIn))),
          h('label', null, "Nom d'affichage"), dname,
          h('label', null, 'Pronoms'), pronouns,
          h('label', null, 'Statut personnalisé'), status,
          h('div', { class: 'row' }, h('label', { class: 'grow' }, 'À propos de moi'), count), bio,
          // Cadres, nameplates, style du nom : page à part (renderer/customize.js)
          h('button', { type: 'button', class: 'cz-link', onclick: () => { tab = 'customize'; draw(); } },
            h('span', { class: 'cz-link-ico' }, icon('sparkles', 20)),
            h('span', { class: 'grow' }, h('strong', null, 'Personnalisation'), h('small', null, 'Cadre d’avatar, nameplate, couleur et police du nom, thème de profil')),
            icon('chevron', 16)),
          err, ok,
          h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
            err.textContent = ''; ok.textContent = '';
            try {
              const patch = {
                display_name: dname.value.trim() || S.me.username,
                pronouns: pronouns.value.trim(),
                status_text: status.value.trim(),
                bio: bio.value.trim(),
                banner_color: color,
              };
              if (pic.file) patch.avatar_url = (await uploadFile(pic.file)).url;
              if (banner.file) patch.banner_url = (await uploadFile(banner.file)).url;
              else if (banner.removed) patch.banner_url = null;
              await updateProfile(patch);
              ok.textContent = 'Profil enregistré.';
            } catch (ex) { err.textContent = friendlyError(ex); }
          } }, 'Enregistrer'))),
        h('div', { class: 'stack' }, h('label', null, 'Aperçu'), preview)));
    drawPreview();
  };

  /* Compte : nom d'utilisateur, e-mail, mot de passe */
  const drawAccount = async () => {
    const { data: { user } } = await sb.auth.getUser().catch(() => ({ data: { user: null } }));
    const email = user?.email || '';
    const uname = h('input', { class: 'input', value: S.me.username, maxlength: 32 });
    const unameMsg = h('div', { class: 'form-error' });
    const mail = h('input', { class: 'input', type: 'email', value: email });
    const mailMsg = h('div', { class: 'form-error' });
    const cur = h('input', { class: 'input', type: 'password', placeholder: 'Mot de passe actuel', autocomplete: 'current-password' });
    const p1 = h('input', { class: 'input', type: 'password', placeholder: 'Nouveau mot de passe (6 caractères minimum)', autocomplete: 'new-password' });
    const p2 = h('input', { class: 'input', type: 'password', placeholder: 'Confirme le nouveau mot de passe', autocomplete: 'new-password' });
    const passMsg = h('div', { class: 'form-error' });
    const okMsg = (el, text) => { el.className = 'form-info'; el.textContent = text; };
    const errMsg = (el, text) => { el.className = 'form-error'; el.textContent = text; };
    if (tab !== 'account') return;
    pane.replaceChildren(
      h('h2', null, 'Mon compte'),
      h('div', { class: 'cred-block' },
        h('h3', null, "Nom d'utilisateur"),
        h('p', { class: 'muted small' }, 'C’est le nom que tes amis utilisent pour t’ajouter. 2 à 32 caractères : lettres, chiffres, _ et .'),
        h('div', { class: 'copy-row' }, uname, h('button', { class: 'btn', type: 'button', onclick: async () => {
          const v = uname.value.trim();
          if (v === S.me.username) return;
          if (!/^[a-zA-Z0-9_.]{2,32}$/.test(v)) return errMsg(unameMsg, "Nom d'utilisateur invalide.");
          const { data: free } = await sb.rpc('username_available', { name: v });
          if (!free && v.toLowerCase() !== S.me.username.toLowerCase()) return errMsg(unameMsg, 'Ce nom est déjà pris.');
          try { await updateProfile({ username: v }); okMsg(unameMsg, "Nom d'utilisateur changé."); } catch (ex) { errMsg(unameMsg, friendlyError(ex)); }
        } }, 'Changer')), unameMsg),
      h('div', { class: 'cred-block' },
        h('h3', null, 'Adresse e-mail'),
        h('p', { class: 'muted small' }, 'Sert à te connecter. Un lien de confirmation peut être envoyé à la nouvelle adresse.'),
        h('div', { class: 'copy-row' }, mail, h('button', { class: 'btn', type: 'button', onclick: async () => {
          const v = mail.value.trim();
          if (!v || v === email) return;
          const { error } = await sb.auth.updateUser({ email: v });
          if (error) return errMsg(mailMsg, friendlyError(error));
          okMsg(mailMsg, 'Demande envoyée. Si un e-mail de confirmation arrive, ouvre le lien pour valider la nouvelle adresse.');
        } }, 'Changer')), mailMsg),
      h('div', { class: 'cred-block' },
        h('h3', null, 'Mot de passe'),
        h('div', { class: 'stack' }, cur, p1, p2,
          h('div', null, h('button', { class: 'btn', type: 'button', onclick: async () => {
            if (p1.value.length < 6) return errMsg(passMsg, 'Le mot de passe doit faire au moins 6 caractères.');
            if (p1.value !== p2.value) return errMsg(passMsg, 'Les deux mots de passe ne sont pas identiques.');
            const check = await sb.auth.signInWithPassword({ email, password: cur.value });
            if (check.error) return errMsg(passMsg, 'Mot de passe actuel incorrect.');
            const { error } = await sb.auth.updateUser({ password: p1.value });
            if (error) return errMsg(passMsg, friendlyError(error));
            cur.value = p1.value = p2.value = '';
            okMsg(passMsg, 'Mot de passe changé.');
          } }, 'Changer le mot de passe')), passMsg)));
  };

  /* Profils de serveur : pseudo et avatar propres à chaque serveur */
  const drawServerProfiles = () => {
    pane.replaceChildren(h('h2', null, 'Profils de serveur'),
      h('p', { class: 'muted small' }, 'Choisis un pseudo et un avatar différents sur chaque serveur. Les autres serveurs gardent ton profil habituel.'),
      S.servers.length ? h('div', { class: 'server-profile-list' }, S.servers.map(srv => h('button', { type: 'button', class: 'server-profile-row', onclick: async () => { await loadMembers(srv.id); openServerProfile(srv.id); } },
        serverIconEl(srv, 36), h('span', { class: 'grow ellipsis' }, srv.name),
        memberInfo(srv.id, S.me.id)?.nickname ? h('span', { class: 'muted small' }, memberInfo(srv.id, S.me.id).nickname) : null,
        icon('edit', 16))))
        : h('p', { class: 'muted' }, 'Tu ne fais partie d’aucun serveur pour l’instant.'));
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
  // Volume général des voix des autres (0 à 200 %)
  const outputVolumeRow = () => {
    const cur = Math.round((settings.outputVolume ?? 1) * 100);
    const val = h('span', { class: 'muted' }, cur + ' %');
    const range = h('input', { type: 'range', min: 0, max: 200, step: 5, value: cur, style: { flex: 1 } });
    range.addEventListener('input', () => {
      settings.outputVolume = Number(range.value) / 100;
      val.textContent = range.value + ' %';
      saveSettings();
      S.voice?.room.setOutputVolume(settings.outputVolume);
    });
    return h('div', { class: 'stack' }, h('label', null, 'Volume des autres (tout le monde)'),
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '12px' } }, range, val));
  };
  const toggle = (label, desc, key, after) => h('label', { class: 'toggle-row' },
    h('div', null, h('strong', null, label), desc ? h('small', null, desc) : null),
    h('input', { type: 'checkbox', class: 'switch', checked: !!settings[key], onchange: e => { settings[key] = e.target.checked; saveSettings(); after?.(); } }));

  const applyAudio = () => { if (S.voice && !S.voice.connecting) S.voice.room.setAudioConstraints(audioConstraints(), denoiseOptions()); startTest(); };
  const meterBar = h('div', { class: 'meter' }, h('div', { class: 'meter-fill' }));
  const startTest = async () => {
    clearInterval(testTimer);
    testStream?.getTracks().forEach(t => t.stop());
    testPipe?.close();
    try {
      testStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints() });
      // La barre (et l'écoute) montrent le son après la suppression de bruit, comme les autres l'entendent
      testPipe = await createMicPipeline(testStream, denoiseOptions());
      if (testEcho) testEcho.srcObject = testPipe.stream;
      const ctx = Sounds.context();
      const an = ctx.createAnalyser();
      an.fftSize = 512;
      ctx.createMediaStreamSource(testPipe.stream).connect(an);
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

  // Suppression de bruit Midcord : interrupteur, intensité en direct, écoute de soi
  const denoiseBlock = () => {
    const cur = Math.round((settings.denoiseStrength ?? 0.5) * 100);
    const val = h('span', { class: 'muted' }, cur + ' %');
    const range = h('input', { type: 'range', min: 0, max: 100, step: 5, value: cur, style: { flex: 1 }, disabled: !settings.denoise });
    range.addEventListener('input', () => {
      settings.denoiseStrength = Number(range.value) / 100;
      val.textContent = range.value + ' %';
      saveSettings();
      testPipe?.setStrength(settings.denoiseStrength);
      S.voice?.room?.setDenoiseStrength?.(settings.denoiseStrength);
    });
    const listen = h('button', { class: 'btn ghost small', type: 'button', onclick: () => {
      if (testEcho) { testEcho.srcObject = null; testEcho.remove(); testEcho = null; listen.textContent = 'M’écouter'; return; }
      testEcho = new Audio();
      if (settings.speakerId && testEcho.setSinkId) testEcho.setSinkId(settings.speakerId).catch(() => {});
      testEcho.srcObject = testPipe ? testPipe.stream : testStream;
      document.body.append(testEcho);
      testEcho.play().catch(() => {});
      listen.textContent = 'Arrêter l’écoute';
    } }, 'M’écouter');
    return h('div', { class: 'denoise-box' },
      h('label', { class: 'toggle-row' },
        h('div', null, h('strong', null, icon('sparkles', 14), ' Suppression de bruit avancée'),
          h('small', null, 'Retire le bruit de fond constant (ventilateur, PC, clim, souffle) et coupe le micro entre tes phrases (clavier, souris). Tout est calculé sur ton PC.')),
        h('input', { type: 'checkbox', class: 'switch', checked: !!settings.denoise, onchange: e => {
          settings.denoise = e.target.checked; saveSettings(); range.disabled = !settings.denoise; applyAudio();
        } })),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Intensité'), range, val),
      h('div', { class: 'row' }, listen, h('span', { class: 'muted small' }, 'Mets un casque pour t’écouter sans écho : tu entends ce que les autres entendent.')));
  };

  const drawVoice = async () => {
    const gmWrap = h('div');
    const drawGm = () => gmWrap.replaceChildren(gameModeSettingsBlock(drawGm));
    drawGm();
    const pttWrap = h('div');
    const drawPtt = () => pttWrap.replaceChildren(pttSettingsBlock(drawPtt));
    drawPtt();
    const sbVolVal = h('span', { class: 'muted small' }, Math.round((settings.soundboardVolume ?? 0.7) * 100) + ' %');
    const sbVol = h('input', { type: 'range', min: 0, max: 1, step: 0.05, value: settings.soundboardVolume ?? 0.7, style: { flex: 1 } });
    sbVol.addEventListener('input', () => { settings.soundboardVolume = Number(sbVol.value); sbVolVal.textContent = Math.round(sbVol.value * 100) + ' %'; saveSettings(); });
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
      outputVolumeRow(),
      h('label', null, 'Test du micro — parle pour voir la barre bouger'), meterBar,
      h('h3', null, 'Mode jeu'),
      gmWrap,
      h('h3', null, 'Mode d’entrée'),
      pttWrap,
      h('h3', null, 'Traitement de la voix'),
      denoiseBlock(),
      toggle('Suppression du bruit du navigateur', 'Filtre de base de Chromium, en plus de celui de Midcord', 'noiseSuppression', applyAudio),
      toggle("Annulation de l'écho", "Évite que les autres s'entendent dans tes haut-parleurs", 'echoCancellation', applyAudio),
      toggle('Gain automatique', 'Ajuste le volume de ton micro tout seul', 'autoGain', applyAudio),
      h('h3', null, 'Soundboard'),
      toggle('Entendre la soundboard', 'Les sons que les autres jouent dans le salon vocal', 'soundboard'),
      h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Volume des sons'), sbVol, sbVolVal),
      h('h3', null, 'Vidéo'),
      h('div', { class: 'stack' }, h('label', null, 'Caméra'), select('videoinput', settings.camId, v => { settings.camId = v; saveSettings(); }, devices)),
      camBox, h('div', null, camBtn),
      h('p', { class: 'muted small' }, 'Raccourcis : Ctrl+Maj+M couper le micro, Ctrl+Maj+D sourdine. Clic droit sur quelqu\'un (salon vocal, appel, liste des membres) : profil, volume jusqu\'à 200 %, le rendre muet pour toi, modération.'));
    startTest();
  };

  const drawNotif = () => {
    pane.replaceChildren(
      h('h2', null, 'Notifications'),
      toggle('Notifications sur le bureau', 'Messages privés, mentions @toi et appels', 'notifications', () => {
        if (settings.notifications && 'Notification' in window && Notification.permission !== 'granted') Notification.requestPermission();
      }),
      toggle('Sons', 'Messages, arrivées et départs en vocal, sonnerie', 'sounds'),
      toggle('Aperçus des liens', 'Vidéos YouTube, tweets et articles affichés sous les messages', 'linkPreviews', () => refreshMessages()),
      h('p', { class: 'muted small' }, 'Par serveur ou par salon (muet, seulement les @mentions…) : clic droit sur un serveur ou un salon, ou le bouton cloche en haut d’un salon.'),
      h('p', { class: 'muted small' }, 'En mode « Ne pas déranger », aucune notification ni sonnerie.'));
  };

  draw();
  openModal({ cls: 'settings', body: h('div', { class: 'settings-wrap' }, nav, pane), onClose: stopTests });
}
