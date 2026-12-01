'use strict';
const { app, BrowserWindow, session, desktopCapturer, ipcMain, shell, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

let win = null;
let tray = null;
let quitting = false;
let pendingPick = null;

// L'appli s'appelait « Ednid Chat » : on garde le même dossier de données
// pour que personne ne soit déconnecté ni ne perde ses réglages après le renommage.
app.setPath('userData', path.join(app.getPath('appData'), 'Ednid Chat'));

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => showWindow());
}

app.setAppUserModelId('com.ednidfactory.chat');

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
  win.removeMenu();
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
}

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
  ses.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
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
    if (!/^ednid-factory:\/\/(join|profile|app)\/[A-Za-z0-9_-]{1,100}$/.test(String(url || ''))) return false;
    try {
      await shell.openExternal(url);
      return true;
    } catch {
      return false;
    }
  });

  setupBetterMidcord();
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

app.on('before-quit', () => { quitting = true; });
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
