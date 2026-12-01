'use strict';
/* =====================================================================
 *  Better Midcord — thèmes, CSS perso et plugins (façon BetterDiscord,
 *  mais intégré : pas de mod à installer, rien contre les règles)
 *
 *  Fichiers (appli de bureau) : %APPDATA%\Ednid Chat\themes\*.theme.css
 *                                %APPDATA%\Ednid Chat\plugins\*.plugin.js
 *  Rechargés à chaud dès qu'un fichier change.
 *
 *  En-tête lu dans chaque fichier :
 *    /**
 *     * @name Mon thème
 *     * @description Ce qu'il fait
 *     * @author Moi
 *     * @version 1.0.0
 *     *\/
 *
 *  Un plugin exporte une classe ou un objet avec start() et stop()
 *  (et getSettingsPanel() pour un panneau de réglages) :
 *    module.exports = class {
 *      start() { Midcord.toast('Bonjour !'); }
 *      stop() {}
 *    };
 *  L'objet global « Midcord » est l'API (voir createApi plus bas).
 * ===================================================================== */

const BM = {
  hooks: { message: new Set(), messageDelete: new Set(), messageUpdate: new Set(), render: new Set(), navigate: new Set() },
  commands: new Map(),        // nom -> { name, description, run, owner }
  buttons: new Map(),         // id -> { id, icon, label, onClick, owner }
  running: new Map(),         // id du plugin -> { instance, disposers }
  files: { themes: [], plugins: [] },
  errors: new Map(),          // id du plugin -> message d'erreur
};
const bmDesktop = () => !!(window.ednid && window.ednid.bm);

/* ------------------------------ Fichiers ------------------------------ */
function parseMeta(text, file) {
  const head = /\/\*\*([\s\S]*?)\*\//.exec(text);
  const meta = { name: '', description: '', author: '', version: '' };
  if (head) for (const m of head[1].matchAll(/@(name|description|author|version)\s+([^\n]*)/g)) meta[m[1]] = m[2].replace(/\*\/?$/, '').trim();
  meta.name = meta.name || file.replace(/\.(theme\.css|plugin\.js)$/, '');
  return meta;
}

async function bmList(kind) {
  let list = [];
  if (bmDesktop()) {
    try { list = await window.ednid.bm.list(kind); } catch { list = []; }
  } else {
    list = LS.get('bm:' + kind, []);
  }
  return list.map(f => ({ ...f, id: 'file:' + f.file, meta: parseMeta(f.content, f.file) }));
}
async function bmSave(kind, file, content) {
  if (bmDesktop()) return window.ednid.bm.save(kind, file, content);
  const list = LS.get('bm:' + kind, []).filter(f => f.file !== file);
  list.push({ file, content });
  LS.set('bm:' + kind, list);
  return true;
}
async function bmDelete(kind, file) {
  if (bmDesktop()) return window.ednid.bm.remove(kind, file);
  LS.set('bm:' + kind, LS.get('bm:' + kind, []).filter(f => f.file !== file));
  return true;
}

/* ------------------------------ Thèmes et CSS perso ------------------- */
function setStyle(id, css) {
  let el = document.getElementById(id);
  if (!css) { el?.remove(); return; }
  if (!el) { el = h('style', { id }); document.head.append(el); }
  el.textContent = css;
}
const enabledMap = kind => (settings.bm = settings.bm || {}, settings.bm[kind] = settings.bm[kind] || {}, settings.bm[kind]);

function allThemes() {
  return [...BM_THEMES.map(t => ({ id: 'builtin:' + t.id, builtin: true, meta: t, content: t.css })), ...BM.files.themes];
}
function applyThemes() {
  for (const el of document.querySelectorAll('style[data-bm-theme]')) el.remove();
  const on = enabledMap('themes');
  for (const t of allThemes()) {
    if (!on[t.id]) continue;
    const el = h('style', { 'data-bm-theme': t.id });
    el.textContent = t.content;
    document.head.append(el);
  }
  setStyle('bm-quickcss', LS.get('quickCss', ''));
}

