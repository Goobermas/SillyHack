'use strict';
const { app, BrowserWindow, ipcMain, session, dialog, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { autoUpdater } = require('electron-updater');

const GAME_URL = 'https://www.clutcher.io/';
const GAME_ORIGIN = new URL(GAME_URL).origin;
const PROFILE = 'persist:silly-game';
let launcher, gameWindow;
let updateStatus = 'Updater not configured';
let modStatus = { silly: 'Off', valve: 'Off' };
function updateModStatus(key, message) {
  modStatus[key] = message;
  console.log(`[Silly Desktop] ${key}: ${message}`);
  if (launcher && !launcher.isDestroyed()) launcher.webContents.send('mods:status', modStatus);
}

const configFile = () => path.join(app.getPath('userData'), 'launcher-settings.json');
const defaults = { hardwareAcceleration: true, autoUpdates: false, closeLauncherOnPlay: false, enableSilly: false, enableValveRestore: false };
function settings() {
  try { return { ...defaults, ...JSON.parse(fs.readFileSync(configFile(), 'utf8')) }; }
  catch { return { ...defaults }; }
}
function saveSettings(input) {
  const old = settings();
  const next = Object.fromEntries(Object.keys(defaults).map(key => [key, typeof input[key] === 'boolean' ? input[key] : old[key]]));
  fs.writeFileSync(configFile(), JSON.stringify(next, null, 2));
  return next;
}
function sendUpdate(status) {
  updateStatus = status;
  if (launcher && !launcher.isDestroyed()) launcher.webContents.send('update-status', status);
}
function gameSession() { return session.fromPartition(PROFILE); }
// Keep OAuth and game links in the isolated, persistent game profile.
// Do not send login redirects to the user's default browser.
function isAllowedWebURL(value) {
  try { return new URL(value).protocol === 'https:'; }
  catch { return false; }
}
function secureAuthWindow(contents) {
  contents.setWindowOpenHandler(({ url }) => {
    if (!isAllowedWebURL(url) && url !== 'about:blank') return { action: 'deny' };
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        width: 540, height: 740, minWidth: 400, minHeight: 500,
        title: 'Silly Desktop — Sign in',
        autoHideMenuBar: true, backgroundColor: '#0d1520',
        webPreferences: {
          partition: PROFILE, nodeIntegration: false,
          contextIsolation: true, sandbox: true
        }
      }
    };
  });
  // An authentication provider may legitimately be on a different HTTPS origin.
  // Do not redirect it to the OS browser. Reject non-web navigation instead.
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedWebURL(url)) event.preventDefault();
  });
  contents.on('did-create-window', child => {
    // Redirects and cookies must remain in the SAME persistent game session.
    secureAuthWindow(child.webContents);
    child.setMenuBarVisibility(false);
    child.on('closed', () => {
      if (gameWindow && !gameWindow.isDestroyed()) gameWindow.focus();
    });
  });
}

