'use strict';
/* =====================================================================
 *  Midcord 1.5.1 — mode jeu
 *  Quand tu joues (détecté tout seul, ou toujours actif) :
 *   - Midcord passe en priorité basse pour que Windows serve le jeu d'abord
 *   - la voix envoyée est plus légère (20 kb/s), sans perte nette de qualité
 *   - la suppression de bruit de Chromium remplace celle de Midcord (moins de calcul)
 *   - animations coupées ; Midcord caché : caméras et streams en pause,
 *     indicateurs de voix moins souvent
 *  En option : couper l'accélération matérielle (la carte graphique reste au jeu).
 * ===================================================================== */

const GM = { game: null, active: false, gpuRunning: true };

function gameModeWanted() {
  const mode = settings.gameMode || 'auto';
  return mode === 'on' || (mode === 'auto' && !!GM.game);
}

function applyGameMode(silent) {
  const want = gameModeWanted();
  if (want === GM.active) return;
  GM.active = want;
  document.body.classList.toggle('game-mode', want);
  window.ednid?.game?.priority(want);
  const room = S.voice && !S.voice.connecting ? S.voice.room : null;
  if (room) {
    room.setLowPower?.(want);
    // Bascule la suppression de bruit sans couper l'appel
    if (settings.denoise && settings.gameLightDenoise !== false) room.setAudioConstraints(audioConstraints(), denoiseOptions());
  }
  if (!silent) toast(want ? `Mode jeu activé${GM.game ? ' : ' + GM.game : ''}. Midcord se fait discret.` : 'Mode jeu désactivé.', 'info');
  renderVoicePanel();
}

function syncGameWatch() {
  const g = window.ednid?.game;
  if (!g) return;
  g.watch((settings.gameMode || 'auto') === 'auto', settings.gameExes || []);
  if ((settings.gameMode || 'auto') !== 'auto') GM.game = null;
}

function initGameMode() {
  const g = window.ednid?.game;
  if (g) {
    g.onGame(name => { GM.game = name || null; applyGameMode(); });
    g.gpuState().then(st => { GM.gpuRunning = st.running; }).catch(() => {});
  }
  syncGameWatch();
  applyGameMode(true);
}

function gameModeBadge() {
  if (!GM.active) return null;
  return tip(h('span', { class: 'gm-badge' }, '🎮 Mode jeu'), GM.game ? `${GM.game} détecté : Midcord passe après le jeu` : 'Mode jeu toujours actif');
}

/* Réglages (Paramètres → Voix et vidéo) */
function gameModeSettingsBlock(redraw) {
  const mode = settings.gameMode || 'auto';
  const g = window.ednid?.game;
  const set = (k, v) => { settings[k] = v; saveSettings(); };
  const chip = (v, l) => h('button', { type: 'button', class: 'tag-chip' + (mode === v ? ' active' : ''),
    onclick: () => { set('gameMode', v); syncGameWatch(); applyGameMode(true); redraw(); } }, l);
  const light = h('input', { type: 'checkbox', class: 'switch', checked: settings.gameLightDenoise !== false,
    onchange: e => { set('gameLightDenoise', e.target.checked); if (GM.active && S.voice && !S.voice.connecting) S.voice.room.setAudioConstraints(audioConstraints(), denoiseOptions()); } });
  const gpu = h('input', { type: 'checkbox', class: 'switch', checked: !!settings.gameNoGpu, disabled: !g });
  const gpuNote = h('div', { class: 'muted small' });
  const drawGpuNote = () => {
    const pending = !!settings.gameNoGpu === GM.gpuRunning;
    gpuNote.replaceChildren(pending && g ? h('span', null, 'Prend effet au prochain démarrage de Midcord. ',
      h('button', { class: 'link-btn small', type: 'button', onclick: async () => {
        if (S.voice && !(await confirmModal('Redémarrer Midcord', 'Tu vas quitter le vocal le temps du redémarrage (quelques secondes).', 'Redémarrer'))) return;
        g.relaunch();
      } }, 'Redémarrer maintenant')) : '');
  };
  gpu.addEventListener('change', async () => {
    set('gameNoGpu', gpu.checked);
    await g.setGpu(gpu.checked);
    drawGpuNote();
  });
  drawGpuNote();
  const exes = h('input', { class: 'input', placeholder: 'ex. MonJeu.exe, AutreJeu.exe', value: (settings.gameExes || []).join(', ') });
  exes.addEventListener('change', () => {
    set('gameExes', exes.value.split(/[,;\n]/).map(x => x.trim()).filter(x => /^[\w .()+-]{1,80}\.exe$/i.test(x)).slice(0, 30));
    exes.value = settings.gameExes.join(', ');
    syncGameWatch();
  });
  return h('div', { class: 'denoise-box' },
    h('div', { class: 'row' }, chip('off', 'Désactivé'), chip('auto', 'Quand je joue'), chip('on', 'Toujours')),
    h('p', { class: 'muted small' }, mode === 'auto' && window.ednid?.isMac
      ? 'Midcord ne repère pas encore les jeux sur Mac : choisis « Toujours » pendant que tu joues.'
      : mode === 'auto'
      ? (GM.game ? `🎮 ${GM.game} est lancé : le mode jeu est actif.` : 'Midcord repère les jeux connus (Valorant, LoL, CS2, Fortnite, Apex, Genshin, Minecraft…) et ceux que tu ajoutes ci-dessous.')
      : mode === 'on' ? 'Le mode jeu reste actif tout le temps.' : 'Midcord fonctionne normalement.'),
    h('p', { class: 'muted small' }, 'Actif : priorité basse pour Midcord, voix envoyée plus légère, animations coupées, et quand Midcord est caché derrière le jeu, caméras et streams en pause.'),
    mode === 'auto' ? h('div', { class: 'stack' }, h('label', null, 'Autres jeux (nom du .exe)'), exes) : null,
    h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Suppression de bruit légère en jeu'), h('small', null, 'Utilise celle de Chromium à la place de celle de Midcord, qui calcule plus.')), light),
    h('label', { class: 'toggle-row' }, h('div', null, h('strong', null, 'Couper l’accélération matérielle'), h('small', null, 'Midcord n’utilise plus la carte graphique : plus de FPS en jeu, mais vidéos et streams un peu plus lourds pour le processeur. Tout le temps, pas seulement en jeu.')), gpu),
    gpuNote);
}
