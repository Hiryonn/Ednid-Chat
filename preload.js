'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ednid', {
  isDesktop: true,
  onScreenPick: cb => ipcRenderer.on('screen-pick', (_e, list) => cb(list)),
  screenPicked: choice => ipcRenderer.send('screen-picked', choice),
  flash: () => ipcRenderer.send('flash'),
  show: () => ipcRenderer.send('show'),
  quit: () => ipcRenderer.send('quit'),
  version: () => ipcRenderer.invoke('version'),
  // Ouvre le launcher Ednid Factory (Rejoindre, profil) : ednid-factory://…
  openLauncher: url => ipcRenderer.invoke('open-launcher', url),
});
