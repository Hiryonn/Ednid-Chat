'use strict';
/* =====================================================================
 *  Midcord — page « Personnalisation » (Paramètres)
 *
 *  Tout est inclus dans Midcord : cadres d'avatar, nameplates, style du nom,
 *  thème de profil, et ce que tu importes depuis Better Midcord. Aperçu en
 *  direct à gauche (carte de profil, message, liste des MP, membres), choix
 *  à droite, barre « modifications non enregistrées » en bas.
 * ===================================================================== */

const CZ = { dirty: false, tab: 'frames', filter: 'all' };

const THEME_PRESETS = [
  ['Aube', '#ff9a8b', '#7a5cff'], ['Océan', '#0f9bd7', '#123a6b'], ['Menthe', '#2fd6a5', '#1b4f5e'], ['Sakura', '#ffb3d1', '#7b3f8c'],
  ['Braise', '#ff6a3d', '#5c1a33'], ['Nuit', '#3a3f9e', '#0d0f24'], ['Citron', '#e8ff6b', '#2f8f5b'], ['Néon', '#3df5ff', '#b03dff'],
];
const NAME_PRESETS = [
  ['#9a80ff', null], ['#ff5fa2', null], ['#3dd6ff', null], ['#ffd166', null], ['#5be37d', null],
  ['#ff7a59', '#ffd166'], ['#7c5cff', '#ff5fa2'], ['#3df5ff', '#7c5cff'], ['#5be37d', '#3dd6ff'], ['#ffffff', '#9a80ff'],
];

function czInitial(me) {
  const theme = Array.isArray(me.theme_colors) ? me.theme_colors : [];
  const ns = me.name_style || {};
  return {
    themeOn: theme.length > 0, t1: theme[0] || '#7c5cff', t2: theme[1] || '#ff5fa2',
    deco: me.avatar_decoration || '',
    np: me.nameplate || '',
    cf: validCustomUrl(me.custom_frame) ? me.custom_frame : '', cfName: LS.get('cfName', ''),
    cp: validCustomUrl(me.custom_nameplate) ? me.custom_nameplate : '', cpName: LS.get('cpName', ''),
    nameMode: HEX.test(ns.c2 || '') ? 'grad' : HEX.test(ns.c1 || '') ? 'solid' : 'role',
    c1: ns.c1 || '#9a80ff', c2: ns.c2 || '#ff5fa2', fx: ns.fx || '', font: ns.font || '',
  };
}
function czValue(s) {
  const colored = s.nameMode !== 'role';
  return {
    theme_colors: s.themeOn ? [s.t1, s.t2] : null,
    avatar_decoration: s.deco || null,
    ...(S.v16 ? { nameplate: s.np || null } : {}),
    ...(S.v17 ? { custom_frame: s.cf || null, custom_nameplate: s.cp || null } : {}),
    name_style: colored || s.font ? { c1: colored ? s.c1 : null, c2: s.nameMode === 'grad' ? s.c2 : null, fx: colored ? s.fx || null : null, font: s.font || null } : null,
  };
}