/* ------------------------------ API des plugins ----------------------- */
function createApi(owner) {
  const disposers = [];
  const own = fn => { disposers.push(fn); return fn; };
  const api = {
    version: '1.0',
    plugin: owner,
    /* Interface */
    ui: { h, icon, openModal, confirm: (title, text) => confirmModal(title, text, 'OK'), markdown: text => renderMarkdown(String(text || ''), mentionNames()) },
    toast: (text, kind = 'info') => toast(String(text), kind),
    /* Données */
    me: () => ({ ...S.me }),
    profile: id => ({ ...profile(id) }),
    displayName: (id, sid) => displayName(id, sid),
    current: () => ({ key: currentKey(), serverId: currentServerId(), channelId: S.view.channelId || null, threadId: S.view.threadId || null, postId: S.view.postId || null }),
    messages: () => (S.messages.get(currentKey())?.list || []).map(m => ({ ...m })),
    send: text => { const k = currentKey(); if (!k) throw new Error('Aucune conversation ouverte'); return sendMessage(k, String(text)); },
    refresh: () => refreshMessages(),
    /* Styles */
    css: {
      inject(id, css) { const sid = `bm-css-${owner}-${id}`; setStyle(sid, css); own(() => setStyle(sid, null)); },
      clear(id) { setStyle(`bm-css-${owner}-${id}`, null); },
    },
    /* Évènements : message, messageDelete (renvoyer true pour garder le message), messageUpdate(ancien, nouveau), render(élément, message), navigate(vue) */
    on(event, cb) {
      const set = BM.hooks[event];
      if (!set) throw new Error('Évènement inconnu : ' + event);
      const wrapped = (...a) => { try { return cb(...a); } catch (err) { bmPluginError(owner, err); } };
      set.add(wrapped);
      return own(() => set.delete(wrapped));
    },
    /* Commandes « /nom » dans la zone de saisie. run(args, ctx) peut renvoyer un texte à envoyer. */
    commands: {
      add(name, description, run) {
        const n = String(name).toLowerCase().replace(/[^a-z0-9_-]/g, '');
        BM.commands.set(n, { name: n, description: String(description || ''), run, owner });
        own(() => { if (BM.commands.get(n)?.owner === owner) BM.commands.delete(n); });
      },
      remove(name) { BM.commands.delete(String(name).toLowerCase()); },
    },
    /* Boutons dans la zone de saisie. onClick(ctx) avec ctx.insert / getText / setText / send */
    composer: {
      addButton({ id, icon: ic = 'sparkles', label = '', onClick }) {
        const k = owner + ':' + id;
        BM.buttons.set(k, { id: k, icon: ic, label, onClick, owner });
        rebuildComposerButtons();
        own(() => { BM.buttons.delete(k); rebuildComposerButtons(); });
      },
    },
    /* Réglages du plugin, gardés sur le PC */
    data: {
      get: (key, def) => LS.get(`bmdata:${owner}:${key}`, def),
      set: (key, val) => LS.set(`bmdata:${owner}:${key}`, val),
    },
  };
  return { api, disposers };
}

function bmPluginError(id, err) {
  console.error(`[Better Midcord] ${id}`, err);
  BM.errors.set(id, String(err && err.message || err));
}

function allPlugins() {
  return [...BM_PLUGINS.map(p => ({ id: 'builtin:' + p.id, builtin: true, meta: p, content: p.code })), ...BM.files.plugins];
}

function startPlugin(p) {
  if (BM.running.has(p.id)) return true;
  const { api, disposers } = createApi(p.id);
  try {
    const module = { exports: {} };
    // eslint-disable-next-line no-new-func
    new Function('module', 'exports', 'Midcord', 'require', p.content)(module, module.exports, api, undefined);
    let exp = module.exports;
    if (exp && exp.default) exp = exp.default;
    const instance = typeof exp === 'function' ? new exp(api) : exp;
    if (!instance || typeof instance.start !== 'function') throw new Error('Le plugin doit exporter start() et stop()');
    BM.running.set(p.id, { instance, disposers });
    instance.start();
    BM.errors.delete(p.id);
    return true;
  } catch (err) {
    disposers.forEach(d => { try { d(); } catch { /* */ } });
    BM.running.delete(p.id);
    bmPluginError(p.id, err);
    return false;
  }
}
function stopPlugin(id) {
  const run = BM.running.get(id);
  if (!run) return;
  try { run.instance.stop?.(); } catch (err) { bmPluginError(id, err); }
  run.disposers.forEach(d => { try { d(); } catch { /* */ } });
  BM.running.delete(id);
}
function syncPlugins() {
  const on = enabledMap('plugins');
  const list = allPlugins();
  for (const id of [...BM.running.keys()]) if (!on[id] || !list.some(p => p.id === id)) stopPlugin(id);
  for (const p of list) if (on[p.id]) startPlugin(p);
  if (typeof refreshMessages === 'function' && S.me) refreshMessages();
}

