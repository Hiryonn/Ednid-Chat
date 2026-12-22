'use strict';
const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, Tray, Menu, nativeImage, systemPreferences } = require('electron');
const path = require('path');
const fs = require('fs');
const dns = require('dns').promises;
const net = require('net');
const { spawn, execFile } = require('child_process');
const os = require('os');

let win = null;
let tray = null;
let quitting = false;
let pendingPick = null;

// L'appli s'appelait « Ednid Chat » : on garde le même dossier de données
// pour que personne ne soit déconnecté ni ne perde ses réglages après le renommage.
app.setPath('userData', path.join(app.getPath('appData'), 'Ednid Chat'));

// Mode jeu : l'accélération matérielle se coupe avant le démarrage (réglage lu ici)
const flagsFile = path.join(app.getPath('userData'), 'midcord-flags.json');
let bootFlags = {};
try { bootFlags = JSON.parse(fs.readFileSync(flagsFile, 'utf8')) || {}; } catch { /* premier lancement */ }
if (bootFlags.noGpu) app.disableHardwareAcceleration();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

if (process.platform === 'win32') app.setAppUserModelId('com.ednidfactory.chat');

function iconPath() {
  return path.join(__dirname, 'assets', 'icon.png');
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 580,
    backgroundColor: '#1a1b20',
    autoHideMenuBar: true,
    title: 'Midcord',
    icon: iconPath(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  if (process.platform !== 'darwin') win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Les liens s'ouvrent dans le navigateur, jamais dans l'appli
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('file://')) {
      e.preventDefault();
      if (/^https?:\/\//.test(url)) shell.openExternal(url);
    }
  });

  // Fermer la fenêtre = réduire dans la zone de notification (comme Discord)
  win.on('close', e => {
    if (!quitting) {
      e.preventDefault();
      win.hide();
    }
  });
  win.on('focus', () => win.flashFrame(false));

  // Si l'affichage plante (stream lourd, pilote graphique…), on note pourquoi
  // et on recharge au lieu de laisser une fenêtre blanche.
  win.webContents.on('render-process-gone', (_e, d) => {
    logCrash('renderer', d);
    if (d.reason !== 'clean-exit' && win && !win.isDestroyed()) setTimeout(() => win.reload(), 1000);
  });
}

