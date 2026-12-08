'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');
const { app, BrowserWindow, Menu, dialog, ipcMain, protocol, shell } = require('electron');
const { createDesktopFSService } = require('./fs-service.cjs');
const { createLanRoomService } = require('./lan-room.cjs');
const { createGitSyncService } = require('./git-sync.cjs');

const isMac = process.platform === 'darwin';
const repoRoot = path.resolve(__dirname, '..', '..');

function resolveAppVersion() {
  for (const candidate of [
    path.join(process.resourcesPath || '', 'app-web', 'VERSION'),
    path.join(repoRoot, 'VERSION'),
    path.join(__dirname, 'package.json')
  ]) {
    try {
      if (candidate.endsWith('.json')) return JSON.parse(fs.readFileSync(candidate, 'utf8')).version;
      if (fs.existsSync(candidate)) return fs.readFileSync(candidate, 'utf8').trim();
    } catch {}
  }
  return '10.1.2';
}

function resolveWebRoot() {
  const packaged = path.join(process.resourcesPath || '', 'app-web');
  if (fs.existsSync(path.join(packaged, 'Stagebook.html'))) return packaged;
  const devDist = path.join(repoRoot, 'dist');
  if (fs.existsSync(path.join(devDist, 'Stagebook.html'))) return devDist;
  throw new Error('Stagebook.html not found. Run `python3 build.py` at the repository root first.');
}

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'stagebook',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

const appVersion = resolveAppVersion();
process.env.STAGEBOOK_APP_VERSION = appVersion;

let mainWindow = null;
let fsService = null;
let lanRoomService = null;
let gitSyncService = null;
let isDirty = false;
let connectedFolderId = null;
let allowingClose = false;
let webReady = false;
const pendingOpenPaths = [];

function windowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function loadWindowBounds() {
  try {
    const data = JSON.parse(fs.readFileSync(windowStatePath(), 'utf8'));
    if (Number.isFinite(data.width) && Number.isFinite(data.height)) {
      return {
        width: Math.max(760, Math.min(3840, data.width)),
        height: Math.max(560, Math.min(2160, data.height)),
        x: Number.isFinite(data.x) ? data.x : undefined,
        y: Number.isFinite(data.y) ? data.y : undefined
      };
    }
  } catch {}
  return { width: 1400, height: 880 };
}

function saveWindowBounds(win) {
  if (!win || win.isDestroyed() || win.isMaximized() || win.isFullScreen()) return;
  try {
    fsService.saveBufferAtomic(windowStatePath(), Buffer.from(JSON.stringify(win.getBounds(), null, 2) + '\n', 'utf8'));
  } catch {}
}

function sendCommand(cmd) {
  if (!mainWindow || mainWindow.isDestroyed() || !webReady) return;
  mainWindow.webContents.send('stagebook:command', cmd);
}

function openExternalPath(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return;
  const stat = fs.statSync(filePath);
  if (stat.isDirectory()) {
    sendCommand({ type: 'open-recent', path: filePath });
  } else if (filePath.toLowerCase().endsWith('.zip')) {
    sendCommand({ type: 'open-zip-path', path: filePath });
  }
}

