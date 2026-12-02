'use strict';
/* =====================================================================
 *  Midcord — polices : police et taille de l'appli (pour soi), import
 *  d'une police perso (.ttf, .otf, .woff, .woff2), police du pseudo
 *  (visible par tout le monde) ; menu clic droit sur les membres
 * ===================================================================== */

/* Polices présentes sur Windows 10 et 11 : tout le monde les voit pareil */
const FONTS = [
  ['', 'Par défaut', '"Segoe UI", "Inter", system-ui, sans-serif'],
  ['bahnschrift', 'Bahnschrift', 'Bahnschrift, "Segoe UI", sans-serif'],
  ['trebuchet', 'Trebuchet', '"Trebuchet MS", sans-serif'],
  ['verdana', 'Verdana', 'Verdana, sans-serif'],
  ['tahoma', 'Tahoma', 'Tahoma, sans-serif'],
  ['georgia', 'Georgia', 'Georgia, serif'],
  ['cambria', 'Cambria', 'Cambria, Georgia, serif'],
  ['palatino', 'Palatino', '"Palatino Linotype", "Book Antiqua", serif'],
  ['times', 'Times', '"Times New Roman", serif'],
  ['consolas', 'Consolas', 'Consolas, "Courier New", monospace'],
  ['courier', 'Courier', '"Courier New", monospace'],
  ['comic', 'Comic Sans', '"Comic Sans MS", "Comic Neue", cursive'],
  ['inkfree', 'Ink Free', '"Ink Free", "Segoe Print", cursive'],
  ['print', 'Segoe Print', '"Segoe Print", cursive'],
  ['script', 'Segoe Script', '"Segoe Script", cursive'],
  ['gabriola', 'Gabriola', 'Gabriola, serif'],
  ['impact', 'Impact', 'Impact, "Arial Black", sans-serif'],
  ['arialblack', 'Arial Black', '"Arial Black", sans-serif'],
];
const fontStack = id => (FONTS.find(f => f[0] === id) || FONTS[0])[2];
const CUSTOM_FONT_FAMILY = 'MidcordPerso';
const MAX_FONT_SIZE = 4 * 1024 * 1024;

let customFontLoaded = null;
async function loadCustomFont() {
  const data = LS.get('customFont', null);
  if (!data || !data.url) return false;
  if (customFontLoaded === data.url) return true;
  try {
    const face = new FontFace(CUSTOM_FONT_FAMILY, `url(${data.url})`);
    await face.load();
    document.fonts.add(face);
    customFontLoaded = data.url;
    return true;
  } catch (err) {
    console.warn('Police perso', err);
    return false;
  }
}

/* Applique la police et la taille choisies à toute l'appli */
async function applyAppFont() {
  const root = document.documentElement;
  let stack = fontStack(settings.font || '');
  if (settings.font === 'custom' && (await loadCustomFont())) stack = `"${CUSTOM_FONT_FAMILY}", ${FONTS[0][2]}`;
  root.style.setProperty('--app-font', stack);
  root.style.setProperty('--app-size', (Number(settings.fontSize) || 15) + 'px');
}
applyAppFont();

/* Onglet « Apparence » des paramètres */
function drawAppearancePane(pane) {
  const custom = LS.get('customFont', null);
  const sample = 'Salut ! Le vif renard brun saute 123';
  const pick = id => { settings.font = id; saveSettings(); applyAppFont(); drawAppearancePane(pane); };
  const card = (id, label, stack) => h('button', { type: 'button', class: 'font-card' + ((settings.font || '') === id ? ' active' : ''), onclick: () => pick(id) },
    h('strong', { style: { fontFamily: stack } }, label), h('span', { style: { fontFamily: stack } }, sample));
  const fileIn = h('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2,font/*', hidden: true });
  const err = formError();
  fileIn.addEventListener('change', async () => {
    const f = fileIn.files[0];
    fileIn.value = '';
    if (!f) return;
    if (f.size > MAX_FONT_SIZE) { err.textContent = 'Cette police dépasse 4 Mo.'; return; }
    const url = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
    try {
      const face = new FontFace('MidcordTest', `url(${url})`);
      await face.load();
    } catch {
      err.textContent = 'Ce fichier n’est pas une police lisible (.ttf, .otf, .woff ou .woff2).';
      return;
    }
    LS.set('customFont', { name: f.name.replace(/\.[^.]+$/, ''), url });
    if (LS.get('customFont', null)?.url !== url) { err.textContent = 'Pas assez de place pour enregistrer cette police. Essaie une version .woff2, plus légère.'; return; }
    customFontLoaded = null;
    pick('custom');
  });
  const size = Number(settings.fontSize) || 15;
  const sizeVal = h('span', { class: 'muted' }, size + ' px');
  const range = h('input', { type: 'range', min: 12, max: 20, step: 1, value: size, style: { flex: 1 } });
  range.addEventListener('input', () => {
    settings.fontSize = Number(range.value);
    sizeVal.textContent = range.value + ' px';
    saveSettings();
    applyAppFont();
  });
  pane.replaceChildren(
    h('h2', null, 'Apparence'),
    typeof launcherLookSection === 'function' ? launcherLookSection(() => drawAppearancePane(pane)) : null,
    h('label', null, 'Police de l’appli'),
    h('p', { class: 'muted small' }, 'Seulement pour toi : les autres gardent leur propre police. Pour changer la police de ton pseudo pour tout le monde, va dans Mon profil → Personnalisation.'),
    h('div', { class: 'font-grid' }, FONTS.map(([id, label, stack]) => card(id, label, stack)),
      custom ? card('custom', custom.name, `"${CUSTOM_FONT_FAMILY}", sans-serif`) : null),
    h('div', { class: 'row' },
      h('button', { class: 'btn ghost small', type: 'button', onclick: () => fileIn.click() }, icon('plus', 14), custom ? 'Remplacer ma police perso' : 'Importer une police (.ttf, .otf, .woff2)'),
      custom ? h('button', { class: 'link-btn small', type: 'button', onclick: () => {
        LS.set('customFont', null);
        customFontLoaded = null;
        if (settings.font === 'custom') settings.font = '';
        saveSettings();
        applyAppFont();
        drawAppearancePane(pane);
      } }, 'Retirer ma police perso') : null, fileIn),
    err,
    h('label', null, 'Taille du texte'),
    h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Aa'), range, h('span', { style: { fontSize: '20px' } }, 'Aa'), sizeVal),
    h('div', { class: 'font-preview' },
      h('div', { class: 'msg-head' }, h('span', { class: 'author' }, S.me.display_name || S.me.username), h('span', { class: 'time' }, 'Aujourd’hui')),
      h('div', { class: 'msg-content', html: renderMarkdown('Voici à quoi ressemblent tes messages, avec du **gras**, de l’*italique* et du `code`.') })));
  if (settings.font === 'custom') loadCustomFont();
}

