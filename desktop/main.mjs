import { app, BrowserWindow, dialog, session, shell } from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
import { delimiter, join } from 'node:path';

const host = '127.0.0.1';
const defaultPort = 15187;
let origin;
let playerWindow;
let quitting = false;

async function startServer() {
  const dataDirectory = join(app.getPath('userData'), 'server');
  await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
  try { process.loadEnvFile(join(dataDirectory, '.env')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const port = Number(process.env.GROOVEBOX_DESKTOP_PORT ?? defaultPort);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('桌面版端口须为 1024 至 65535 之间的整数。');
  origin = `http://${host}:${port}`;
  const token = randomBytes(32).toString('hex');
  process.env.GROOVEBOX_DESKTOP_TOKEN = token;
  process.env.GROOVEBOX_DATA_DIR = dataDirectory;
  process.env.HOST = host;
  process.env.PORT = String(port);
  process.env.PATH = [process.env.PATH, '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).join(delimiter);
  const { server } = await import('../server/index.mjs');
  delete process.env.GROOVEBOX_DESKTOP_TOKEN;
  const listening = once(server, 'listening');
  server.listen(port, host);
  await listening;

  session.defaultSession.webRequest.onBeforeSendHeaders((details, callback) => {
    const { requestHeaders } = details;
    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === 'x-groovebox-desktop') delete requestHeaders[name];
    }
    if (details.url.startsWith(origin + '/')) requestHeaders['X-Groovebox-Desktop'] = token;
    callback({ requestHeaders });
  });
  const playerPermissions = new Set(['clipboard-sanitized-write', 'fullscreen', 'persistent-storage', 'screen-wake-lock']);
  session.defaultSession.setPermissionCheckHandler((_contents, permission, requestingOrigin) =>
    requestingOrigin === origin && playerPermissions.has(permission));
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(URL.parse(details.requestingUrl)?.origin === origin && playerPermissions.has(permission));
  });
}

async function openPlayer() {
  if (playerWindow) {
    if (playerWindow.isMinimized()) playerWindow.restore();
    playerWindow.show();
    return playerWindow.focus();
  }
  const window = new BrowserWindow({
    width: 1360,
    height: 900,
    minWidth: 420,
    minHeight: 620,
    backgroundColor: '#111113',
    show: false,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  playerWindow = window;
  window.on('close', event => {
    if (process.platform === 'darwin' && !quitting) {
      event.preventDefault();
      window.hide();
    }
  });
  window.once('closed', () => { playerWindow = undefined; });
  window.once('ready-to-show', () => window.show());

  // OAuth returns through the same browser session that started authorization.
  const guardNavigation = event => {
    const url = URL.parse(event.url);
    if (url?.origin !== origin && url?.protocol !== 'https:') event.preventDefault();
  };
  window.webContents.on('will-navigate', guardNavigation);
  window.webContents.on('will-redirect', guardNavigation);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (URL.parse(url)?.protocol === 'https:') void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  await window.loadURL(origin);
}

function startupError(error) {
  console.error(error);
  const message = error.code === 'EADDRINUSE'
    ? `端口 ${error.port} 已被占用。请关闭占用该端口的程序，然后重新打开 Groovebox。`
    : error.message;
  dialog.showErrorBox('Groovebox 无法启动', message);
  app.exit(1);
}

app.setName('Groovebox');
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('before-quit', () => { quitting = true; });
  // macOS window-close hides the renderer so playback and downloads can continue.
  // Explicit Quit permits the window to close and releases the private server.
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.whenReady().then(async () => {
    await startServer();
    await openPlayer();
    app.on('activate', () => { void openPlayer().catch(startupError); });
    app.on('second-instance', () => { void openPlayer().catch(startupError); });
  }).catch(startupError);
}