function buildApplicationMenu() {
  const recents = fsService ? fsService.recentProjects() : [];
  const recentSubmenu = recents.length
    ? [
        ...recents.map(entry => ({
          label: `${entry.label} — ${entry.name}`,
          click: () => sendCommand({ type: 'open-recent', path: entry.path })
        })),
        { type: 'separator' },
        {
          label: 'Clear Recent',
          click: () => {
            fsService.clearRecent();
            buildApplicationMenu();
          }
        }
      ]
    : [{ label: 'No Recent Productions', enabled: false }];

  const template = [
    ...(isMac
      ? [{
          label: 'Stagebook',
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { label: 'Appearance…', accelerator: 'CmdOrCtrl+,', click: () => sendCommand({ type: 'appearance' }) },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        { label: 'Storage Manager…', accelerator: 'CmdOrCtrl+Alt+L', click: () => sendCommand({ type: 'storage-manager' }) },
        { label: 'Team Sync & Rehearsal Room…', accelerator: 'CmdOrCtrl+Alt+T', click: () => sendCommand({ type: 'team-sync' }) },
        { label: 'Open App Storage', click: () => sendCommand({ type: 'open-app-storage' }) },
        { label: isMac ? 'Reveal App Storage in Finder' : 'Reveal App Storage in Explorer', click: () => sendCommand({ type: 'reveal-storage' }) },
        { type: 'separator' },
        { label: 'Open Production Folder…', accelerator: 'CmdOrCtrl+O', click: () => sendCommand({ type: 'open-folder' }) },
        { label: 'Open Production ZIP…', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendCommand({ type: 'open-zip' }) },
        { label: 'Open Recent', submenu: recentSubmenu },
        { type: 'separator' },
        { label: 'Save', accelerator: 'CmdOrCtrl+S', click: () => sendCommand({ type: 'save' }) },
        { label: 'Save to Folder…', accelerator: 'CmdOrCtrl+Shift+S', click: () => sendCommand({ type: 'save-folder' }) },
        { label: 'Export Library ZIP…', accelerator: 'CmdOrCtrl+Alt+S', click: () => sendCommand({ type: 'save-copy' }) },
        { label: 'Share with Cast…', accelerator: 'CmdOrCtrl+Shift+E', click: () => sendCommand({ type: 'export-cast' }) },
        { type: 'separator' },
        { label: 'Reload from Folder', accelerator: 'CmdOrCtrl+R', click: () => sendCommand({ type: 'reload' }) },
        {
          label: isMac ? 'Reveal Production Folder in Finder' : 'Reveal Production Folder in Explorer',
          enabled: Boolean(connectedFolderId),
          click: () => sendCommand({ type: 'reveal-folder' })
        },
        { type: 'separator' },
        ...(isMac ? [{ role: 'close' }] : [{ label: 'Appearance…', accelerator: 'CmdOrCtrl+,', click: () => sendCommand({ type: 'appearance' }) }, { role: 'quit' }])
      ]
    },
    {
      label: 'Edit',
      submenu: [
        // Standard clipboard roles; Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z pass through to Stagebook & inputs.
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
        { type: 'separator' },
        { label: 'Search Production…', accelerator: 'CmdOrCtrl+K', click: () => sendCommand({ type: 'search' }) }
      ]
    },
    {
      label: 'View',
      submenu: [
        { label: 'Edit', accelerator: 'CmdOrCtrl+1', click: () => sendCommand({ type: 'mode-edit' }) },
        { label: 'Walkthrough', accelerator: 'CmdOrCtrl+2', click: () => sendCommand({ type: 'mode-rehearse' }) },
        { label: 'Sing', accelerator: 'CmdOrCtrl+3', click: () => sendCommand({ type: 'mode-sing' }) },
        { label: 'Rehearsal Video', accelerator: 'CmdOrCtrl+4', click: () => sendCommand({ type: 'mode-song-video' }) },
        { label: 'Light Cues', accelerator: 'CmdOrCtrl+5', click: () => sendCommand({ type: 'mode-reminder' }) },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: isMac
        ? [{ role: 'minimize' }, { role: 'zoom' }, { type: 'separator' }, { role: 'front' }]
        : [{ role: 'minimize' }, { role: 'close' }]
    },
    {
      label: 'Help',
      submenu: [
        { label: 'Quick Guide', click: () => sendCommand({ type: 'mode-guide' }) },
        { label: 'Shortcuts & Context Menus', click: () => sendCommand({ type: 'edit-shortcuts' }) },
        { label: 'Stagebook Help & AI Guide', click: () => sendCommand({ type: 'help' }) }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function confirmUnsavedClose(win) {
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    buttons: ['Save', "Don't Save", 'Cancel'],
    defaultId: 0,
    cancelId: 2,
    message: 'You have unsaved changes in Stagebook.',
    detail: 'Save your changes before closing, or discard them to close without saving.'
  });
  if (response === 1) return true;
  if (response === 2) return false;
  try {
    const result = await win.webContents.executeJavaScript('window.StagebookDesktopBridge.saveBeforeClose()');
    return Boolean(result?.saved) || !isDirty;
  } catch {
    return !isDirty;
  }
}

function registerIPC() {
  ipcMain.handle('stagebook:pickDirectory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return null;
    return fsService.registerDirectory(result.filePaths[0]);
  });

  ipcMain.handle('stagebook:openDirectoryByPath', (_event, dirPath) => fsService.openDirectoryByPath(dirPath));

  ipcMain.handle('stagebook:openZipFile', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Stagebook Production ZIP', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    const filePath = result.filePaths[0];
    const buf = fs.readFileSync(filePath);
    return { name: path.basename(filePath), base64: buf.toString('base64') };
  });

  ipcMain.handle('stagebook:openZipAsDirectory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: [{ name: 'Stagebook Production ZIP', extensions: ['zip'] }]
    });
    if (result.canceled || !result.filePaths.length) return null;
    return fsService.extractZipFileToTempDir(result.filePaths[0]);
  });
  ipcMain.handle('stagebook:extractZipByPath', (_event, zipPath) => fsService.extractZipFileToTempDir(zipPath));
  ipcMain.handle('stagebook:releaseTempDirectory', (_event, dirId) => fsService.releaseTempDirectory(dirId));

  ipcMain.handle('stagebook:listDirectory', (_event, dirId, relPath) => fsService.listDirectory(dirId, relPath));
  ipcMain.handle('stagebook:statPath', (_event, dirId, relPath) => fsService.statPath(dirId, relPath));
  ipcMain.handle('stagebook:statFileSize', (_event, dirId, relPath) => {
    const full = fsService.resolveSafePath(dirId, relPath);
    if (!fs.existsSync(full)) return null;
    const st = fs.lstatSync(full);
    return (st.isFile() && !st.isSymbolicLink()) ? st.size : null;
  });
  ipcMain.handle('stagebook:readFile', (_event, dirId, relPath) => fsService.readFile(dirId, relPath));
  ipcMain.handle('stagebook:writeFile', (_event, dirId, relPath, base64) => fsService.writeFile(dirId, relPath, base64));
  ipcMain.handle('stagebook:readTextBatch', (_event, dirId, relPaths) => fsService.readTextBatch(dirId, relPaths));
  ipcMain.handle('stagebook:writeTextBatch', (_event, dirId, entries) => fsService.writeTextBatch(dirId, entries));
  ipcMain.handle('stagebook:beginFileWrite', (_event, dirId, relPath, options) => fsService.beginFileWrite(dirId, relPath, options || {}));
  ipcMain.handle('stagebook:appendFileChunk', (_event, uploadId, base64Chunk) => fsService.appendFileChunk(uploadId, base64Chunk));
  ipcMain.handle('stagebook:commitFileWrite', (_event, uploadId) => fsService.commitFileWrite(uploadId));
  ipcMain.handle('stagebook:abortFileWrite', (_event, uploadId) => fsService.abortFileWrite(uploadId));
  ipcMain.handle('stagebook:copyAssetBetweenDirs', (_event, srcDirId, srcRel, dstDirId, dstRel, options) =>
    fsService.copyAssetBetweenDirs(srcDirId, srcRel, dstDirId, dstRel, options || {})
  );
  ipcMain.handle('stagebook:exportNativeZip', async (_event, spec) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: String(spec?.suggestedName || 'Stagebook.zip')
    });
    if (result.canceled || !result.filePath) return { saved: false, cancelled: true };
    return fsService.writeNativeZipToPath(result.filePath, spec || {});
  });
  ipcMain.handle('stagebook:mkdir', (_event, dirId, relPath) => fsService.mkdir(dirId, relPath));
  ipcMain.handle('stagebook:deletePath', (_event, dirId, relPath) => fsService.deletePath(dirId, relPath));
  ipcMain.handle('stagebook:getStorageInfo', () => fsService.getStorageInfo());
  ipcMain.handle('stagebook:getStorageStats', () => fsService.getStorageStats());
  ipcMain.handle('stagebook:deduplicateStorage', () => fsService.deduplicateStorage());
  ipcMain.handle('stagebook:pruneBackups', (_event, keepCount) => fsService.pruneBackups(keepCount));
  ipcMain.handle('stagebook:changeStorageLocation', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Stagebook App Storage Folder',
      properties: ['openDirectory', 'createDirectory']
    });
    if (result.canceled || !result.filePaths.length) return { cancelled: true };
    return fsService.setStorageLocation(result.filePaths[0], { migrate: true });
  });
  ipcMain.handle('stagebook:resetStorageLocation', () => fsService.resetStorageLocation());
  ipcMain.handle('stagebook:revealStorage', () => {
    const info = fsService.getStorageInfo();
    if (info?.path) shell.openPath(info.path);
    return true;
  });

  ipcMain.handle('stagebook:lanStartRoom', (_event, payload) => lanRoomService.startRoom(payload || {}));
  ipcMain.handle('stagebook:lanStopRoom', () => lanRoomService.stopRoom());
  ipcMain.handle('stagebook:lanGetStatus', () => lanRoomService.getStatus());
  ipcMain.handle('stagebook:lanUpdateLibrary', (_event, payload) => lanRoomService.updateLibrary(payload || {}));
  ipcMain.handle('stagebook:lanStageAsset', (_event, relPath, base64) => lanRoomService.stageAsset(relPath, base64));
  ipcMain.handle('stagebook:lanBroadcastState', (_event, state) => lanRoomService.broadcastState(state || {}));

  const resolveActiveGitDir = () => (connectedFolderId && fsService.getDirectoryPath(connectedFolderId)) || fsService.getStorageInfo().path;
  ipcMain.handle('stagebook:gitSyncStatus', () => gitSyncService.getStatus(resolveActiveGitDir()));
  ipcMain.handle('stagebook:gitSyncInit', (_event, opts) => gitSyncService.initRepo(resolveActiveGitDir(), opts || {}));
  ipcMain.handle('stagebook:gitSyncPull', () => gitSyncService.pull(resolveActiveGitDir()));
  ipcMain.handle('stagebook:gitSyncPush', (_event, opts) => gitSyncService.commitAndPush(resolveActiveGitDir(), opts || {}));

  ipcMain.handle('stagebook:saveDownload', async (_event, filename, base64) => {
    const result = await dialog.showSaveDialog(mainWindow, {
      defaultPath: String(filename || 'Stagebook.zip')
    });
    if (result.canceled || !result.filePath) return { saved: false, cancelled: true };
    fsService.saveBufferAtomic(result.filePath, Buffer.from(String(base64 || ''), 'base64'));
    return { saved: true, path: result.filePath };
  });

  ipcMain.handle('stagebook:revealDirectory', (_event, dirId) => {
    const dirPath = fsService.getDirectoryPath(dirId);
    if (dirPath) shell.showItemInFolder(dirPath);
    return true;
  });

  ipcMain.handle('stagebook:recordRecent', (_event, dirId, label) => {
    fsService.recordRecent(dirId, label);
    buildApplicationMenu();
    return true;
  });

  ipcMain.on('stagebook:setDirtyState', (_event, state) => {
    isDirty = Boolean(state?.dirty);
    const prevFolderId = connectedFolderId;
    connectedFolderId = state?.folderId || null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (isMac) mainWindow.setDocumentEdited(isDirty);
      const showTitle = String(state?.showTitle || '').trim();
      const folderName = String(state?.folderName || '').trim();
      let title = 'Stagebook';
      if (showTitle) title += ` — ${showTitle}`;
      if (folderName) title += ` (${folderName})`;
      if (!isMac && isDirty) title = '• ' + title;
      mainWindow.setTitle(title);
    }
    if (prevFolderId !== connectedFolderId) buildApplicationMenu();
  });
}