/* ------------------------------ Menu clic droit sur un membre --------- */
function isLocalMuted(uid) { return !!(settings.localMutes || {})[uid]; }
function setLocalMute(uid, on) {
  settings.localMutes = settings.localMutes || {};
  if (on) settings.localMutes[uid] = true; else delete settings.localMutes[uid];
  saveSettings();
  S.voice?.room?.setLocalMute?.(uid, on);
  renderSidebarVoiceOnly();
  if (typeof renderStage === 'function') renderStage();
}

function openUserMenu(uid, x, y, sid) {
  const p = profile(uid);
  const me = uid === S.me.id;
  const room = S.voice && !S.voice.connecting ? S.voice.room : null;
  const inMyCall = room && room.participants().some(q => q.id === uid);
  const part = inMyCall ? room.participants().find(q => q.id === uid) : null;
  const item = (label, ic, fn, cls = '') => h('button', { class: 'menu-item ' + cls, onclick: () => { popoverClose?.(); fn(); } }, h('span', null, label), icon(ic, 16));
  const items = [
    h('div', { class: 'um-head' }, avatarEl(uid, 32, { status: true, sid }), h('div', { style: { minWidth: 0 } },
      styledName(uid, displayName(uid, sid), sid ? roleColor(sid, uid) : null, { class: 'ellipsis', style: { display: 'block', fontWeight: '700' } }),
      h('small', { class: 'muted' }, '@' + p.username))),
    h('div', { class: 'menu-sep' }),
    item('Voir le profil', 'users', () => openFullProfile(uid)),
    !me ? item('Envoyer un message', 'message', () => openDm(uid)) : null,
    item(`Copier @${p.username}`, 'copy', () => { navigator.clipboard.writeText('@' + p.username); toast('Copié.', 'info'); }),
  ];
  if (inMyCall && !me) {
    const cur = Math.round(((settings.volumes || {})[uid] ?? 1) * 100);
    const val = h('span', { class: 'muted small' }, cur + ' %');
    const range = h('input', { type: 'range', min: 0, max: 200, step: 5, value: cur });
    range.addEventListener('input', () => {
      const v = Number(range.value) / 100;
      val.textContent = range.value + ' %';
      settings.volumes[uid] = v;
      saveSettings();
      room.setUserVolume(uid, v);
    });
    const muted = isLocalMuted(uid);
    items.push(h('div', { class: 'menu-sep' }),
      h('div', { class: 'um-vol' }, h('div', { class: 'row' }, h('span', { class: 'small grow' }, 'Volume'), val), range),
      h('label', { class: 'menu-item um-check' }, h('span', null, 'Rendre muet pour moi'),
        h('input', { type: 'checkbox', checked: muted, onchange: e => setLocalMute(uid, e.target.checked) })),
      part && (part.live || part.screen) ? item(part.watched ? 'Arrêter de regarder le stream' : 'Regarder le stream', 'screen', () => watchStream(uid, !part.watched)) : null);
  }
  if (sid && !me && isModerator(sid)) {
    const rank = outranks(sid, uid);
    const inServer = !!memberInfo(sid, uid);
    items.push(h('div', { class: 'menu-sep' }),
      item('Vue modération', 'shield', () => openModView(sid, uid)),
      rank && inServer && can(sid, P.TIMEOUT) ? item(timedOutUntil(sid, uid) ? 'Modifier l’exclusion' : 'Exclure temporairement', 'clock', () => moderate('timeout', sid, uid)) : null,
      rank && inServer && can(sid, P.MANAGE_ROLES) ? h('button', { class: 'menu-item', onclick: e => openRoleMenu(sid, uid, e.currentTarget) }, h('span', null, 'Rôles'), icon('chevron', 16)) : null,
      rank && inServer && can(sid, P.KICK) ? item('Expulser', 'logout', () => moderate('kick', sid, uid), 'danger') : null,
      rank && can(sid, P.BAN) ? item('Bannir', 'ban', () => moderate('ban', sid, uid), 'danger') : null);
  }
  openPopover(null, h('div', { class: 'menu user-menu' }, items), { x, y });
}

/* Clic droit n'importe où sur un membre (salons vocaux, liste des membres, messages, appel) */
document.addEventListener('contextmenu', e => {
  const el = e.target.closest('[data-user]');
  if (!el || e.target.closest('input, textarea')) return;
  e.preventDefault();
  openUserMenu(el.dataset.user, e.clientX, e.clientY, el.dataset.sid || currentServerId());
});