// Bounded asset-download compatibility shim for the original Valve Restore userscript.
// This is NOT a general proxy: requests are restricted to the public asset CDN.
const VALVE_CDN_ORIGIN = 'https://goobermas.github.io/';
function allowedValveAsset(value) {
  try {
    const u = new URL(value);
    return u.origin === VALVE_CDN_ORIGIN &&
      u.pathname.startsWith('/') &&
      !u.username && !u.password;
  } catch { return false; }
}
// No redirects to other hosts, no cookies, and a firm download size limit.
async function downloadValveAsset(value) {
  if (!allowedValveAsset(value)) throw new Error('Valve Restore asset URL is not permitted.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await net.fetch(value, { method: 'GET', credentials: 'omit', redirect: 'manual', signal: controller.signal });
    if (!response.ok) return { status: response.status, bytes: [] };
    const length = Number(response.headers.get('content-length'));
    if (length > 24 * 1024 * 1024) throw new Error('Asset exceeds size limit.');
    const body = response.body;
    if (!body) throw new Error('Empty asset response.');
    const reader = body.getReader();
    const chunks = []; let total = 0;
    for (;;) {
      const { value: chunk, done } = await reader.read();
      if (done) break;
      total += chunk.byteLength;
      if (total > 24 * 1024 * 1024) { controller.abort(); throw new Error('Asset exceeds size limit.'); }
      chunks.push(chunk);
    }
    const out = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.byteLength; }
    return { status: response.status, bytes: Array.from(out) };
  } finally { clearTimeout(timer); }
}
// Community modules are downloaded from the repository at every game launch.
// Last successfully verified versions are retained for transient network outages.
// URLs are hardcoded to prevent the web page from selecting arbitrary code sources.
const MOD_URLS = Object.freeze({
  silly: 'https://raw.githubusercontent.com/Goobermas/SillyHack/refs/heads/main/silly.js',
  valve: 'https://raw.githubusercontent.com/Goobermas/SillyHack/refs/heads/main/valverestore.js'
});
const MAX_MOD_BYTES = 8 * 1024 * 1024;
function modCachePath(key) {
  return path.join(app.getPath('userData'), 'downloaded-mods', `${key}.js`);
}
function validateModSource(key, source) {
  if (typeof source !== 'string' || source.length < 100 || Buffer.byteLength(source, 'utf8') > MAX_MOD_BYTES) {
    throw new Error(`${key}: downloaded source is empty or exceeds the size limit.`);
  }
  // Syntax-check before persisting, so an invalid response can't overwrite a working cache.
  new vm.Script(source, { filename: `${key}.js` });
  return source;
}
async function fetchMod(key) {
  const url = MOD_URLS[key];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await net.fetch(url, {
      method: 'GET', redirect: 'manual', credentials: 'omit', signal: controller.signal,
      headers: { 'Cache-Control': 'no-cache', 'Accept': 'text/plain' }
    });
    if (response.status !== 200) throw new Error(`GitHub returned HTTP ${response.status}`);
    const size = Number(response.headers.get('content-length'));
    if (size > MAX_MOD_BYTES) throw new Error('File exceeds 8 MB maximum.');
    if (!response.body) throw new Error('Empty download response.');
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_MOD_BYTES) { controller.abort(); throw new Error('File exceeds 8 MB maximum.'); }
      chunks.push(Buffer.from(value));
    }
    const source = validateModSource(key, Buffer.concat(chunks).toString('utf8'));
    const file = modCachePath(key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tempFile = `${file}.new`;
    try {
      fs.writeFileSync(tempFile, source, 'utf8');
      fs.renameSync(tempFile, file);
    } finally {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    }
    console.log(`[Silly Desktop] ${key} updated from GitHub (${total} bytes)`);
    return source;
  } finally {
    clearTimeout(timer);
  }
}
async function loadMod(key) {
  try { return await fetchMod(key); }
  catch (error) {
    const cached = modCachePath(key);
    if (fs.existsSync(cached)) {
      try {
        const source = validateModSource(key, fs.readFileSync(cached, 'utf8'));
        console.warn(`[Silly Desktop] GitHub unavailable for ${key}; using last downloaded version:`, error.message);
        return source;
      } catch (cacheError) { console.warn(`[Silly Desktop] Corrupt cached ${key}:`, cacheError.message); }
    }
    throw new Error(`Unable to download ${key} from GitHub and no usable cached copy exists: ${error.message}`);
  }
}
const valveShim = String.raw`(() => {
  if (window.top !== window || !/^(www\.)?clutcher\.io$/i.test(location.hostname)) return;
  if (typeof window.GM_registerMenuCommand !== 'function') window.GM_registerMenuCommand = () => 0;
  window.GM_xmlhttpRequest = function(opts) {
    let stopped = false, timeoutHandle;
    const finish = (kind, value) => { if (!stopped) { stopped = true; clearTimeout(timeoutHandle); try { opts[kind]?.(value); } catch(e) { console.error(e); } } };
    const timeout = Math.min(Math.max(Number(opts.timeout) || 20000, 1000), 30000);
    timeoutHandle = setTimeout(() => finish('ontimeout'), timeout);
    window.__sillyValveBridge.download(opts.url).then(r => {
      if (stopped) return;
      const response = new Uint8Array(r.bytes).buffer;
      finish('onload', { status: r.status, response, responseText: '' });
    }).catch(e => { console.warn('[Silly Desktop] Valve asset:', e); finish('onerror', { error: String(e) }); });
    return { abort() { finish('onabort'); } };
  };
})();`;

