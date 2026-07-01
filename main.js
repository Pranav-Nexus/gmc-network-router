const { app, BrowserWindow, ipcMain, Tray, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const http = require('http');
const https = require('https');

const CastDiscovery = require('./dns-sd');
const { CastClientManager } = require('./cast-client');

// Configuration management
const configDir = app.getPath('userData');
const configFile = path.join(configDir, 'config.json');
const cacheDir = path.join(configDir, 'ArtCache');

if (!fs.existsSync(cacheDir)) {
  fs.mkdirSync(cacheDir, { recursive: true });
}

function loadConfig() {
  try {
    if (fs.existsSync(configFile)) {
      const data = JSON.parse(fs.readFileSync(configFile, 'utf8'));
      if (data.mode === 'overlay') {
        data.mode = 'pinned';
        fs.writeFileSync(configFile, JSON.stringify(data, null, 2), 'utf8');
      }
      return data;
    }
  } catch (e) {}
  return {
    width: 380,
    height: 550,
    x: undefined,
    y: undefined,
    mode: 'pinned', // Default to pinned (desktop widget, always behind other windows)
    startup: true    // start on boot
  };
}

function saveConfig(config) {
  try {
    fs.writeFileSync(configFile, JSON.stringify(config, null, 2), 'utf8');
  } catch (e) {}
}

const config = loadConfig();

let mainWindow = null;
let tray = null;
let discovery = null;
let clientManager = null;
let lastPlayingState = false;
app.isQuitting = false;

const iconPath = path.join(__dirname, 'tray-icon.png');

// Background downloader logic
const downloadingUrls = new Set();

function downloadImage(url, dest, callback) {
  if (downloadingUrls.has(url)) return;
  downloadingUrls.add(url);

  const file = fs.createWriteStream(dest);
  const client = url.startsWith('https') ? https : http;
  
  client.get(url, (response) => {
    if (response.statusCode !== 200) {
      fs.unlink(dest, () => {});
      downloadingUrls.delete(url);
      if (callback) callback(new Error(`Failed to download: Status ${response.statusCode}`));
      return;
    }
    response.pipe(file);
    file.on('finish', () => {
      file.close(() => {
        downloadingUrls.delete(url);
        if (callback) callback(null);
      });
    });
  }).on('error', (err) => {
    fs.unlink(dest, () => {});
    downloadingUrls.delete(url);
    if (callback) callback(err);
  });
}

function processArtworkCache(sessions) {
  let updated = false;

  for (const s of sessions) {
    if (s.media && s.media.imageUrl) {
      const url = s.media.imageUrl;
      // Skip if it's already a local file:// URL
      if (url.startsWith('file://')) continue;

      const hash = crypto.createHash('md5').update(url).digest('hex');
      const cachedPath = path.join(cacheDir, `${hash}.jpg`);

      if (fs.existsSync(cachedPath)) {
        s.media.imageUrl = `file:///${cachedPath.replace(/\\/g, '/')}`;
        updated = true;
      } else {
        // Download in background
        downloadImage(url, cachedPath, (err) => {
          if (!err) {
            // Re-trigger aggregation update to replace URL
            if (clientManager) {
              clientManager.emitRegistryUpdate();
            }
          }
        });
      }
    }
  }
  return sessions;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: config.width,
    height: config.height,
    x: config.x,
    y: config.y,
    minWidth: 220,
    minHeight: 110,
    transparent: true,
    frame: false,
    resizable: true,
    skipTaskbar: true, // widget style
    alwaysOnTop: config.mode === 'overlay',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, 'index.html'));
  // mainWindow.webContents.openDevTools({ mode: 'detach' });

  mainWindow.webContents.on('did-finish-load', () => {
    if (clientManager) {
      const sessions = clientManager.getActiveSessions();
      const processedSessions = processArtworkCache(sessions);
      mainWindow.webContents.send('cast-sessions-update', processedSessions);

      const hasPlayingSession = processedSessions.some(s => s.active && s.media && s.media.isPlaying);
      if (!hasPlayingSession) {
        console.log('[Main] Startup check: nothing playing, hiding widget window.');
        mainWindow.hide();
        lastPlayingState = false;
      } else {
        lastPlayingState = true;
      }
    }
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });

  const saveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const bounds = mainWindow.getBounds();
    config.x = bounds.x;
    config.y = bounds.y;
    config.width = bounds.width;
    config.height = bounds.height;
    saveConfig(config);
  };

  mainWindow.on('resize', saveBounds);
  mainWindow.on('move', saveBounds);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function setupTray() {
  tray = new Tray(iconPath);
  
  const updateMenu = () => {
    const contextMenu = Menu.buildFromTemplate([
      {
        label: 'Show Widget',
        click: () => {
          if (mainWindow) {
            mainWindow.show();
          }
        }
      },
      {
        label: 'Hide Widget',
        click: () => {
          if (mainWindow) {
            mainWindow.hide();
          }
        }
      },
      { type: 'separator' },
      {
        label: 'Always on Top (Overlay)',
        type: 'radio',
        checked: config.mode === 'overlay',
        click: () => setWindowMode('overlay')
      },
      {
        label: 'Desktop-Pinned Mode',
        type: 'radio',
        checked: config.mode === 'pinned',
        click: () => setWindowMode('pinned')
      },
      { type: 'separator' },
      {
        label: 'Start on Windows Boot',
        type: 'checkbox',
        checked: config.startup,
        click: (item) => {
          config.startup = item.checked;
          saveConfig(config);
          applyStartupSetting();
        }
      },
      { type: 'separator' },
      {
        label: 'Exit',
        click: () => {
          app.isQuitting = true;
          if (clientManager) clientManager.stop();
          app.quit();
        }
      }
    ]);
    tray.setContextMenu(contextMenu);
    tray.setToolTip('GMC Network Router');
  };

  // Double click tray icon to show/hide
  tray.on('double-click', () => {
    if (mainWindow) {
      if (mainWindow.isVisible()) {
        mainWindow.hide();
      } else {
        mainWindow.show();
      }
    }
  });

  updateMenu();
}