function logCrash(kind, d) {
  try {
    const line = `${new Date().toISOString()} ${kind} ${d.type || ''} ${d.reason} code=${d.exitCode} v${app.getVersion()}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'crash.log'), line);
  } catch { /* */ }
}
app.on('child-process-gone', (_e, d) => logCrash('process', d));

function createTray() {
  const img = nativeImage.createFromPath(iconPath()).resize({ width: 16, height: 16 });
  tray = new Tray(img);
  tray.setToolTip('Midcord');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir Midcord', click: showWindow },
    { type: 'separator' },
    { label: 'Quitter', click: () => { quitting = true; app.quit(); } },
  ]));
  tray.on('click', showWindow);
}

app.whenReady().then(() => {
  const ses = session.defaultSession;
  const allowed = new Set(['media', 'notifications', 'display-capture', 'clipboard-sanitized-write', 'fullscreen', 'speaker-selection']);
  ses.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
    // Mac : le système demande lui-même l'accès au micro et à la caméra, une seule fois
    if (process.platform === 'darwin' && permission === 'media') {
      for (const [type, access] of [['audio', 'microphone'], ['video', 'camera']]) {
        if ((details.mediaTypes || []).includes(type) && !(await systemPreferences.askForMediaAccess(access).catch(() => false))) return callback(false);
      }
    }
    callback(allowed.has(permission));
  });
  ses.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  // Partage d'écran : l'appli affiche son propre sélecteur d'écran / de fenêtre
  ses.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 320, height: 180 },
        fetchWindowIcons: true,
      });
      const list = sources.map(s => ({
        id: s.id,
        name: s.name,
        thumb: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(),
        icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        screen: s.id.startsWith('screen'),
      }));
      if (pendingPick) pendingPick(null);
      const choice = await new Promise(resolve => {
        pendingPick = resolve;
        win.webContents.send('screen-pick', list);
      });
      pendingPick = null;
      const src = choice && sources.find(s => s.id === choice.id);
      if (!src) return callback({});
      const streams = { video: src };
      if (choice.audio && process.platform === 'win32') streams.audio = 'loopback';
      callback(streams);
    } catch (err) {
      console.error(err);
      callback({});
    }
  });

  ipcMain.on('screen-picked', (_e, choice) => {
    if (pendingPick) pendingPick(choice);
  });
  ipcMain.on('flash', () => {
    if (win && !win.isFocused()) win.flashFrame(true);
  });
  ipcMain.on('show', showWindow);
  ipcMain.on('quit', () => { quitting = true; app.quit(); });
  ipcMain.handle('version', () => app.getVersion());
  // Liens vers le launcher Ednid Factory, et seulement ceux-là
  ipcMain.handle('open-launcher', async (_e, url) => {
    if (!/^ednid-factory:\/\/(join|profile|app)\/[A-Za-z0-9_-]{1,100}(\/[a-z0-9-]{1,64})?$/.test(String(url || ''))) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });

  setupBetterMidcord();
  setupLinkPreviews();
  setupPushToTalk();
  setupGameMode();
  // Mac : la barre de menus porte ⌘C, ⌘V et ⌘Q ; cliquer sur l'icône du Dock rouvre la fenêtre
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: app.name, submenu: [{ role: 'hide', label: 'Masquer' }, { role: 'hideOthers', label: 'Masquer les autres' }, { role: 'unhide', label: 'Tout afficher' }, { type: 'separator' }, { role: 'quit', label: 'Quitter' }] },
      { label: 'Édition', submenu: [{ role: 'cut', label: 'Couper' }, { role: 'copy', label: 'Copier' }, { role: 'paste', label: 'Coller' }, { role: 'selectAll', label: 'Tout sélectionner' }] },
      { label: 'Fenêtre', submenu: [{ role: 'minimize', label: 'Réduire' }, { role: 'close', label: 'Fermer' }] },
    ]));
    app.on('activate', showWindow);
  }
  createWindow();
  createTray();
});

/* Better Midcord : dossiers des thèmes et des plugins, rechargés à chaud */
const BM_EXT = { themes: '.theme.css', plugins: '.plugin.js' };
function bmDir(kind) {
  const dir = path.join(app.getPath('userData'), kind);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}
function bmFile(kind, file) {
  if (!BM_EXT[kind]) throw new Error('Type inconnu');
  const name = path.basename(String(file || ''));
  if (!name.endsWith(BM_EXT[kind]) || !/^[\w .()\-]{1,120}$/.test(name)) throw new Error('Nom de fichier refusé');
  return path.join(bmDir(kind), name);
}
function setupBetterMidcord() {
  ipcMain.handle('bm-list', (_e, kind) => {
    if (!BM_EXT[kind]) return [];
    const dir = bmDir(kind);
    return fs.readdirSync(dir).filter(f => f.endsWith(BM_EXT[kind])).slice(0, 200).map(file => {
      try {
        const p = path.join(dir, file);
        if (fs.statSync(p).size > 2 * 1024 * 1024) return null;
        return { file, content: fs.readFileSync(p, 'utf8') };
      } catch { return null; }
    }).filter(Boolean);
  });
  ipcMain.handle('bm-save', (_e, kind, file, content) => {
    if (String(content || '').length > 2 * 1024 * 1024) throw new Error('Fichier trop gros');
    fs.writeFileSync(bmFile(kind, file), String(content || ''), 'utf8');
    return true;
  });
  ipcMain.handle('bm-delete', (_e, kind, file) => {
    try { fs.unlinkSync(bmFile(kind, file)); } catch { /* déjà supprimé */ }
    return true;
  });
  ipcMain.handle('bm-open', (_e, kind) => (BM_EXT[kind] ? shell.openPath(bmDir(kind)) : ''));
  for (const kind of Object.keys(BM_EXT)) {
    let timer = null;
    try {
      fs.watch(bmDir(kind), () => {
        clearTimeout(timer);
        timer = setTimeout(() => win && win.webContents.send('bm-changed', kind), 250);
      });
    } catch (err) { console.warn('Surveillance du dossier', kind, err); }
  }
}

app.on('before-quit', () => { quitting = true; stopPtt(); stopGameWatch(); });
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

/* =====================================================================
 *  Aperçus de liens : lit la page (titre, description, image) côté appli
 *  de bureau. Adresses locales et privées refusées, 512 Ko maximum.
 * ===================================================================== */
const previewCache = new Map();
function privateIp(ip) {
  if (net.isIPv6(ip)) {
    const v = ip.toLowerCase();
    if (v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80')) return true;
    const m = /::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
    return m ? privateIp(m[1]) : false;
  }
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
}
async function safeUrl(raw) {
  const u = new URL(raw);
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) throw new Error('Adresse refusée');
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(u.hostname)) throw new Error('Adresse locale');
  const addrs = net.isIP(u.hostname) ? [{ address: u.hostname }] : await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some(a => privateIp(a.address))) throw new Error('Adresse privée');
  return u;
}
const decodeHtml = s => String(s || '').replace(/&(#x?[0-9a-f]+|amp|lt|gt|quot|apos|nbsp);/gi, (m, e) => {
  const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  if (map[e.toLowerCase()]) return map[e.toLowerCase()];
  const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return Number.isFinite(n) ? String.fromCodePoint(n) : m;
}).trim();
function metaOf(html, base) {
  const head = html.slice(0, 300000);
  const tags = [...head.matchAll(/<meta\s[^>]*>/gi)].map(m => m[0]);
  const attr = (tag, name) => { const m = new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i').exec(tag); return m ? (m[2] ?? m[3]) : null; };
  const get = (...keys) => {
    for (const k of keys) for (const t of tags) {
      const key = (attr(t, 'property') || attr(t, 'name') || '').toLowerCase();
      if (key === k) { const c = attr(t, 'content'); if (c) return decodeHtml(c); }
    }
    return null;
  };
  const abs = v => { try { return v ? new URL(v, base).href : null; } catch { return null; } };
  const title = get('og:title', 'twitter:title') || decodeHtml((/<title[^>]*>([\s\S]{1,300}?)<\/title>/i.exec(head) || [])[1]);
  const card = get('twitter:card');
  return {
    title: title ? title.slice(0, 256) : null,
    description: (get('og:description', 'twitter:description', 'description') || '').slice(0, 500) || null,
    image: abs(get('og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src')),
    site: get('og:site_name') || new URL(base).hostname.replace(/^www\./, ''),
    color: (get('theme-color') || '').match(/^#[0-9a-f]{6}$/i) ? get('theme-color') : null,
    author: get('author', 'article:author'),
    large: card === 'summary_large_image' || /^(video|article)/.test(get('og:type') || '') || !!get('og:image:width') && Number(get('og:image:width')) >= 400,
  };
}
async function fetchLimited(u, depth = 0) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const r = await fetch(u.href, {
      redirect: 'manual', signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Midcord/1.5 (aperçu de lien)', 'Accept-Language': 'fr,en;q=0.8', Accept: 'text/html,image/*;q=0.8,*/*;q=0.5' },
    });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) {
      if (depth >= 4) throw new Error('Trop de redirections');
      return fetchLimited(await safeUrl(new URL(r.headers.get('location'), u).href), depth + 1);
    }
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const type = r.headers.get('content-type') || '';
    if (type.startsWith('image/')) return { url: u, image: true };
    if (!/text\/html|application\/xhtml/.test(type)) throw new Error('Pas une page');
    const reader = r.body.getReader();
    const chunks = [];
    let size = 0;
    while (size < 512 * 1024) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (Buffer.concat(chunks).toString('utf8').includes('</head>')) break;
    }
    reader.cancel().catch(() => {});
    return { url: u, html: Buffer.concat(chunks).toString('utf8') };
  } finally { clearTimeout(timer); }
}
function setupLinkPreviews() {
  ipcMain.handle('link-preview', async (_e, raw) => {
    const key = String(raw || '').slice(0, 2000);
    const hit = previewCache.get(key);
    if (hit && Date.now() - hit.at < 3600e3) return hit.data;
    let data = null;
    try {
      let target = key;
      // X / Twitter ne donne rien sans connexion : fxtwitter renvoie les mêmes infos
      target = target.replace(/^https?:\/\/(www\.)?(twitter|x)\.com\//i, 'https://fxtwitter.com/');
      const u = await safeUrl(target);
      const yt = /(^|\.)youtube\.com$|^youtu\.be$/i.test(u.hostname);
      if (yt) {
        const r = await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(key), { signal: AbortSignal.timeout(5000) });
        if (r.ok) { const j = await r.json(); data = { title: j.title, author: j.author_name, site: 'YouTube' }; }
      } else {
        const res = await fetchLimited(u);
        data = res.image ? { type: 'image', image: res.url.href } : metaOf(res.html, res.url.href);
        if (data && /fxtwitter\.com$/.test(u.hostname)) data.site = 'X (Twitter)';
      }
    } catch { data = null; }
    previewCache.set(key, { at: Date.now(), data });
    if (previewCache.size > 500) previewCache.delete(previewCache.keys().next().value);
    return data;
  });
}

/* =====================================================================
 *  Appui pour parler : surveille une touche (ou un bouton de souris)
 *  même quand Midcord n'est pas au premier plan, sans la bloquer pour
 *  les autres applis (petit script PowerShell qui lit GetAsyncKeyState).
 * ===================================================================== */
let pttProc = null;
function stopPtt() {
  if (pttProc) { try { pttProc.kill(); } catch { /* */ } pttProc = null; }
}
function setupPushToTalk() {
  ipcMain.handle('ptt-start', (_e, vk) => {
    stopPtt();
    const code = Number(vk);
    if (process.platform !== 'win32' || !Number.isInteger(code) || code < 1 || code > 254) return false;
    const script = `Add-Type -TypeDefinition 'using System;using System.Runtime.InteropServices;public class MidcordKey{[DllImport("user32.dll")]public static extern short GetAsyncKeyState(int v);}';` +
      `$d=$false;while($true){$s=([MidcordKey]::GetAsyncKeyState(${code}) -band 0x8000) -ne 0;if($s -ne $d){$d=$s;if($s){[Console]::Out.WriteLine('D')}else{[Console]::Out.WriteLine('U')};[Console]::Out.Flush()};Start-Sleep -Milliseconds 12}`;
    try {
      pttProc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { windowsHide: true });
    } catch { pttProc = null; return false; }
    let buf = '';
    pttProc.stdout.on('data', d => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line === 'D' || line === 'U') win && win.webContents.send('ptt', line === 'D');
      }
    });
    pttProc.on('exit', () => { pttProc = null; });
    return true;
  });
  ipcMain.handle('ptt-stop', () => { stopPtt(); return true; });
}

/* =====================================================================
 *  Mode jeu : priorité basse, accélération matérielle, détection des jeux
 * ===================================================================== */
const KNOWN_GAMES = {
  'valorant-win64-shipping.exe': 'Valorant', 'league of legends.exe': 'League of Legends', 'cs2.exe': 'Counter-Strike 2',
  'fortniteclient-win64-shipping.exe': 'Fortnite', 'r5apex.exe': 'Apex Legends', 'r5apex_dx12.exe': 'Apex Legends',
  'overwatch.exe': 'Overwatch 2', 'rocketleague.exe': 'Rocket League', 'genshinimpact.exe': 'Genshin Impact',
  'yuanshen.exe': 'Genshin Impact', 'starrail.exe': 'Honkai: Star Rail', 'zenlesszonezero.exe': 'Zenless Zone Zero',
  'minecraft.windows.exe': 'Minecraft', 'rainbowsix.exe': 'Rainbow Six Siege', 'rainbowsix_be.exe': 'Rainbow Six Siege',
  'cod.exe': 'Call of Duty', 'tslgame.exe': 'PUBG', 'dota2.exe': 'Dota 2', 'marvel-win64-shipping.exe': 'Marvel Rivals',
  'destiny2.exe': 'Destiny 2', 'wow.exe': 'World of Warcraft', 'gta5.exe': 'GTA V', 'gta5_enhanced.exe': 'GTA V',
  'rdr2.exe': 'Red Dead Redemption 2', 'eldenring.exe': 'Elden Ring', 'rustclient.exe': 'Rust', 'deadlock.exe': 'Deadlock',
  'project8.exe': 'Deadlock', 'thefinals.exe': 'The Finals', 'eafc25.exe': 'EA FC 25', 'fc25.exe': 'EA FC 25', 'fc26.exe': 'EA FC 26',
};
let gameWatch = null;
let lastGame = null;
let priorityOn = false;
let priorityTimer = null;

function applyPriority() {
  // Mac : une priorité baissée ne peut plus être remontée sans droits administrateur
  if (typeof os.setPriority !== 'function' || process.platform === 'darwin') return;
  const level = priorityOn ? os.constants.priority.PRIORITY_BELOW_NORMAL : os.constants.priority.PRIORITY_NORMAL;
  for (const m of app.getAppMetrics()) {
    // Le service audio garde sa priorité : sinon la voix pourrait grésiller quand le jeu prend tout
    if (m.type === 'Utility' && /audio/i.test(m.serviceName || m.name || '')) continue;
    try { os.setPriority(m.pid, level); } catch { /* processus déjà fermé */ }
  }
}
function stopGameWatch() { if (gameWatch) clearInterval(gameWatch); gameWatch = null; lastGame = null; }
function scanGames(extra) {
  if (process.platform !== 'win32') return;
  execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (err, out) => {
    if (err || !out) return;
    const names = new Map(Object.entries(KNOWN_GAMES));
    for (const x of extra || []) names.set(String(x).toLowerCase().replace(/^.*[\\/]/, ''), x.replace(/\.exe$/i, ''));
    let found = null;
    for (const line of out.split(/\r?\n/)) {
      const exe = (line.match(/^"([^"]+)"/) || [])[1];
      if (exe && names.has(exe.toLowerCase())) { found = names.get(exe.toLowerCase()); break; }
    }
    if (found !== lastGame) {
      lastGame = found;
      if (win && !win.isDestroyed()) win.webContents.send('game', found);
    }
  });
}
function setupGameMode() {
  ipcMain.handle('game-priority', (_e, on) => {
    priorityOn = !!on;
    applyPriority();
    clearInterval(priorityTimer);
    // Les processus de Chromium peuvent être recréés : on réapplique de temps en temps
    if (priorityOn) priorityTimer = setInterval(applyPriority, 30000);
    return true;
  });
  ipcMain.handle('game-watch', (_e, on, extra) => {
    stopGameWatch();
    if (!on) return true;
    const list = Array.isArray(extra) ? extra.filter(x => typeof x === 'string' && /^[\w .()+-]{1,80}\.exe$/i.test(x)) : [];
    scanGames(list);
    gameWatch = setInterval(() => scanGames(list), 15000);
    return true;
  });
  ipcMain.handle('game-gpu', (_e, off) => {
    const flags = { ...bootFlags };
    try { Object.assign(flags, JSON.parse(fs.readFileSync(flagsFile, 'utf8'))); } catch { /* */ }
    flags.noGpu = !!off;
    try { fs.writeFileSync(flagsFile, JSON.stringify(flags)); } catch { return { ok: false }; }
    return { ok: true, restart: !!bootFlags.noGpu !== !!off };
  });
  ipcMain.handle('game-gpu-state', () => ({ running: !bootFlags.noGpu }));
  ipcMain.handle('game-relaunch', () => {
    quitting = true;
    stopPtt();
    app.relaunch();
    app.exit(0);
  });
}
