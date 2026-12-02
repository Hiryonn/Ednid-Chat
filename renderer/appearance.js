'use strict';
/* =====================================================================
 *  Midcord — thème et couleur d'accent du launcher Ednid Factory
 *  Comme Spot-On, Ednid Anime et PhotoDraw : Midcord suit le thème clair
 *  ou sombre et la couleur d'accent choisis dans le launcher
 *  (Paramètres → Apparence du launcher), en direct.
 *
 *  Les styles sont placés juste après styles.css : un thème Better Midcord
 *  activé (OLED, Néon…) ou le CSS perso passe toujours par-dessus.
 *  Réglage : Paramètres → Apparence → « Suivre le launcher Ednid Factory ».
 * ===================================================================== */

const LauncherLook = {
  prefs: null,        // { theme: 'dark' | 'light', accent: '#rrggbb' | '', language } ou null
  listeners: new Set(),
};

const isHexColor = c => /^#[0-9a-fA-F]{6}$/.test(c || '');

function launcherLightCss() {
  const clair = (typeof BM_THEMES !== 'undefined' ? BM_THEMES : []).find(t => t.id === 'clair');
  return clair ? clair.css : ':root { --bg-0: #e3e5ea; --bg-1: #ffffff; --bg-2: #f2f3f5; --bg-3: #e6e7eb; --bg-4: #d6d8de; --text: #1e1f24; --text-2: #3d3f48; --muted: #6b6d78; color-scheme: light; }';
}

/* Ce qui est appliqué en ce moment (null = apparence de Midcord) */
function launcherLookActive() {
  if (settings.followLauncher === false || !LauncherLook.prefs) return null;
  const p = LauncherLook.prefs;
  return { theme: p.theme === 'light' ? 'light' : 'dark', accent: isHexColor(p.accent) ? p.accent : '' };
}

function applyLauncherLook() {
  const look = launcherLookActive();
  const root = document.documentElement;
  const theme = look ? look.theme : 'dark';
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  let css = '';
  if (look && look.theme === 'light') css += launcherLightCss() + '\n';
  if (look && look.accent) css += `:root { --accent: ${look.accent}; --accent-2: color-mix(in srgb, ${look.accent} 72%, #ffffff); }\n`;

  let el = document.getElementById('launcher-look');
  if (!css) { if (el) el.remove(); }
  else {
    if (!el) {
      el = h('style', { id: 'launcher-look' });
      const base = document.querySelector('link[rel="stylesheet"]');
      if (base) base.after(el); else document.head.prepend(el);
    }
    el.textContent = css;
  }
  for (const fn of LauncherLook.listeners) { try { fn(); } catch { /* */ } }
}

function setLauncherPrefs(p) {
  LauncherLook.prefs = p && (p.theme === 'light' || p.theme === 'dark') ? p : null;
  applyLauncherLook();
}

(async function initLauncherLook() {
  const api = window.ednid;
  if (!api || !api.prefs) return; // version web ou ancien preload
  if (api.onPrefs) api.onPrefs(setLauncherPrefs);
  try { setLauncherPrefs(await api.prefs()); } catch { /* launcher fermé */ }
  // Le launcher a pu être ouvert après Midcord : on redemande de temps en temps
  setInterval(async () => {
    try {
      const p = await api.prefs();
      const a = JSON.stringify(p || null), b = JSON.stringify(LauncherLook.prefs);
      if (a !== b) setLauncherPrefs(p);
    } catch { /* */ }
  }, 60 * 1000);
})();

/* Bloc de l'onglet Apparence */
function launcherLookSection(redraw) {
  const p = LauncherLook.prefs;
  const on = settings.followLauncher !== false;
  const status = !p
    ? 'Launcher Ednid Factory non détecté : Midcord garde son apparence. Ouvre le launcher pour la suivre.'
    : `Launcher : thème ${p.theme === 'light' ? 'clair' : 'sombre'}, ${isHexColor(p.accent) ? 'accent ' + p.accent : 'accent de chaque logiciel'}.`;
  return h('div', { class: 'stack launcher-look' },
    h('label', null, 'Thème et couleur d’accent'),
    h('label', { class: 'check' },
      h('input', { type: 'checkbox', checked: on, onchange: e => { settings.followLauncher = e.target.checked; saveSettings(); applyLauncherLook(); redraw(); } }),
      'Suivre le thème (clair ou sombre) et la couleur d’accent du launcher Ednid Factory'),
    h('p', { class: 'muted small' }, status,
      p && isHexColor(p.accent) ? h('span', { class: 'accent-dot', style: { background: p.accent } }) : null),
    h('p', { class: 'muted small' }, 'Un thème Better Midcord activé (Paramètres → Better Midcord) passe par-dessus.'));
}
