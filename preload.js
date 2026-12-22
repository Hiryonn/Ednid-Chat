'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ednid', {
  isDesktop: true,
  isMac: process.platform === 'darwin',
  onScreenPick: cb => ipcRenderer.on('screen-pick', (_e, list) => cb(list)),
  screenPicked: choice => ipcRenderer.send('screen-picked', choice),
  flash: () => ipcRenderer.send('flash'),
  show: () => ipcRenderer.send('show'),
  quit: () => ipcRenderer.send('quit'),
  version: () => ipcRenderer.invoke('version'),
  // Ouvre le launcher Ednid Factory (Rejoindre, profil) : ednid-factory://…
  openLauncher: url => ipcRenderer.invoke('open-launcher', url),
  // Aperçus de liens (titre, image…) lus par l'appli de bureau
  linkPreview: url => ipcRenderer.invoke('link-preview', url),
  // Appui pour parler, même quand Midcord n'est pas au premier plan
  // (Windows seulement : ailleurs, la touche marche quand Midcord est au premier plan)
  ptt: process.platform !== 'win32' ? undefined : {
    start: vk => ipcRenderer.invoke('ptt-start', vk),
    stop: () => ipcRenderer.invoke('ptt-stop'),
    onChange: cb => ipcRenderer.on('ptt', (_e, down) => cb(down)),
  },
  // Mode jeu
  game: {
    priority: on => ipcRenderer.invoke('game-priority', on),
    watch: (on, extra) => ipcRenderer.invoke('game-watch', on, extra),
    setGpu: off => ipcRenderer.invoke('game-gpu', off),
    gpuState: () => ipcRenderer.invoke('game-gpu-state'),
    relaunch: () => ipcRenderer.invoke('game-relaunch'),
    onGame: cb => ipcRenderer.on('game', (_e, name) => cb(name)),
  },
  // Better Midcord : dossiers des thèmes et des plugins
  bm: {
    list: kind => ipcRenderer.invoke('bm-list', kind),
    save: (kind, file, content) => ipcRenderer.invoke('bm-save', kind, file, content),
    remove: (kind, file) => ipcRenderer.invoke('bm-delete', kind, file),
    open: kind => ipcRenderer.invoke('bm-open', kind),
    onChange: cb => ipcRenderer.on('bm-changed', (_e, kind) => cb(kind)),
  },
});