function drawCustomizePane(pane, openProfileTab) {
  const me = S.me;
  let base = czInitial(me);
  let s = { ...base };
  const savedJSON = () => JSON.stringify(czValue(base));
  let saving = false;

  const avatarOf = (size, deco, custom) => {
    const av = h('div', { class: 'avatar', style: { width: size + 'px', height: size + 'px', background: me.avatar_url ? '' : colorFor(me.id) } },
      me.avatar_url ? h('img', { src: me.avatar_url }) : h('span', { style: { fontSize: Math.round(size * 0.4) + 'px' } }, initials(me.display_name || me.username)));
    av.append(h('i', { class: 'status-dot ' + (typeof statusOf === 'function' ? statusOf(me.id) : 'online') }));
    return applyDecoration(av, deco, size, custom);
  };
  const fakeProfile = () => ({ ...me, ...czValue(s) });
  const nameEl = (tag, text, attrs) => applyNameStyle(h(tag, attrs || null, text), czValue(s).name_style);

  /* ------------------------------ Aperçu ------------------------------ */
  const preview = h('div', { class: 'cz-preview' });
  const drawPreview = () => {
    const p = fakeProfile();
    const name = p.display_name || p.username;
    const card = applyProfileTheme(h('div', { class: 'profile-card' },
      h('div', { class: 'pc-banner', style: bannerStyle(p, me.id) }),
      h('div', { class: 'pc-avatar' }, avatarOf(80, p.avatar_decoration, p.custom_frame)),
      h('div', { class: 'pc-body' },
        nameEl('h3', name), h('div', { class: 'muted' }, '@' + me.username, p.pronouns ? ' · ' + p.pronouns : ''),
        p.status_text ? h('p', { class: 'pc-status' }, p.status_text) : null)), p);
    const msg = h('div', { class: 'cz-msg' }, avatarOf(40, p.avatar_decoration, p.custom_frame),
      h('div', null, h('div', null, nameEl('strong', name), h('small', { class: 'muted' }, ' Aujourd’hui à 17:50')), h('div', null, 'Ça vous dit une partie ce soir ? 🎮')));
    const row = cls => applyNameplateBgRow(h('div', { class: 'side-item ' + cls }, avatarOf(32, p.avatar_decoration, p.custom_frame),
      h('div', { class: 'dm-text' }, nameEl('span', name, { class: 'ellipsis' }), p.status_text ? h('small', { class: 'ellipsis' }, p.status_text) : null)), S.v16 ? nameplateBgOf(p) : null);
    preview.replaceChildren(
      h('div', { class: 'cz-plabel' }, 'Ta carte de profil'), card,
      h('div', { class: 'cz-plabel' }, 'Dans le chat'), h('div', { class: 'cz-pbox' }, msg),
      h('div', { class: 'cz-plabel' }, 'Liste des MP de tes amis'), h('div', { class: 'cz-pbox' }, row('dm')),
      h('div', { class: 'cz-plabel' }, 'Liste des membres'), h('div', { class: 'cz-pbox' }, row('member')));
  };

  /* ------------------------------ Choix ------------------------------ */
  const editor = h('div', { class: 'cz-editor' });
  const bar = h('div', { class: 'cz-savebar' });
  const changed = () => {
    CZ.dirty = JSON.stringify(czValue(s)) !== savedJSON();
    drawPreview(); drawEditor(); drawBar();
  };
  const softChanged = () => { CZ.dirty = JSON.stringify(czValue(s)) !== savedJSON(); drawPreview(); drawBar(); };

  const importCard = kind => {
    const busy = s.busy === kind;
    return h('button', { type: 'button', class: 'cz-card cz-import', disabled: busy, onclick: async () => {
      s.busy = kind; drawEditor();
      try {
        const r = await importCosmetic(kind);
        if (r) {
          const key = kind === 'frame' ? 'cf' : 'cp', nameKey = kind === 'frame' ? 'cfName' : 'cpName';
          s[key] = r.url; s[nameKey] = r.name + (r.author ? ' · ' + r.author : ''); LS.set(nameKey, s[nameKey]);
        }
      } catch (ex) { toast(ex.message || String(ex), 'error'); }
      s.busy = null; changed();
    } }, h('div', { class: 'cz-import-ico' }, icon(busy ? 'clock' : 'upload', 22)),
    h('strong', null, busy ? 'Envoi…' : kind === 'frame' ? 'Importer un cadre' : 'Importer une nameplate'),
    h('small', null, kind === 'frame' ? 'Fichier .mcframe' : 'Fichier .mcplate'));
  };
  const chips = (list, cur, set) => h('div', { class: 'cz-chips' }, list.map(([id, label]) =>
    h('button', { type: 'button', class: 'cz-chip' + (cur === id ? ' on' : ''), onclick: () => set(id) }, label)));

  const frames = () => {
    const classic = DECORATIONS.filter(([id]) => id && !id.startsWith('v2-'));
    const animated = DECORATIONS.filter(([id]) => id.startsWith('v2-'));
    const f = CZ.filter;
    const card = ([id, label], anim) => h('button', {
      type: 'button', class: 'cz-card' + (s.deco === id && !s.cf ? ' on' : ''),
      onclick: () => { s.deco = id; s.cf = ''; changed(); },
    }, h('div', { class: 'cz-thumb' }, avatarOf(56, id)), h('span', { class: 'cz-name' }, label), anim ? h('span', { class: 'cz-tag' }, 'Animé') : null);
    const items = [];
    if (f === 'all' || f === 'classic') items.push(card(['', 'Aucun']));
    if (f === 'all' || f === 'classic') items.push(...classic.map(d => card(d)));
    if (f === 'all' || f === 'anim') items.push(...animated.map(d => card(d, true)));
    if ((f === 'all' || f === 'mine') && S.v17) {
      if (s.cf) items.push(h('button', { type: 'button', class: 'cz-card on' }, h('div', { class: 'cz-thumb' }, avatarOf(56, null, s.cf)),
        h('span', { class: 'cz-name' }, s.cfName || 'Mon cadre'), h('span', { class: 'cz-tag mine' }, 'Importé'),
        h('span', { class: 'cz-x', title: 'Retirer', onclick: e => { e.stopPropagation(); s.cf = ''; changed(); } }, icon('x', 14))));
      items.push(importCard('frame'));
    }
    return [
      h('p', { class: 'cz-lead' }, 'Un cadre autour de ta photo, partout : messages, listes, vocal et carte de profil.'),
      chips([['all', 'Tous'], ['classic', 'Classiques'], ['anim', 'Animés'], ...(S.v17 ? [['mine', 'Les miens']] : [])], f, v => { CZ.filter = v; drawEditor(); }),
      h('div', { class: 'cz-grid' }, items)];
  };

  const plates = () => {
    if (!S.v16) return [h('p', { class: 'muted' }, 'Les nameplates arrivent dès que la base Supabase est à jour.')];
    const card = (id, label, anim) => h('button', { type: 'button', class: 'cz-card wide' + (s.np === id && !s.cp ? ' on' : ''), onclick: () => { s.np = id; s.cp = ''; changed(); } },
      applyNameplateId(h('div', { class: 'np-sample cz-np' }, avatarOf(28, s.deco, s.cf), nameEl('span', me.display_name || me.username, { class: 'ellipsis' })), id),
      h('span', { class: 'cz-name' }, label), anim ? h('span', { class: 'cz-tag' }, 'Animée') : null);
    const items = [card('', 'Aucune')];
    for (const [id, n] of Object.entries(NAMEPLATES)) items.push(card(id, n.label, n.set === 2));
    if (S.v17) {
      if (s.cp) items.push(h('button', { type: 'button', class: 'cz-card wide on' },
        applyNameplateBgRow(h('div', { class: 'np-sample cz-np' }, avatarOf(28, s.deco, s.cf), nameEl('span', me.display_name || me.username, { class: 'ellipsis' })), `url("${s.cp}")`),
        h('span', { class: 'cz-name' }, s.cpName || 'Ma nameplate'), h('span', { class: 'cz-tag mine' }, 'Importée'),
        h('span', { class: 'cz-x', title: 'Retirer', onclick: e => { e.stopPropagation(); s.cp = ''; changed(); } }, icon('x', 14))));
      items.push(importCard('plate'));
    }
    return [h('p', { class: 'cz-lead' }, 'Un décor derrière ton pseudo, que tes amis voient dans leur liste de MP, la liste des membres et ta barre du bas.'),
      h('div', { class: 'cz-grid wide' }, items)];
  };

  const nameTab = () => {
    const color = key => h('input', { type: 'color', class: 'cz-color', value: s[key], oninput: e => { s[key] = e.target.value; softChanged(); }, onchange: () => drawEditor() });
    const sample = (st, text) => applyNameStyle(h('span', { class: 'cz-sample' }, text || me.display_name || me.username), st);
    return [
      h('p', { class: 'cz-lead' }, 'La couleur, l’effet et la police de ton pseudo, vus par tout le monde (à la place de la couleur de ton rôle).'),
      h('div', { class: 'cz-section' }, h('strong', null, 'Couleur'),
        h('div', { class: 'cz-seg' }, [['role', 'Couleur du rôle'], ['solid', 'Unie'], ['grad', 'Dégradé']].map(([id, label]) =>
          h('button', { type: 'button', class: s.nameMode === id ? 'on' : '', onclick: () => { s.nameMode = id; changed(); } }, label))),
        s.nameMode !== 'role' ? h('div', { class: 'cz-swatches' },
          NAME_PRESETS.filter(([, b]) => (s.nameMode === 'grad') === !!b).map(([a, b]) => h('button', {
            type: 'button', class: 'cz-swatch' + (s.c1 === a && (!b || s.c2 === b) ? ' on' : ''),
            style: { background: b ? `linear-gradient(90deg, ${a}, ${b})` : a },
            onclick: () => { s.c1 = a; if (b) s.c2 = b; changed(); } })),
          h('span', { class: 'cz-sep' }), color('c1'), s.nameMode === 'grad' ? color('c2') : null) : null),
      s.nameMode !== 'role' ? h('div', { class: 'cz-section' }, h('strong', null, 'Effet'),
        h('div', { class: 'cz-fx' }, NAME_EFFECTS.map(([id, label]) => h('button', { type: 'button', class: 'cz-fxopt' + (s.fx === id ? ' on' : ''), onclick: () => { s.fx = id; changed(); } },
          sample({ c1: s.c1, c2: s.nameMode === 'grad' ? s.c2 : null, fx: id, font: s.font }), h('small', null, label))))) : null,
      h('div', { class: 'cz-section' }, h('strong', null, 'Police'),
        h('div', { class: 'cz-fonts' }, FONTS.map(([id, label]) => h('button', { type: 'button', class: 'cz-fontopt' + (s.font === id ? ' on' : ''), onclick: () => { s.font = id; changed(); } },
          sample({ ...(s.nameMode !== 'role' ? { c1: s.c1, c2: s.nameMode === 'grad' ? s.c2 : null } : {}), font: id }), h('small', null, label))))),
    ];
  };

  const themeTab = () => [
    h('p', { class: 'cz-lead' }, 'Le fond de ta carte de profil, quand quelqu’un clique sur ton nom.'),
    h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Thème de profil'), h('small', null, 'Un dégradé de deux couleurs à la place du fond habituel.')),
      h('input', { type: 'checkbox', class: 'switch', checked: s.themeOn, onchange: e => { s.themeOn = e.target.checked; changed(); } })),
    s.themeOn ? [
      h('div', { class: 'cz-themes' }, THEME_PRESETS.map(([label, a, b]) => h('button', {
        type: 'button', class: 'cz-theme' + (s.t1 === a && s.t2 === b ? ' on' : ''), onclick: () => { s.t1 = a; s.t2 = b; changed(); },
      }, h('i', { style: { background: `linear-gradient(160deg, ${a}, ${b})` } }), h('small', null, label)))),
      h('div', { class: 'cz-section' }, h('strong', null, 'Sur mesure'),
        h('div', { class: 'row' }, h('span', { class: 'muted small' }, 'Haut'),
          h('input', { type: 'color', class: 'cz-color', value: s.t1, oninput: e => { s.t1 = e.target.value; softChanged(); }, onchange: () => drawEditor() }),
          h('span', { class: 'muted small' }, 'Bas'),
          h('input', { type: 'color', class: 'cz-color', value: s.t2, oninput: e => { s.t2 = e.target.value; softChanged(); }, onchange: () => drawEditor() }))),
    ] : null,
    h('div', { class: 'cz-tipcard' }, icon('image', 18), h('div', null, h('strong', null, 'Avatar et bannière animés'),
      h('small', null, 'Dans Mon profil, choisis un GIF puis « Garder l’original (animé) » au recadrage.')),
    h('button', { type: 'button', class: 'btn small ghost', onclick: () => openProfileTab && openProfileTab() }, 'Mon profil')),
  ];

  const TABS = [['frames', 'Cadres', 'sparkles'], ['plates', 'Nameplates', 'sticker'], ['name', 'Nom', 'edit'], ['theme', 'Thème', 'palette']];
  const drawEditor = () => {
    editor.replaceChildren(
      h('div', { class: 'cz-tabs' }, TABS.map(([id, label, ic]) => h('button', { type: 'button', class: 'cz-tab' + (CZ.tab === id ? ' on' : ''), onclick: () => { CZ.tab = id; drawEditor(); } },
        icon(ic, 16), label))),
      h('div', { class: 'cz-panel' }, ({ frames, plates, name: nameTab, theme: themeTab })[CZ.tab]()),
      CZ.tab === 'frames' || CZ.tab === 'plates' ? h('div', { class: 'cz-tipcard' }, icon('sparkles', 18),
        h('div', null, h('strong', null, 'Crée les tiens'), h('small', null, 'L’appli Better Midcord (dans le launcher Ednid Factory) dessine des cadres et des nameplates sur mesure, à importer ici.'))) : null);
  };

  // Enregistrement : la requête a 20 s pour répondre, l'erreur exacte reste affichée dans la barre
  let saveError = '';
  const save = async () => {
    if (saving || !CZ.dirty) return;
    saving = true; saveError = ''; drawBar();
    try {
      const patch = czValue(s);
      const req = sb.from('profiles').update(patch).eq('id', S.me.id).select().single();
      const timeout = new Promise((_, no) => setTimeout(() => no(new Error('Le serveur ne répond pas (20 s). Vérifie ta connexion puis réessaie.')), 20000));
      const { data, error } = await Promise.race([req, timeout]);
      if (error) throw error;
      if (data) { S.me = data; S.profiles.set(data.id, data); }
      base = { ...s, busy: null };
      CZ.dirty = false;
      toast('Personnalisation enregistrée : tout le monde la voit.', 'info');
      try { renderAllSoft(); } catch (ex) { console.warn('Personnalisation : rafraîchissement', ex); }
    } catch (ex) {
      console.error('Personnalisation : enregistrement impossible', ex);
      saveError = friendlyError(ex) || String(ex && ex.message || ex);
    }
    saving = false; drawBar();
  };
  const drawBar = () => {
    bar.classList.toggle('show', CZ.dirty);
    bar.classList.toggle('error', !!saveError);
    bar.replaceChildren(
      h('span', { class: 'grow' }, saveError ? h('span', { class: 'cz-save-err' }, 'Pas enregistré : ' + saveError) : saving ? 'Enregistrement…' : 'Attention, tu as des modifications non enregistrées !'),
      h('button', { type: 'button', class: 'btn small ghost', disabled: saving, onclick: () => { saveError = ''; s = { ...base }; changed(); } }, 'Réinitialiser'),
      h('button', { type: 'button', class: 'btn small green', disabled: saving, onclick: save }, saving ? 'Enregistrement…' : saveError ? 'Réessayer' : 'Enregistrer'));
  };
  // Ctrl+S enregistre aussi (tant que la page est ouverte)
  const onKey = e => {
    if (!pane.isConnected || !pane.querySelector('.cz')) return document.removeEventListener('keydown', onKey, true);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
  };
  document.addEventListener('keydown', onKey, true);

  CZ.dirty = false;
  pane.replaceChildren(h('div', { class: 'cz' },
    h('div', { class: 'cz-hero' }, h('div', null, h('h2', null, 'Personnalisation'), h('p', null, 'Ton style sur Midcord, visible par tout le monde.'))),
    h('div', { class: 'cz-body' }, preview, editor), bar));
  drawPreview(); drawEditor(); drawBar();
}