/* ------------------------------ Points d'accroche dans l'appli -------- */
function bmEmit(event, ...args) {
  let keep = false;
  for (const cb of BM.hooks[event]) if (cb(...args) === true) keep = true;
  return keep;
}
function bmRender(el, m) { if (BM.hooks.render.size) bmEmit('render', el, m); }

/* Commande « /nom args » : renvoie true si elle a été traitée */
async function bmRunCommand(text, ctx) {
  const m = /^\/([a-z0-9_-]+)(?:\s+([\s\S]*))?$/i.exec(text);
  if (!m) return false;
  const cmd = BM.commands.get(m[1].toLowerCase());
  if (!cmd) return false;
  try {
    const out = await cmd.run(m[2] || '', ctx);
    if (typeof out === 'string' && out.trim()) await ctx.send(out);
  } catch (err) { bmPluginError(cmd.owner, err); toast('La commande /' + cmd.name + ' a échoué.', 'error'); }
  return true;
}

function composerCtx(ta, key) {
  return {
    insert(text) { insertAtCursor(ta, String(text)); },
    getText: () => ta.value,
    setText(v) { ta.value = String(v); ta.dispatchEvent(new Event('input')); },
    send: text => sendMessage(key, String(text)),
    key,
  };
}
function composerButtons(ta, key) {
  return [...BM.buttons.values()].map(b => tip(h('button', { class: 'icon-btn bm-btn', type: 'button', onclick: () => {
    try { b.onClick(composerCtx(ta, key)); } catch (err) { bmPluginError(b.owner, err); }
  } }, icon(b.icon, 22)), b.label));
}
function rebuildComposerButtons() {
  for (const comp of document.querySelectorAll('.composer[data-key]')) {
    const slot = comp.querySelector('.bm-slot');
    const ta = comp.querySelector('textarea');
    if (slot && ta) slot.replaceChildren(...composerButtons(ta, comp.dataset.key));
  }
}

/* ------------------------------ Démarrage et rechargement à chaud ----- */
async function bmReload(kind) {
  if (!kind || kind === 'themes') { BM.files.themes = await bmList('themes'); applyThemes(); }
  if (!kind || kind === 'plugins') {
    const before = new Map(BM.files.plugins.map(p => [p.id, p.content]));
    BM.files.plugins = await bmList('plugins');
    // Un plugin modifié sur le disque redémarre avec son nouveau code
    for (const p of BM.files.plugins) if (before.has(p.id) && before.get(p.id) !== p.content) stopPlugin(p.id);
    syncPlugins();
  }
  window.dispatchEvent(new Event('bm-changed'));
}
async function bmInit() {
  await bmReload();
  if (bmDesktop()) window.ednid.bm.onChange(kind => bmReload(kind));
}
applyThemes(); // thèmes fournis tout de suite (pas de clignotement)

