const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('windowManager', {
  minimize: () => ipcRenderer.send('window-minimize'),
  hide: () => ipcRenderer.send('window-hide'),
  setAlwaysOnTop: (alwaysOnTop) => ipcRenderer.send('window-set-always-on-top', alwaysOnTop),
  onModeChanged: (callback) => ipcRenderer.on('window-mode-changed', (event, data) => callback(data)),
  requestInitialMode: () => ipcRenderer.send('window-request-mode')
});

contextBridge.exposeInMainWorld('cast', {
  play: (deviceId) => ipcRenderer.send('cast-play', deviceId),
  pause: (deviceId) => ipcRenderer.send('cast-pause', deviceId),
  playNext: (deviceId) => ipcRenderer.send('cast-next', deviceId),
  playPrev: (deviceId) => ipcRenderer.send('cast-prev', deviceId),
  seek: (deviceId, seconds) => ipcRenderer.send('cast-seek', { deviceId, seconds }),
  setVolume: (deviceId, level) => ipcRenderer.send('cast-set-volume', { deviceId, level }),
  onSessionsUpdate: (callback) => ipcRenderer.on('cast-sessions-update', (event, sessions) => callback(sessions)),
  requestInitialSessions: () => ipcRenderer.send('cast-request-update')
});