function createWindow() {
  const bounds = loadWindowBounds();
  mainWindow = new BrowserWindow({
    ...bounds,
    minWidth: 760,
    minHeight: 560,
    title: 'Stagebook',
    backgroundColor: '#1a1814',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('stagebook://')) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  mainWindow.webContents.on('did-finish-load', () => {
    webReady = true;
    while (pendingOpenPaths.length) {
      openExternalPath(pendingOpenPaths.shift());
    }
  });

  mainWindow.on('resize', () => saveWindowBounds(mainWindow));
  mainWindow.on('move', () => saveWindowBounds(mainWindow));

  mainWindow.on('close', (event) => {
    if (allowingClose || !isDirty) {
      saveWindowBounds(mainWindow);
      return;
    }
    event.preventDefault();
    confirmUnsavedClose(mainWindow).then((shouldClose) => {
      if (shouldClose && mainWindow && !mainWindow.isDestroyed()) {
        allowingClose = true;
        mainWindow.close();
      }
    });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    webReady = false;
  });

  void mainWindow.loadURL('stagebook://app/Stagebook.html');
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const argPath = argv.slice(1).find(a => !a.startsWith('-') && fs.existsSync(a));
    if (argPath) openExternalPath(argPath);
  });

  app.on('open-file', (event, filePath) => {
    event.preventDefault();
    if (webReady) openExternalPath(filePath);
    else pendingOpenPaths.push(filePath);
  });

  app.whenReady().then(() => {
    fsService = createDesktopFSService({ stateDir: app.getPath('userData') });
    const webRoot = resolveWebRoot();
    lanRoomService = createLanRoomService({
      fsService,
      getHtmlPath: () => path.join(webRoot, 'Stagebook.html'),
      appVersion,
      onStateChange: (status) => sendCommand({ type: 'lan-status', status })
    });
    gitSyncService = createGitSyncService({ fsService });
    const mimeByExt = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.mp3': 'audio/mpeg',
      '.m4a': 'audio/mp4',
      '.wav': 'audio/wav',
      '.ogg': 'audio/ogg',
      '.aac': 'audio/aac',
      '.mp4': 'video/mp4',
      '.webm': 'video/webm',
      '.mov': 'video/quicktime'
    };

    protocol.handle('stagebook', (request) => {
      const parsed = new URL(request.url);
      if (parsed.hostname === 'asset' || parsed.pathname.startsWith('/__stagebook_asset__/')) {
        try {
          const allSegs = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
          const segs = allSegs[0] === '__stagebook_asset__' ? allSegs.slice(1) : allSegs;
          if (segs.length < 2) return new Response('Not found', { status: 404 });
          const dirId = segs[0];
          const relPath = segs.slice(1).join('/');
          const full = fsService.resolveSafePath(dirId, relPath);
          if (!fs.existsSync(full)) return new Response('Not found', { status: 404 });
          const st = fs.lstatSync(full);
          if (!st.isFile() || st.isSymbolicLink()) return new Response('Not found', { status: 404 });
          const total = st.size;
          const ext = path.extname(full).toLowerCase();
          const contentType = mimeByExt[ext] || 'application/octet-stream';
          const rangeHeader = request.headers.get('range');
          if (rangeHeader && total > 0) {
            const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
            if (m) {
              let start = m[1] ? Number(m[1]) : 0;
              let end = m[2] ? Number(m[2]) : total - 1;
              if (!m[1] && m[2]) {
                const suffix = Number(m[2]);
                start = Math.max(0, total - suffix);
                end = total - 1;
              }
              end = Math.min(end, total - 1);
              if (start >= 0 && start <= end && start < total) {
                const stream = fs.createReadStream(full, { start, end });
                return new Response(Readable.toWeb(stream), {
                  status: 206,
                  headers: {
                    'Content-Type': contentType,
                    'Accept-Ranges': 'bytes',
                    'Content-Range': `bytes ${start}-${end}/${total}`,
                    'Content-Length': String(end - start + 1),
                    'Cache-Control': 'no-cache'
                  }
                });
              }
              return new Response('Range Not Satisfiable', {
                status: 416,
                headers: { 'Content-Range': `bytes */${total}` }
              });
            }
          }
          const stream = fs.createReadStream(full);
          return new Response(Readable.toWeb(stream), {
            status: 200,
            headers: {
              'Content-Type': contentType,
              'Accept-Ranges': 'bytes',
              'Content-Length': String(total),
              'Cache-Control': 'no-cache'
            }
          });
        } catch {
          return new Response('Not found', { status: 404 });
        }
      }
      let rel = decodeURIComponent(parsed.pathname || '/Stagebook.html');
      if (rel === '/' || !rel) rel = '/Stagebook.html';
      const cleanRel = rel.replace(/^\/+/, '');
      const full = path.resolve(webRoot, cleanRel);
      const rootPrefix = webRoot.endsWith(path.sep) ? webRoot : webRoot + path.sep;
      if (!full.startsWith(rootPrefix) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      const ext = path.extname(full).toLowerCase();
      return new Response(fs.readFileSync(full), {
        status: 200,
        headers: { 'Content-Type': mimeByExt[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache' }
      });
    });

    registerIPC();
    buildApplicationMenu();

    const cliArg = process.argv.slice(1).find(a => !a.startsWith('-') && fs.existsSync(a));
    if (cliArg) pendingOpenPaths.push(cliArg);

    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    if (lanRoomService) void lanRoomService.stopRoom();
  });

  app.on('window-all-closed', () => {
    if (!isMac) app.quit();
  });
}