/* ------------------------------ Paramètres : Better Midcord ----------- */
function drawBetterPane(pane, tab = 'themes') {
  const tabs = h('div', { class: 'tabs-row' }, [['themes', 'Thèmes'], ['plugins', 'Plugins'], ['css', 'CSS perso']].map(([id, label]) =>
    h('button', { type: 'button', class: 'tab' + (tab === id ? ' active' : ''), onclick: () => drawBetterPane(pane, id) }, label)));
  const body = h('div', { class: 'stack' });
  pane.replaceChildren(
    h('h2', null, icon('sparkles', 20), ' Better Midcord'),
    h('p', { class: 'muted small' }, 'Thèmes, CSS perso et plugins, comme BetterDiscord, mais intégrés à Midcord : rien à installer à côté.'),
    h('div', { class: 'studio-tip' }, icon('sparkles', 16), h('span', null, h('strong', null, 'L’appli Better Midcord'), ' (dans le launcher Ednid Factory) : crée tes thèmes avec un aperçu en direct, et tes propres cadres et nameplates.')),
    tabs, body);
  const redraw = () => drawBetterPane(pane, tab);
  const onChange = () => { if (pane.isConnected) redraw(); else window.removeEventListener('bm-changed', onChange); };
  window.removeEventListener('bm-changed', pane._bmListener || (() => {}));
  pane._bmListener = onChange;
  window.addEventListener('bm-changed', onChange);
  if (tab === 'themes') drawThemesTab(body, redraw);
  else if (tab === 'plugins') drawPluginsTab(body, redraw);
  else drawQuickCss(body);
}

function fileTools(kind, redraw) {
  const ext = kind === 'themes' ? '.theme.css' : '.plugin.js';
  const input = h('input', { type: 'file', accept: ext + (kind === 'themes' ? ',.css' : ',.js'), multiple: true, hidden: true });
  input.addEventListener('change', async () => {
    for (const f of input.files) {
      if (f.size > 2 * 1024 * 1024) { toast(`« ${f.name} » dépasse 2 Mo.`, 'error'); continue; }
      const text = await f.text();
      let name = f.name.replace(/[^\w .()-]/g, '_');
      if (!name.endsWith(ext)) name = name.replace(/\.(css|js)$/i, '') + ext;
      await bmSave(kind, name, text);
    }
    input.value = '';
    await bmReload(kind);
    toast(kind === 'themes' ? 'Thème ajouté : active-le dans la liste.' : 'Plugin ajouté : active-le dans la liste.', 'info');
  });
  return h('div', { class: 'row bm-tools' },
    bmDesktop() ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => window.ednid.bm.open(kind) }, icon('folder', 14), 'Ouvrir le dossier') : null,
    h('button', { class: 'btn ghost small', type: 'button', onclick: () => input.click() }, icon('plus', 14), kind === 'themes' ? 'Importer un thème' : 'Importer un plugin'),
    kind === 'plugins' ? h('button', { class: 'btn ghost small', type: 'button', onclick: async () => {
      await bmSave('plugins', 'MonPlugin.plugin.js', BM_EXAMPLE_PLUGIN);
      await bmReload('plugins');
      toast(bmDesktop() ? 'Exemple créé dans le dossier des plugins : ouvre-le pour le modifier.' : 'Exemple créé.', 'info');
    } }, icon('edit', 14), 'Créer un exemple') : null,
    bmDesktop() ? h('button', { class: 'btn ghost small', type: 'button', onclick: () => bmReload(kind) }, icon('history', 14), 'Recharger') : null,
    input);
}