function setWindowMode(mode) {
  config.mode = mode;
  saveConfig(config);

  if (mainWindow) {
    const alwaysOnTop = mode === 'overlay';
    mainWindow.setAlwaysOnTop(alwaysOnTop, alwaysOnTop ? 'status' : 'normal');
    mainWindow.webContents.send('window-mode-changed', { mode });
  }
}

function applyStartupSetting() {
  // Configures Windows Logon startup
  app.setLoginItemSettings({
    openAtLogin: config.startup,
    path: process.execPath
  });
}

// IPC handlers
ipcMain.on('window-minimize', () => {
  if (mainWindow) mainWindow.minimize();
});

ipcMain.on('window-hide', () => {
  if (mainWindow) mainWindow.hide();
});

ipcMain.on('window-request-mode', (event) => {
  event.reply('window-mode-changed', { mode: config.mode });
});

ipcMain.on('window-set-always-on-top', (event, alwaysOnTop) => {
  const mode = alwaysOnTop ? 'overlay' : 'pinned';
  setWindowMode(mode);
});

// Casting command bindings
ipcMain.on('cast-play', (event, deviceId) => {
  if (clientManager) clientManager.play(deviceId);
});

ipcMain.on('cast-pause', (event, deviceId) => {
  if (clientManager) clientManager.pause(deviceId);
});

ipcMain.on('cast-next', (event, deviceId) => {
  if (clientManager) clientManager.playNext(deviceId);
});

ipcMain.on('cast-prev', (event, deviceId) => {
  if (clientManager) clientManager.playPrev(deviceId);
});

ipcMain.on('cast-seek', (event, { deviceId, seconds }) => {
  if (clientManager) clientManager.seek(deviceId, seconds);
});

ipcMain.on('cast-set-volume', (event, { deviceId, level }) => {
  if (clientManager) clientManager.setSpeakerVolume(deviceId, level);
});

ipcMain.on('cast-request-update', (event) => {
  if (clientManager) {
    const sessions = clientManager.getActiveSessions();
    const processedSessions = processArtworkCache(sessions);
    event.reply('cast-sessions-update', processedSessions);
  }
});

app.whenReady().then(() => {
  createWindow();
  setupTray();
  applyStartupSetting();

  // Initialize cast subsystem
  discovery = new CastDiscovery();
  clientManager = new CastClientManager(discovery);

  clientManager.on('sessions-update', (sessions) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      const processedSessions = processArtworkCache(sessions);
      mainWindow.webContents.send('cast-sessions-update', processedSessions);

      // Self-minimize transition logic
      const hasPlayingSession = processedSessions.some(s => s.active && s.media && s.media.isPlaying);
      if (hasPlayingSession !== lastPlayingState) {
        lastPlayingState = hasPlayingSession;
        if (!hasPlayingSession) {
          console.log('[Main] Transitioned to idle (nothing playing). Hiding widget to tray.');
          mainWindow.hide();
        } else {
          console.log('[Main] Transitioned to active stream. Restoring widget window.');
          mainWindow.showInactive();
        }
      }
    }
  });

  clientManager.start();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow();
  }
});