// Tampermonkey-style document-start, page-world injection via Chromium's
// extension content scripts. CDP debugger injection is intentionally unused:
// its navigation/target lifecycle was causing blank game windows.
function mainWorldSource(key, script) {
  return `(() => {
    if (!/^(www\.)?clutcher\.io$/i.test(location.hostname) || window.top !== window) return;
    window.__sillyDesktopModState ||= Object.create(null);
    if (window.__sillyDesktopModState[${JSON.stringify(key)}] === 'executed') return;
    try {
      ${key === 'valve' ? 'window.unsafeWindow = window; var unsafeWindow = window;' : ''}
      ${script}
      window.__sillyDesktopModState[${JSON.stringify(key)}] = 'executed';
      console.info('[Silly Desktop] ${key} userscript evaluated');
    } catch (error) {
      window.__sillyDesktopModState[${JSON.stringify(key)}] = 'ERROR: ' + (error?.message || String(error));
      console.error('[Silly Desktop] ${key} userscript failed', error);
    }
  })();\n//# sourceURL=silly-desktop-${key}.js`;
}
let extensionId = null;
async function installSelectedMods(_contents, choices) {
  const keys = [choices.enableValveRestore && 'valve', choices.enableSilly && 'silly'].filter(Boolean);
  modStatus = { silly: choices.enableSilly ? 'Downloading' : 'Off', valve: choices.enableValveRestore ? 'Downloading' : 'Off' };
  if (launcher && !launcher.isDestroyed()) launcher.webContents.send('mods:status', modStatus);
  const extensions = gameSession().extensions;
  if (extensionId) {
    try { extensions.removeExtension(extensionId); } catch (e) { console.warn('[Silly Desktop] Previous extension cleanup:', e.message); }
    extensionId = null;
  }
  if (!keys.length) return;
  const sources = {};
  for (const key of keys) {
    try {
      sources[key] = await loadMod(key);
      updateModStatus(key, `Downloaded (${Math.round(Buffer.byteLength(sources[key]) / 1024)} KB)`);
    } catch (error) {
      updateModStatus(key, 'Download error: ' + error.message);
      throw error;
    }
  }
  const extensionPath = path.join(app.getPath('userData'), 'silly-document-start-extension');
  fs.mkdirSync(extensionPath, { recursive: true });
  const scripts = [];
  if (keys.includes('valve')) {
    fs.writeFileSync(path.join(extensionPath, 'valve-shim.js'), valveShim, 'utf8');
    scripts.push('valve-shim.js');
  }
  for (const key of keys) {
    const filename = `mod-${key}.js`;
    fs.writeFileSync(path.join(extensionPath, filename), mainWorldSource(key, sources[key]), 'utf8');
    scripts.push(filename);
  }
  const manifest = {
    manifest_version: 3,
    name: 'Silly Desktop Local Userscript Runner',
    version: '0.1.6',
    description: 'Runs selected locally cached community scripts at document start.',
    content_scripts: [{
      matches: ['https://clutcher.io/*', 'https://www.clutcher.io/*'],
      js: scripts,
      run_at: 'document_start',
      world: 'MAIN',
      all_frames: false
    }]
  };
  fs.writeFileSync(path.join(extensionPath, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
  try {
    // loadExtension must finish before loadURL, and uses the same persistent
    // partition as the Clutcher webContents. No debugger attach or navigation.
    const loaded = await extensions.loadExtension(extensionPath, { allowFileAccess: false });
    extensionId = loaded.id;
    for (const key of keys) updateModStatus(key, 'Registered at document start');
    console.log('[Silly Desktop] Extension loaded:', loaded.id, scripts.join(', '));
  } catch (error) {
    for (const key of keys) updateModStatus(key, 'Extension error: ' + error.message);
    throw error;
  }
}
async function verifySelectedMods(contents, choices) {
  const keys = [choices.enableValveRestore && 'valve', choices.enableSilly && 'silly'].filter(Boolean);
  if (!keys.length || contents.isDestroyed()) return;
  let result;
  try {
    result = await contents.executeJavaScript(`({ state: window.__sillyDesktopModState || {}, sillyGui: !!document.getElementById('sillyv3-host'), sillyHook: !!window.__clutcherHeldSkinGUI })`, true);
  } catch (e) {
    for (const key of keys) updateModStatus(key, 'Verification failed: ' + e.message);
    return;
  }
  for (const key of keys) {
    const reported = result.state[key];
    if (reported === 'executed') {
      updateModStatus(key, key === 'silly' && !result.sillyGui ? 'Script evaluated; GUI not found (check game console)' : 'Script evaluated in game');
    } else {
      updateModStatus(key, reported || 'NOT injected — check game console');
    }
  }
}

async function launchGame() {
  if (gameWindow && !gameWindow.isDestroyed()) { gameWindow.focus(); return; }
  gameWindow = new BrowserWindow({
    width: 1440, height: 900, minWidth: 800, minHeight: 540,
    title: 'Silly Desktop — Clutcher', backgroundColor: '#0d1520',
    autoHideMenuBar: true,
    webPreferences: { partition: PROFILE, preload: path.join(__dirname, 'game-preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  secureAuthWindow(gameWindow.webContents);
  gameWindow.webContents.on('did-fail-load', (_event, code, description, validatedURL, isMainFrame) => {
    if (isMainFrame && code !== -3) console.error('[Silly Desktop] Game navigation failed:', code, description, validatedURL);
  });
  gameWindow.on('closed', () => {
    gameWindow = null;
    if (launcher && !launcher.isDestroyed()) launcher.show();
  });
  try {
    // Mods are optional: an injection failure must never prevent Clutcher from loading.
    try {
      await installSelectedMods(gameWindow.webContents, settings());
    } catch (modError) {
      console.warn('[Silly Desktop] Mods unavailable; launching unmodified game:', modError);
    }
    console.log('[Silly Desktop] Navigating to game');
    await gameWindow.loadURL(GAME_URL);
    console.log('[Silly Desktop] Game navigation completed');
    // Allow DOMContentLoaded-based menus to mount before inspecting the page.
    setTimeout(() => {
      if (gameWindow && !gameWindow.isDestroyed()) verifySelectedMods(gameWindow.webContents, settings()).catch(console.error);
    }, 2500);
    if (settings().closeLauncherOnPlay) launcher.hide();
  } catch (error) {
    if (gameWindow && !gameWindow.isDestroyed()) gameWindow.close();
    dialog.showErrorBox('Silly Desktop - Launch failed', String(error.message || error));
    throw error;
  }
}
function initUpdater() {
  const { updateRepository } = require('../update-config.json');
  if (!updateRepository || !/^[\w.-]+\/[\w.-]+$/.test(updateRepository)) return;
  const [owner, repo] = updateRepository.split('/');
  autoUpdater.setFeedURL({ provider: 'github', owner, repo });
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate('Checking for launcher updates…'));
  autoUpdater.on('update-available', info => sendUpdate(`Downloading v${info.version}…`));
  autoUpdater.on('update-not-available', () => sendUpdate('Launcher up to date'));
  autoUpdater.on('download-progress', info => sendUpdate(`Downloading update: ${Math.round(info.percent)}%`));
  autoUpdater.on('update-downloaded', info => sendUpdate(`v${info.version} ready — restart app to install`));
  autoUpdater.on('error', error => sendUpdate(`Update error: ${error.message}`));
  if (settings().autoUpdates && app.isPackaged) autoUpdater.checkForUpdates().catch(e => sendUpdate(`Update error: ${e.message}`));
}
if (!settings().hardwareAcceleration) app.disableHardwareAcceleration();
app.whenReady().then(() => {
  launcher = new BrowserWindow({
    width: 930, height: 650, minWidth: 760, minHeight: 570,
    title: 'Silly Desktop', backgroundColor: '#111823', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), nodeIntegration: false, contextIsolation: true, sandbox: true }
  });
  launcher.loadFile(path.join(__dirname, 'launcher.html'));
  launcher.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  ipcMain.handle('settings:get', () => settings());
  ipcMain.handle('mods:status', () => modStatus);
  ipcMain.handle('settings:save', (_event, value) => saveSettings(value || {}));
  ipcMain.handle('game:play', () => launchGame().then(() => ({ok:true})).catch(e => ({ok:false,error:e.message})));
  ipcMain.handle('valve:download', (event, url) => {
    if (event.sender !== gameWindow?.webContents || !settings().enableValveRestore) throw new Error('Mod bridge unavailable.');
    if (!/^https:\/\/(?:www\.)?clutcher\.io\//i.test(event.senderFrame?.url || '')) throw new Error('Game origin required.');
    return downloadValveAsset(url);
  });
  ipcMain.handle('cache:clear', async () => {
    if (gameWindow && !gameWindow.isDestroyed()) return { ok: false, error: 'Close the game first.' };
    await gameSession().clearCache();
    return { ok: true, message: 'HTTP cache cleared. Saved login and settings preserved.' };
  });
  ipcMain.handle('cache:reset', async () => {
    if (gameWindow && !gameWindow.isDestroyed()) return { ok: false, error: 'Close the game first.' };
    const result = await dialog.showMessageBox(launcher, {
      type: 'warning', buttons: ['Cancel', 'Reset browser profile'], defaultId: 0, cancelId: 0,
      title: 'Reset game profile?',
      message: 'This clears cached assets AND site data.',
      detail: 'You will be logged out. Game preferences saved by the website may be lost.'
    });
    if (result.response !== 1) return { ok: false, error: 'Cancelled.' };
    await gameSession().clearData();
    return { ok: true, message: 'Browser profile reset. Restart the game to redownload assets.' };
  });
  ipcMain.handle('cache:size', () => gameSession().getCacheSize());
  ipcMain.handle('updates:status', () => updateStatus);
  ipcMain.handle('updates:check', async () => {
    if (!app.isPackaged) return 'Update checks require an installed build.';
    if (!/^\w/.test(require('../update-config.json').updateRepository || '')) return 'Set updateRepository in update-config.json to enable updates.';
    try { await autoUpdater.checkForUpdates(); return 'Checking for updates…'; }
    catch (e) { return `Update error: ${e.message}`; }
  });
  initUpdater();
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