function bmCard(item, kind, redraw) {
  const on = enabledMap(kind);
  const running = kind === 'plugins' && BM.running.has(item.id);
  const err = kind === 'plugins' ? BM.errors.get(item.id) : null;
  const run = BM.running.get(item.id);
  const hasPanel = run && typeof run.instance.getSettingsPanel === 'function';
  const toggle = h('input', { type: 'checkbox', class: 'switch', checked: !!on[item.id] });
  toggle.addEventListener('change', async () => {
    if (toggle.checked && kind === 'plugins' && !item.builtin && !settings.bm.trusted?.[item.id]) {
      const ok = await confirmModal('Activer un plugin',
        `« ${item.meta.name} » va pouvoir tout faire dans Midcord avec ton compte (lire et envoyer des messages…). N'active que des plugins venant de quelqu'un de confiance.`, 'Activer', true);
      if (!ok) { toggle.checked = false; return; }
      settings.bm.trusted = { ...(settings.bm.trusted || {}), [item.id]: true };
    }
    on[item.id] = toggle.checked;
    if (!toggle.checked) delete on[item.id];
    saveSettings();
    if (kind === 'themes') applyThemes(); else syncPlugins();
    redraw();
  });
  const preview = kind === 'themes' && item.meta.preview ? h('div', { class: 'bm-swatch', style: { background: item.meta.preview } }) : null;
  return h('div', { class: 'bm-card' + (on[item.id] ? ' on' : '') + (err ? ' error' : '') },
    preview || h('div', { class: 'bm-ico' }, icon(kind === 'themes' ? 'palette' : 'sparkles', 20)),
    h('div', { class: 'grow', style: { minWidth: 0 } },
      h('div', { class: 'bm-title' }, h('strong', null, item.meta.name),
        item.meta.version ? h('span', { class: 'muted small' }, ' v' + item.meta.version) : null,
        item.builtin ? h('span', { class: 'bm-badge' }, 'fourni') : null,
        running ? h('span', { class: 'bm-badge on' }, 'actif') : null),
      item.meta.description ? h('div', { class: 'muted small' }, item.meta.description) : null,
      item.meta.author ? h('div', { class: 'muted small' }, 'par ' + item.meta.author) : null,
      err ? h('div', { class: 'bm-err' }, icon('x', 12), ' ', err) : null),
    hasPanel ? tip(h('button', { class: 'icon-btn', type: 'button', onclick: () => {
      let panel;
      try { panel = run.instance.getSettingsPanel(); } catch (e) { bmPluginError(item.id, e); return; }
      openModal({ title: item.meta.name, subtitle: 'Réglages du plugin', cls: 'small', body: panel instanceof Node ? panel : h('div', { html: String(panel) }), actions: [{ label: 'Fermer', submit: true }] });
    } }, icon('settings', 16)), 'Réglages') : null,
    !item.builtin ? tip(h('button', { class: 'icon-btn danger', type: 'button', onclick: async () => {
      if (!(await confirmModal('Supprimer', `Supprimer « ${item.meta.name} » ?`, 'Supprimer', true))) return;
      if (kind === 'plugins') stopPlugin(item.id);
      delete on[item.id];
      saveSettings();
      await bmDelete(kind, item.file);
      await bmReload(kind);
    } }, icon('trash', 16)), 'Supprimer') : null,
    toggle);
}

function drawThemesTab(body, redraw) {
  const list = allThemes();
  body.append(
    h('p', { class: 'muted small' }, 'Tu peux en activer plusieurs : ils s’empilent dans l’ordre de la liste. Un thème est un fichier .theme.css : '
      + (bmDesktop() ? 'dépose-le dans le dossier des thèmes et il s’applique tout seul, même pendant que tu le modifies.' : 'importe-le ici.')),
    fileTools('themes', redraw),
    h('div', { class: 'bm-list' }, list.map(t => bmCard(t, 'themes', redraw))));
}

function drawPluginsTab(body, redraw) {
  const list = allPlugins();
  body.append(
    h('p', { class: 'muted small' }, 'Un plugin est un fichier .plugin.js qui utilise l’API « Midcord » : commandes /, boutons dans la zone de saisie, réaction aux messages, CSS… Les plugins fournis sont sûrs ; pour les autres, n’active que ceux en qui tu as confiance.'),
    fileTools('plugins', redraw),
    h('div', { class: 'bm-list' }, list.map(p => bmCard(p, 'plugins', redraw))),
    h('details', { class: 'bm-doc' }, h('summary', null, 'Écrire un plugin (API Midcord)'), h('pre', { class: 'md-pre' }, BM_API_DOC)));
}

function drawQuickCss(body) {
  const ta = h('textarea', { class: 'input bm-css', spellcheck: 'false', placeholder: '/* Ton CSS ici, appliqué en direct */\n.msg { border-radius: 8px; }\n:root { --accent: #ff5fa2; }' });
  ta.value = LS.get('quickCss', '');
  const save = debounce(() => { LS.set('quickCss', ta.value); setStyle('bm-quickcss', ta.value); }, 250);
  ta.addEventListener('input', save);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Tab') { e.preventDefault(); insertAtCursor(ta, '  '); }
  });
  body.append(
    h('p', { class: 'muted small' }, 'Appliqué en direct, par-dessus les thèmes. Variables utiles : --bg-0 à --bg-4 (fonds), --text, --text-2, --muted, --accent, --line, --radius.'),
    ta,
    h('div', { class: 'row' }, h('button', { class: 'btn ghost small', type: 'button', onclick: () => { ta.value = ''; save(); } }, 'Tout effacer')));
}
