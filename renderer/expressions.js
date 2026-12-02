'use strict';
/* =====================================================================
 *  Midcord — personnalisation incluse pour tout le monde :
 *  émojis et stickers de serveur (utilisables partout), super réactions,
 *  profils personnalisés (thème, décoration d'avatar, style du nom)
 * ===================================================================== */

S.emojis = new Map();        // id -> émoji (de n'importe quel serveur déjà vu)
S.serverEmojis = new Map();  // serverId -> [émojis]
S.stickers = new Map();      // serverId -> [stickers]

const EMOJI_RE = /<(a?):([a-zA-Z0-9_]{2,32}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>/g;
const EMOJI_ONE = /^<(a?):([a-zA-Z0-9_]{2,32}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>$/;
const MAX_EXPRESSION_SIZE = 2 * 1024 * 1024;

/* ------------------------------ Chargement ---------------------------- */
async function loadExpressions(serverIds) {
  S.serverEmojis.clear();
  S.stickers.clear();
  if (!serverIds.length) return;
  const [emo, st] = await Promise.all([
    sb.from('server_emojis').select('*').in('server_id', serverIds).order('name'),
    sb.from('server_stickers').select('*').in('server_id', serverIds).order('created_at'),
  ]);
  for (const e of emo.data || []) {
    S.emojis.set(e.id, e);
    if (!S.serverEmojis.has(e.server_id)) S.serverEmojis.set(e.server_id, []);
    S.serverEmojis.get(e.server_id).push(e);
  }
  for (const s of st.data || []) {
    if (!S.stickers.has(s.server_id)) S.stickers.set(s.server_id, []);
    S.stickers.get(s.server_id).push(s);
  }
  if (typeof loadSounds === 'function') await loadSounds(serverIds).catch(() => {});
}
const reloadExpressionsSoon = debounce(async () => {
  await loadExpressions(S.servers.map(s => s.id));
  refreshMessages();
  window.dispatchEvent(new Event('expressions-changed'));
}, 300);

/* Émojis d'autres serveurs (dont on n'est pas membre) : récupérés à la demande */
const emojiWanted = new Set();
const emojiTried = new Set();
const fetchWantedEmojis = debounce(async () => {
  const ids = [...emojiWanted];
  emojiWanted.clear();
  if (!ids.length) return;
  const { data } = await sb.from('server_emojis').select('*').in('id', ids);
  for (const e of data || []) S.emojis.set(e.id, e);
  if (data && data.length) refreshMessages();
}, 60);
function wantEmoji(id) {
  if (emojiTried.has(id)) return;
  emojiTried.add(id);
  emojiWanted.add(id);
  fetchWantedEmojis();
}

/* ------------------------------ Affichage ----------------------------- */
function emojiToken(e) { return `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>`; }

/* Utilisé par renderMarkdown : <:nom:id> devient une image */
function customEmojiHtml(animated, name, id) {
  const e = S.emojis.get(id);
  if (!e) {
    if (sb) wantEmoji(id);
    return `<span class="cemoji-missing">:${esc(name)}:</span>`;
  }
  return `<img class="cemoji" src="${esc(e.url)}" alt=":${esc(e.name)}:" data-tip=":${esc(e.name)}:" draggable="false">`;
}

/* Une réaction ou un choix d'émoji : texte (unicode) ou image (émoji de serveur) */
function emojiNode(str) {
  const m = EMOJI_ONE.exec(str);
  if (!m) return h('span', { class: 'r-emoji' }, str);
  return h('span', { class: 'r-emoji', html: customEmojiHtml(m[1], m[2], m[3]) });
}
function emojiPlain(text) {
  return String(text || '').replace(/<a?:([a-zA-Z0-9_]{2,32}):[0-9a-f-]{36}>/g, ':$1:');
}
function emojiLabel(str) {
  const m = EMOJI_ONE.exec(str);
  return m ? `:${m[2]}:` : str;
}

/* Les :nom: tapés dans la zone de saisie deviennent des émojis de serveur à l'envoi
   (le serveur actuel d'abord, puis tous tes serveurs). Le code reste intact. */
function convertShortcodes(text, sid) {
  const find = name => {
    const low = name.toLowerCase();
    const order = [sid, ...S.servers.map(s => s.id).filter(x => x !== sid)].filter(Boolean);
    for (const id of order) {
      const e = (S.serverEmojis.get(id) || []).find(x => x.name.toLowerCase() === low);
      if (e) return e;
    }
    return null;
  };
  return String(text).split(/(```[\s\S]*?```|`[^`\n]+`)/g).map((part, i) => i % 2 ? part
    : part.replace(/(^|[^<a-zA-Z0-9_]):([a-zA-Z0-9_]{2,32}):(?![0-9a-f-]{36}>)/g, (m, pre, name) => {
      const e = find(name);
      return e ? pre + emojiToken(e) : m;
    })).join('');
}

/* ------------------------------ Sélecteur d'émojis -------------------- */
/* onPick(emoji, isSuper) ; Maj+clic pour en choisir plusieurs d'affilée */
function openEmojiPicker(anchor, onPick, { superToggle = false } = {}) {
  let isSuper = false;
  const sid = currentServerId();
  const search = h('input', { class: 'input emoji-search', placeholder: 'Rechercher un émoji' });
  const body = h('div', { class: 'emoji-body' });
  const pick = (value, ev) => { onPick(value, isSuper); if (!ev.shiftKey) popoverClose?.(); };
  const draw = () => {
    const q = search.value.trim().toLowerCase().replace(/:/g, '');
    const sections = [];
    const servers = [...S.servers].sort((a, b) => (a.id === sid ? -1 : b.id === sid ? 1 : 0));
    for (const s of servers) {
      const list = (S.serverEmojis.get(s.id) || []).filter(e => !q || e.name.toLowerCase().includes(q));
      if (!list.length) continue;
      sections.push(h('div', { class: 'emoji-sec' }, serverIconEl(s, 16), h('span', { class: 'ellipsis' }, s.name)),
        h('div', { class: 'emoji-grid custom' }, list.map(e => tip(h('button', { type: 'button', onclick: ev => pick(emojiToken(e), ev) },
          h('img', { src: e.url, alt: e.name, loading: 'lazy' })), ':' + e.name + ':'))));
    }
    if (!q) sections.push(h('div', { class: 'emoji-sec' }, h('span', null, 'Émojis')),
      h('div', { class: 'emoji-grid' }, EMOJIS.map(e => h('button', { type: 'button', onclick: ev => pick(e, ev) }, e))));
    if (!sections.length) sections.push(h('p', { class: 'muted small', style: { padding: '8px' } }, 'Aucun émoji ne correspond.'));
    body.replaceChildren(...sections);
  };
  search.addEventListener('input', draw);
  draw();
  const superBtn = superToggle ? h('label', { class: 'super-toggle' },
    h('input', { type: 'checkbox', onchange: e => { isSuper = e.target.checked; picker.classList.toggle('super', isSuper); } }),
    icon('sparkles', 16), 'Super réaction') : null;
  const picker = h('div', { class: 'emoji-picker' }, h('div', { class: 'emoji-top' }, search, superBtn), body,
    S.servers.some(s => can(s.id, P.MANAGE_EXPRESSIONS)) && !S.servers.some(s => (S.serverEmojis.get(s.id) || []).length)
      ? h('p', { class: 'muted small emoji-hint' }, 'Ajoute les émojis de ton serveur dans Paramètres du serveur → Émojis.') : null);
  openPopover(anchor, picker, { side: 'top' });
  setTimeout(() => search.focus(), 0);
}

/* ------------------------------ Stickers ------------------------------ */
function openStickerPicker(anchor, onPick) {
  const sid = currentServerId();
  const servers = [...S.servers].sort((a, b) => (a.id === sid ? -1 : b.id === sid ? 1 : 0)).filter(s => (S.stickers.get(s.id) || []).length);
  const content = servers.length ? servers.map(s => [
    h('div', { class: 'emoji-sec' }, serverIconEl(s, 16), h('span', { class: 'ellipsis' }, s.name)),
    h('div', { class: 'sticker-grid' }, S.stickers.get(s.id).map(st => tip(h('button', { type: 'button', onclick: () => { popoverClose?.(); onPick(st); } },
      h('img', { src: st.url, alt: st.name, loading: 'lazy' })), st.name)))])
    : h('p', { class: 'muted small', style: { padding: '10px', maxWidth: '260px' } }, 'Aucun sticker pour l’instant. Un membre avec « Gérer les émojis et stickers » peut en ajouter dans Paramètres du serveur → Stickers.');
  openPopover(anchor, h('div', { class: 'emoji-picker stickers' }, h('div', { class: 'emoji-body' }, content)), { side: 'top' });
}
function stickerEl(st) {
  return tip(h('img', { class: 'sticker', src: st.url, alt: st.name, draggable: 'false' }), st.name);
}

/* ------------------------------ Super réactions ----------------------- */
/* Petite explosion de l'émoji au-dessus du message */
function superBurst(messageId, emoji) {
  const el = document.querySelector(`.msg[data-id="${messageId}"]`);
  if (!el) return;
  const layer = h('div', { class: 'burst' });
  const r = el.getBoundingClientRect();
  layer.style.left = r.left + 60 + 'px';
  layer.style.top = r.top + r.height / 2 + 'px';
  for (let i = 0; i < 14; i++) {
    const a = (Math.PI * 2 * i) / 14 + Math.random() * 0.4;
    const d = 60 + Math.random() * 90;
    const p = h('span', { class: 'burst-p' }, emojiNode(emoji));
    p.style.setProperty('--dx', Math.cos(a) * d + 'px');
    p.style.setProperty('--dy', Math.sin(a) * d - 30 + 'px');
    p.style.setProperty('--rot', (Math.random() * 120 - 60) + 'deg');
    p.style.animationDelay = Math.random() * 120 + 'ms';
    layer.append(p);
  }
  document.body.append(layer);
  setTimeout(() => layer.remove(), 1600);
}

/* ------------------------------ Profils personnalisés ----------------- */
const DECORATIONS = [
  ['', 'Aucune'], ['neon', 'Néon'], ['arcenciel', 'Arc-en-ciel'], ['flammes', 'Flammes'], ['givre', 'Givre'],
  ['or', 'Couronne d’or'], ['coeurs', 'Cœurs'], ['etoiles', 'Étoiles'], ['sakura', 'Sakura'],
  // Collection 2 : dessinées en SVG et animées (renderer/cosmetics.js)
  ...Object.entries(FRAMES_V2).map(([id, f]) => [id, f.label]),
];
const NAME_EFFECTS = [['', 'Aucun'], ['glow', 'Lueur'], ['shimmer', 'Scintillement'], ['pulse', 'Pulsation']];
const HEX = /^#[0-9a-fA-F]{6}$/;

function applyDecoration(el, deco, size, custom) {
  if (custom && validCustomUrl(custom) && size >= 20) {
    el.classList.add('deco', 'deco-v2', 'deco-custom');
    el.style.setProperty('--deco-size', size + 'px');
    el.append(h('i', { class: 'deco-art', style: { backgroundImage: `url("${custom}")` } }));
    return el;
  }
  if (!deco || !DECORATIONS.some(d => d[0] === deco) || size < 24) return el;
  el.classList.add('deco', 'deco-' + deco);
  el.style.setProperty('--deco-size', size + 'px');
  const art = frameBg(deco);
  if (art) { el.classList.add('deco-v2'); el.append(h('i', { class: 'deco-art', style: { backgroundImage: art } })); }
  return el;
}

/* Style du nom : une couleur, un dégradé, un effet. Sinon la couleur du rôle. */
function applyNameStyle(el, style, fallbackColor) {
  const st = style && typeof style === 'object' ? style : null;
  if (st && st.font && FONTS.some(f => f[0] === st.font)) el.style.fontFamily = fontStack(st.font);
  const c1 = st && HEX.test(st.c1 || '') ? st.c1 : null;
  if (!c1) {
    if (fallbackColor) el.style.color = fallbackColor;
    return el;
  }
  const c2 = HEX.test(st.c2 || '') ? st.c2 : null;
  el.classList.add('ns');
  el.style.setProperty('--ns1', c1);
  el.style.setProperty('--ns2', c2 || c1);
  if (c2) el.classList.add('ns-grad'); else el.style.color = c1;
  if (['glow', 'shimmer', 'pulse'].includes(st.fx)) el.classList.add('ns-' + st.fx);
  return el;
}
function styledName(uid, text, fallbackColor, attrs = {}) {
  return applyNameStyle(h('span', attrs, text), profile(uid).name_style, fallbackColor);
}

/* Thème de profil : fond de la carte en dégradé de deux couleurs */
function applyProfileTheme(card, p) {
  const t = Array.isArray(p.theme_colors) ? p.theme_colors.filter(c => HEX.test(c)) : [];
  if (!t.length) return card;
  card.classList.add('themed');
  card.style.setProperty('--t1', t[0]);
  card.style.setProperty('--t2', t[1] || t[0]);
  return card;
}

/* Bloc de réglages dans « Mon profil » */
function nitroProfileEditor(me, onChange) {
  const theme = Array.isArray(me.theme_colors) ? me.theme_colors : [];
  const st = me.name_style || {};
  const state = {
    themeOn: theme.length > 0,
    t1: theme[0] || '#5b3df5', t2: theme[1] || '#ff5fa2',
    deco: me.avatar_decoration || '',
    np: me.nameplate || '',
    cf: validCustomUrl(me.custom_frame) ? me.custom_frame : '', cfName: LS.get('cfName', ''),
    cp: validCustomUrl(me.custom_nameplate) ? me.custom_nameplate : '', cpName: LS.get('cpName', ''),
    nameOn: HEX.test(st.c1 || ''), c1: st.c1 || '#9a80ff', gradOn: HEX.test(st.c2 || ''), c2: st.c2 || '#ff5fa2', fx: st.fx || '',
  };
  const changed = () => { draw(); onChange(); };
  state.font = st.font || '';
  const el = h('div', { class: 'nitro-box' });
  const color = (key) => h('input', { type: 'color', value: state[key], oninput: e => { state[key] = e.target.value; onChange(); } });
  const sw = (key, label, desc) => h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, label), desc ? h('small', null, desc) : null),
    h('input', { type: 'checkbox', class: 'switch', checked: state[key], onchange: e => { state[key] = e.target.checked; changed(); } }));
  /* Ligne « Importer » (fichiers de l’appli Better Midcord) */
  const customRow = kind => {
    const key = kind === 'frame' ? 'cf' : 'cp', nameKey = kind === 'frame' ? 'cfName' : 'cpName';
    const url = state[key];
    const busy = state.busy === kind;
    const sample = kind === 'frame'
      ? (() => { const av = h('div', { class: 'avatar', style: { width: '40px', height: '40px', background: colorFor(me.id) } }, me.avatar_url ? h('img', { src: me.avatar_url }) : null, h('i', { class: 'status-dot online' })); return applyDecoration(av, null, 40, url); })()
      : applyNameplateBgRow(h('div', { class: 'np-sample' }, h('span', { class: 'ellipsis' }, state[nameKey] || 'Nameplate importée')), `url("${url}")`);
    return h('div', { class: 'custom-row' + (url ? ' active' : '') },
      url ? sample : h('div', { class: 'custom-ico' }, icon('upload', 18)),
      h('div', { class: 'grow' },
        h('strong', null, url ? (state[nameKey] || (kind === 'frame' ? 'Cadre importé' : 'Nameplate importée')) : (kind === 'frame' ? 'Ton propre cadre' : 'Ta propre nameplate')),
        h('small', null, url ? 'Importé depuis un fichier · visible par tout le monde' : `Un fichier ${kind === 'frame' ? '.mcframe' : '.mcplate'} créé avec l’appli Better Midcord (dans le launcher) ou reçu d’un ami.`)),
      url ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => { state[key] = ''; changed(); } }, 'Retirer') : null,
      h('button', { type: 'button', class: 'btn small', disabled: busy, onclick: async () => {
        state.busy = kind; draw();
        try {
          const r = await importCosmetic(kind);
          if (r) { state[key] = r.url; state[nameKey] = r.name + (r.author ? ' · ' + r.author : ''); LS.set(nameKey, state[nameKey]); toast('Importé : clique sur « Enregistrer » pour le garder.', 'info'); }
        } catch (ex) { toast(ex.message || String(ex), 'error'); }
        state.busy = null; changed();
      } }, busy ? 'Envoi…' : kind === 'frame' ? 'Importer un cadre' : 'Importer une nameplate'));
  };
  const draw = () => {
    el.replaceChildren(
      h('div', { class: 'nitro-title' }, icon('sparkles', 16), 'Personnalisation', h('span', { class: 'nitro-free' }, 'Offert')),
      sw('themeOn', 'Thème de profil', 'Ta carte de profil prend un dégradé de deux couleurs.'),
      state.themeOn ? h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Haut'), color('t1'), h('span', { class: 'muted small' }, 'Bas'), color('t2')) : null,
      h('label', null, 'Cadre d’avatar'),
      ...[['Collection 1', DECORATIONS.filter(([id]) => !id.startsWith('v2-'))], ['Collection 2 · animée', DECORATIONS.filter(([id]) => id.startsWith('v2-'))]].map(([title, list]) => [
        h('div', { class: 'deco-set' }, title),
        h('div', { class: 'deco-grid' }, list.map(([id, label]) => {
          const av = h('div', { class: 'avatar', style: { width: '40px', height: '40px', background: colorFor(me.id) } },
            me.avatar_url ? h('img', { src: me.avatar_url }) : h('span', { style: { fontSize: '15px' } }, initials(me.display_name || me.username)));
          av.append(h('i', { class: 'status-dot online' }));
          applyDecoration(av, id, 40);
          return tip(h('button', { type: 'button', class: 'deco-opt' + (state.deco === id && !state.cf ? ' active' : ''), onclick: () => { state.deco = id; state.cf = ''; changed(); } }, av), label);
        }))]),
      S.v17 ? customRow('frame') : null,
      S.v16 ? [
        h('label', null, 'Nameplate'),
        h('p', { class: 'muted small' }, 'Un décor derrière ton pseudo, que tes amis voient dans leur liste de MP, la liste des membres et ta barre du bas.'),
        ...[1, 2].map(set => [
          h('div', { class: 'deco-set' }, set === 1 ? 'Collection 1' : 'Collection 2 · animée'),
          h('div', { class: 'np-grid' }, (set === 1 ? [['', 'Aucune']] : []).concat(Object.entries(NAMEPLATES).filter(([, n]) => n.set === set).map(([id, n]) => [id, n.label])).map(([id, label]) =>
            h('button', { type: 'button', class: 'np-opt' + (state.np === id && !state.cp ? ' active' : ''), onclick: () => { state.np = id; state.cp = ''; changed(); } },
              applyNameplateId(h('div', { class: 'np-sample' }, h('span', { class: 'ellipsis' }, label)), id))))]),
        S.v17 ? customRow('plate') : null,
      ] : null,
      sw('nameOn', 'Style du nom', 'Couleur ou dégradé de ton nom dans les messages et les listes (remplace la couleur de rôle).'),
      !state.nameOn ? h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Police du pseudo'),
        h('select', { class: 'input', style: { width: 'auto' }, onchange: e => { state.font = e.target.value; onChange(); } },
          FONTS.map(([id, label, stack]) => h('option', { value: id, selected: state.font === id, style: { fontFamily: stack } }, label)))) : null,
      state.nameOn ? h('div', { class: 'stack' },
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Couleur'), color('c1'),
          h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: state.gradOn, onchange: e => { state.gradOn = e.target.checked; changed(); } }), 'Dégradé vers'),
          state.gradOn ? color('c2') : null),
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Police'),
          h('select', { class: 'input', style: { width: 'auto' }, onchange: e => { state.font = e.target.value; onChange(); } },
            FONTS.map(([id, label, stack]) => h('option', { value: id, selected: state.font === id, style: { fontFamily: stack } }, label)))),
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Effet'),
          h('select', { class: 'input', style: { width: 'auto' }, onchange: e => { state.fx = e.target.value; onChange(); } },
            NAME_EFFECTS.map(([id, label]) => h('option', { value: id, selected: state.fx === id }, label))))) : null,
      h('p', { class: 'muted small' }, 'Avatar et bannière animés : choisis un GIF puis « Garder l’original (animé) » au recadrage.'));
  };
  draw();
  return {
    el,
    value() {
      return {
        theme_colors: state.themeOn ? [state.t1, state.t2] : null,
        avatar_decoration: state.deco || null,
        ...(S.v16 ? { nameplate: state.np || null } : {}),
        ...(S.v17 ? { custom_frame: state.cf || null, custom_nameplate: state.cp || null } : {}),
        name_style: state.nameOn || state.font ? { c1: state.nameOn ? state.c1 : null, c2: state.nameOn && state.gradOn ? state.c2 : null, fx: state.nameOn ? state.fx || null : null, font: state.font || null } : null,
      };
    },
  };
}

/* ------------------------------ Gestion (paramètres du serveur) ------- */
function cleanName(raw, max = 32) {
  return String(raw || '').replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, max) || 'emoji';
}

function drawExpressionsTab(pane, sid, kind) {
  const isEmoji = kind === 'emojis';
  const list = (isEmoji ? S.serverEmojis.get(sid) : S.stickers.get(sid)) || [];
  const max = isEmoji ? 100 : 30;
  const table = isEmoji ? 'server_emojis' : 'server_stickers';
  const input = h('input', { type: 'file', accept: 'image/png,image/gif,image/webp,image/jpeg', multiple: isEmoji, hidden: true });
  const err = formError();
  input.addEventListener('change', async () => {
    const files = [...input.files];
    input.value = '';
    err.textContent = '';
    for (const f of files) {
      if (f.size > MAX_EXPRESSION_SIZE) { err.textContent = `« ${f.name} » dépasse 2 Mo.`; continue; }
      if (list.length >= max) { err.textContent = `${max} ${isEmoji ? 'émojis' : 'stickers'} maximum par serveur.`; break; }
      try {
        const up = await uploadFile(f);
        let name = isEmoji ? cleanName(f.name) : cleanName(f.name, 30).replace(/_/g, ' ');
        if (isEmoji) {
          const taken = new Set(list.map(e => e.name.toLowerCase()));
          let n = name, i = 2;
          while (taken.has(n.toLowerCase())) n = (name.slice(0, 29) + '_' + i++);
          name = n.length < 2 ? n + '_e' : n;
        } else if (name.length < 2) name = 'sticker';
        const row = { id: uuid(), server_id: sid, name, url: up.url, created_by: S.me.id };
        if (isEmoji) row.animated = f.type === 'image/gif';
        const { error } = await sb.from(table).insert(row);
        if (error) throw error;
        list.push(row);
      } catch (ex) { err.textContent = friendlyError(ex); }
    }
    await loadExpressions(S.servers.map(s => s.id));
    drawExpressionsTab(pane, sid, kind);
  });
  const rows = list.map(e => {
    const name = h('input', { class: 'input', value: e.name, maxlength: isEmoji ? 32 : 30 });
    name.addEventListener('change', async () => {
      const v = isEmoji ? cleanName(name.value) : name.value.trim().slice(0, 30);
      if (!v || v.length < 2) { name.value = e.name; return; }
      const { error } = await sb.from(table).update({ name: v }).eq('id', e.id);
      if (error) { name.value = e.name; return toast(friendlyError(error), 'error'); }
      e.name = v;
      name.value = v;
      reloadExpressionsSoon();
    });
    return h('div', { class: 'expr-row' },
      h('img', { class: isEmoji ? 'expr-emoji' : 'expr-sticker', src: e.url, alt: e.name }),
      isEmoji ? h('span', { class: 'muted' }, ':') : null, name, isEmoji ? h('span', { class: 'muted' }, ':') : null,
      h('span', { class: 'muted small grow ellipsis' }, e.created_by ? 'par ' + displayName(e.created_by, sid) : ''),
      tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
        if (!(await confirmModal('Supprimer', `Supprimer ${isEmoji ? 'l’émoji :' + e.name + ':' : 'le sticker « ' + e.name + ' »'} ?`, 'Supprimer', true))) return;
        const { error } = await sb.from(table).delete().eq('id', e.id);
        if (error) return toast(friendlyError(error), 'error');
        await loadExpressions(S.servers.map(s => s.id));
        drawExpressionsTab(pane, sid, kind);
      } }, icon('trash', 16)), 'Supprimer'));
  });
  ensureProfiles(list.map(e => e.created_by).filter(Boolean));
  pane.replaceChildren(
    h('h2', null, isEmoji ? 'Émojis' : 'Stickers'),
    h('p', { class: 'muted small' }, isEmoji
      ? 'Tous tes membres peuvent utiliser ces émojis partout : dans ce serveur, dans les autres et en messages privés, en message comme en réaction. Tape :nom: ou choisis-les dans le sélecteur. PNG, JPEG, WebP ou GIF animé, 2 Mo maximum.'
      : 'Les stickers s’envoient seuls, en grand, depuis le bouton sticker de la zone de saisie, dans n’importe quel salon ou message privé. PNG, WebP ou GIF animé, 2 Mo maximum.'),
    h('div', { class: 'row' }, h('button', { class: 'btn', type: 'button', onclick: () => input.click(), disabled: list.length >= max }, icon('plus', 16), isEmoji ? 'Ajouter des émojis' : 'Ajouter un sticker'),
      h('span', { class: 'muted small' }, `${list.length} / ${max}`), input),
    err,
    list.length ? h('div', { class: 'expr-list' }, rows) : h('p', { class: 'muted' }, isEmoji ? 'Aucun émoji pour l’instant.' : 'Aucun sticker pour l’instant.'));
}
