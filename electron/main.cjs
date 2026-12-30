const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

let mainWindow = null;
let serverProc = null;
let isQuitting = false;

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) {
  app.quit();
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3000;
      srv.close(() => resolve(port));
    });
  });
}

function waitForHealth(port, timeoutMs = 20000) {
  const startedAt = Date.now();
  return new Promise((resolve, reject) => {
    const ping = () => {
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error('Local PalForge backend did not respond in time.'));
        return;
      }
      const req = http.get(
        { host: '127.0.0.1', port, path: '/api/health', timeout: 1500 },
        (res) => {
          res.resume();
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 500) {
            resolve();
          } else {
            setTimeout(ping, 200);
          }
        },
      );
      req.on('error', () => setTimeout(ping, 200));
      req.on('timeout', () => {
        req.destroy();
        setTimeout(ping, 200);
      });
    };
    ping();
  });
}

function resolveBridgeBinary() {
  if (process.platform === 'win32') {
    const packaged = path.join(process.resourcesPath || '', 'bin', 'palforge-bridge.exe');
    if (fs.existsSync(packaged)) return packaged;
  }
  const unixPackaged = path.join(process.resourcesPath || '', 'bin', 'palforge-bridge');
  if (fs.existsSync(unixPackaged)) return unixPackaged;
  return '';
}

function startLocalServer(port) {
  const appRoot = app.getAppPath();
  const serverEntry = path.join(appRoot, 'dist-server', 'server.mjs');
  const distDir = path.join(appRoot, 'dist');
  const backupDir = path.join(app.getPath('userData'), 'backups');
  const bridgeBin = resolveBridgeBinary();

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    PORT: String(port),
    PALFORGE_APP_ROOT: app.isPackaged ? process.resourcesPath : appRoot,
    PALFORGE_DIST_DIR: distDir,
    PALFORGE_BACKUP_DIR: backupDir,
    ...(bridgeBin ? { PALFORGE_BRIDGE_BIN: bridgeBin } : {}),
  };

  let lastStderr = '';
  serverProc = spawn(process.execPath, [serverEntry], {
    cwd: app.isPackaged ? app.getPath('userData') : appRoot,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  serverProc.stderr.on('data', (chunk) => {
    lastStderr = `${lastStderr}${String(chunk)}`.slice(-2000);
  });

  serverProc.on('exit', (code) => {
    if (!isQuitting && code !== 0 && code !== null) {
      dialog.showErrorBox(
        'PalForge Backend Stopped',
        `The local save engine exited unexpectedly (code ${code}).\n\n${lastStderr.trim()}`,
      );
      app.quit();
    }
  });
}

function stopLocalServer() {
  if (serverProc && !serverProc.killed) {
    try {
      serverProc.kill();
    } catch {
      // ignore teardown errors
    }
    serverProc = null;
  }
}

async function createWindow() {
  const port = await getFreePort();
  startLocalServer(port);
  await waitForHealth(port);

  const iconPath = path.join(__dirname, '..', 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 680,
    title: 'PalForge',
    backgroundColor: '#0d1017',
    autoHideMenuBar: true,
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedOrigin = `http://127.0.0.1:${port}`;
    if (!targetUrl.startsWith(allowedOrigin)) {
      event.preventDefault();
      if (targetUrl.startsWith('http://') || targetUrl.startsWith('https://')) {
        void shell.openExternal(targetUrl);
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.on('before-quit', () => {
  isQuitting = true;
  stopLocalServer();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.whenReady().then(() => {
  createWindow().catch((err) => {
    dialog.showErrorBox(
      'PalForge Failed to Start',
      err instanceof Error ? err.message : String(err),
    );
    app.quit();
  });
});
