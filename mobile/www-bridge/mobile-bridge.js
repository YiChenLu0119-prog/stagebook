/* Capacitor iOS / iPadOS & Android bridge for Stagebook.
   Installs window.StagebookDesktop backed by Capacitor Filesystem & Share when
   running inside a native Capacitor WebView, and safely no-ops in regular browsers. */
(function () {
  'use strict';

  const APP_VERSION = '10.3.0';
  const ROOT_DIR_NAME = 'StagebookLibrary';
  const MANAGED_DIR_ID = 'stagebook-mobile-library';
  const DOCUMENTS_DIR = 'DOCUMENTS';
  const CACHE_DIR = 'CACHE';
  const AUDIO_EXTS = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.aac', '.flac']);
  const MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp']);
  const ALLOWED_URL_COMMANDS = new Set([
    'storage-manager',
    'open-app-storage',
    'mode-edit',
    'mode-rehearse',
    'mode-sing',
    'mode-song-video',
    'mode-reminder',
    'appearance',
    'mode-guide',
    'edit-shortcuts',
    'help',
    'search',
    'versions'
  ]);

  function injectSafeAreaStyles() {
    if (typeof document === 'undefined' || document.getElementById('stagebook-mobile-safe-area')) {
      return;
    }
    const style = document.createElement('style');
    style.id = 'stagebook-mobile-safe-area';
    style.textContent = [
      ':root{--sb-safe-top:env(safe-area-inset-top,0px);--sb-safe-right:env(safe-area-inset-right,0px);--sb-safe-bottom:env(safe-area-inset-bottom,0px);--sb-safe-left:env(safe-area-inset-left,0px);}',
      'html,body{overscroll-behavior:none;-webkit-tap-highlight-color:transparent;}',
      '.topbar{padding-top:max(6px,var(--sb-safe-top));padding-left:max(10px,var(--sb-safe-left));padding-right:max(10px,var(--sb-safe-right));}',
      '.workspacebar{padding-left:max(10px,var(--sb-safe-left));padding-right:max(10px,var(--sb-safe-right));}',
      '.bottompanel,.reminder-timing{padding-bottom:max(6px,var(--sb-safe-bottom));padding-left:var(--sb-safe-left);padding-right:var(--sb-safe-right);}',
      'dialog{max-height:calc(100dvh - var(--sb-safe-top) - var(--sb-safe-bottom) - 24px);}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  // Wake lock helper (safe across Capacitor WKWebView/Android WebView and standalone PWA)
  let wakeLockSentinel = null;
  let wakeLockDesired = false;

  async function acquireWakeLock() {
    wakeLockDesired = true;
    if (typeof navigator === 'undefined' || !navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') {
      return false;
    }
    try {
      if (wakeLockSentinel && !wakeLockSentinel.released) return true;
      wakeLockSentinel = await navigator.wakeLock.request('screen');
      wakeLockSentinel.addEventListener('release', () => {
        wakeLockSentinel = null;
      });
      return true;
    } catch {
      return false;
    }
  }

  async function releaseWakeLock() {
    wakeLockDesired = false;
    if (!wakeLockSentinel) return true;
    try {
      await wakeLockSentinel.release();
    } catch {}
    wakeLockSentinel = null;
    return true;
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (wakeLockDesired && document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    });
  }

  // Detect standalone PWA mode even outside Capacitor for safe-area insets
  const isStandalonePWA =
    typeof window !== 'undefined' &&
    ((typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
      Boolean(typeof navigator !== 'undefined' && navigator.standalone));

  const cap = typeof window !== 'undefined' ? window.Capacitor : null;
  const isNative = Boolean(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform());

  if (!isNative) {
    if (isStandalonePWA) {
      injectSafeAreaStyles();
    }
    if (typeof window !== 'undefined') {
      window.StagebookMobile = Object.freeze({
        isNative: false,
        platform: 'web',
        haptic: async () => false,
        acquireWakeLock,
        releaseWakeLock
      });
    }
    return;
  }

  const nativePlatform = typeof cap.getPlatform === 'function' ? cap.getPlatform() : 'ios';
  const platformTag = nativePlatform === 'ios' ? 'ios-capacitor' : 'android-capacitor';
  const plugins = cap.Plugins || {};
  const Filesystem = plugins.Filesystem || null;
  const Share = plugins.Share || null;
  const CapApp = plugins.App || null;
  const StatusBar = plugins.StatusBar || null;
  const Haptics = plugins.Haptics || null;

  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.setAttribute('data-mobile', platformTag);
    injectSafeAreaStyles();
  }

  // Configure native status bar cleanly
  if (StatusBar) {
    try {
      if (typeof StatusBar.setStyle === 'function') {
        void Promise.resolve(StatusBar.setStyle({ style: 'DARK' })).catch(() => {});
      }
      if (nativePlatform === 'android' && typeof StatusBar.setBackgroundColor === 'function') {
        void Promise.resolve(StatusBar.setBackgroundColor({ color: '#1a1814' })).catch(() => {});
      }
    } catch {}
  }

  function requireFilesystem() {
    if (!Filesystem) {
      throw new Error('Capacitor Filesystem plugin is unavailable.');
    }
    return Filesystem;
  }

  function assertDirId(dirId) {
    if (dirId !== MANAGED_DIR_ID) {
      throw new Error('Unknown directory handle');
    }
  }

  function normalizeRelPath(relPath) {
    if (relPath === undefined || relPath === null || relPath === '') return '';
    if (typeof relPath !== 'string') throw new Error('Invalid relative path');
    if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) {
      throw new Error('Invalid relative path');
    }
    const segments = relPath.split('/');
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..') {
        throw new Error('Unsafe path segment');
      }
    }
    return segments.join('/');
  }

  function toStoragePath(relPath) {
    const clean = normalizeRelPath(relPath);
    return clean ? `${ROOT_DIR_NAME}/${clean}` : ROOT_DIR_NAME;
  }

  function extOf(name) {
    const idx = String(name || '').lastIndexOf('.');
    return idx >= 0 ? String(name).slice(idx).toLowerCase() : '';
  }

  function sanitizeFilename(name) {
    const cleaned = String(name || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .replace(/^\.+/, '')
      .trim();
    return cleaned || 'stagebook-export.zip';
  }

  function base64ByteLength(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    if (!clean.length) return 0;
    const padding = clean.endsWith('==') ? 2 : clean.endsWith('=') ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - padding);
  }

  async function blobToBase64(blob) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const parts = [];
    for (let i = 0; i < bytes.length; i += 32768) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    }
    return btoa(parts.join(''));
  }

  async function normalizeReadData(data) {
    if (typeof data === 'string') {
      return data.replace(/\s+/g, '');
    }
    if (data && typeof data.arrayBuffer === 'function') {
      return blobToBase64(data);
    }
    return '';
  }

  function isAlreadyExistsError(err) {
    const msg = String(err?.message || err || '');
    return /exist/i.test(msg);
  }

  async function ensureDirectoryExists(storagePath) {
    const fsPlugin = requireFilesystem();
    try {
      const info = await fsPlugin.stat({ path: storagePath, directory: DOCUMENTS_DIR });
      if (info && info.type === 'directory') return;
    } catch {
      // Directory does not exist yet
    }
    try {
      await fsPlugin.mkdir({ path: storagePath, directory: DOCUMENTS_DIR, recursive: true });
    } catch (err) {
      if (!isAlreadyExistsError(err)) throw err;
    }
  }

  async function ensureRootDir() {
    await ensureDirectoryExists(ROOT_DIR_NAME);
  }

  async function listDirectory(dirId, relPath = '') {
    assertDirId(dirId);
    await ensureRootDir();
    const targetPath = toStoragePath(relPath);
    const fsPlugin = requireFilesystem();
    let res;
    try {
      res = await fsPlugin.readdir({ path: targetPath, directory: DOCUMENTS_DIR });
    } catch {
      return [];
    }
    const entries = Array.isArray(res?.files) ? res.files : [];
    const out = [];
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry?.name;
      if (!name || name.startsWith('.')) continue;
      let kind = entry?.type === 'directory' ? 'directory' : 'file';
      if (typeof entry === 'string' || !entry?.type) {
        const childStat = await statPath(dirId, relPath ? `${relPath}/${name}` : name);
        if (!childStat.exists) continue;
        kind = childStat.kind;
      }
      out.push({ name, kind });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  async function statPath(dirId, relPath = '') {
    assertDirId(dirId);
    await ensureRootDir();
    const targetPath = toStoragePath(relPath);
    const fsPlugin = requireFilesystem();
    try {
      const info = await fsPlugin.stat({ path: targetPath, directory: DOCUMENTS_DIR });
      if (!info) return { exists: false };
      return {
        exists: true,
        kind: info.type === 'directory' ? 'directory' : 'file'
      };
    } catch {
      return { exists: false };
    }
  }

  async function readFile(dirId, relPath) {
    assertDirId(dirId);
    const clean = normalizeRelPath(relPath);
    if (!clean) return null;
    await ensureRootDir();
    const targetPath = toStoragePath(clean);
    const fsPlugin = requireFilesystem();
    let fileSize = null;
    try {
      const info = await fsPlugin.stat({ path: targetPath, directory: DOCUMENTS_DIR });
      if (!info || info.type === 'directory') return null;
      if (typeof info.size === 'number' && Number.isFinite(info.size)) {
        fileSize = info.size;
      }
    } catch {
      return null;
    }
    try {
      const res = await fsPlugin.readFile({ path: targetPath, directory: DOCUMENTS_DIR });
      const base64 = await normalizeReadData(res?.data);
      return {
        base64,
        size: fileSize !== null ? fileSize : base64ByteLength(base64)
      };
    } catch {
      return null;
    }
  }

  async function writeFile(dirId, relPath, base64) {
    assertDirId(dirId);
    const clean = normalizeRelPath(relPath);
    if (!clean) throw new Error('Invalid file path');
    if (typeof base64 !== 'string') throw new Error('Invalid base64 payload');
    await ensureRootDir();
    const targetPath = toStoragePath(clean);
    const fsPlugin = requireFilesystem();
    await fsPlugin.writeFile({
      path: targetPath,
      data: base64,
      directory: DOCUMENTS_DIR,
      recursive: true
    });
    return true;
  }

  async function mkdir(dirId, relPath) {
    assertDirId(dirId);
    await ensureRootDir();
    const targetPath = toStoragePath(relPath);
    await ensureDirectoryExists(targetPath);
    return true;
  }

  async function deletePath(dirId, relPath) {
    assertDirId(dirId);
    if (!relPath || typeof relPath !== 'string') {
      throw new Error('Cannot delete root directory');
    }
    const clean = normalizeRelPath(relPath);
    if (!clean) throw new Error('Cannot delete root directory');
    await ensureRootDir();
    const targetPath = toStoragePath(clean);
    const info = await statPath(dirId, clean);
    if (!info.exists) return false;
    const fsPlugin = requireFilesystem();
    if (info.kind === 'directory') {
      await fsPlugin.rmdir({ path: targetPath, directory: DOCUMENTS_DIR, recursive: true });
    } else {
      await fsPlugin.deleteFile({ path: targetPath, directory: DOCUMENTS_DIR });
    }
    return true;
  }

  async function getDisplayStoragePath() {
    const fallback =
      nativePlatform === 'ios'
        ? `Files / Stagebook / ${ROOT_DIR_NAME}`
        : `Documents/${ROOT_DIR_NAME}`;
    const fsPlugin = requireFilesystem();
    if (typeof fsPlugin.getUri !== 'function') return fallback;
    try {
      const res = await fsPlugin.getUri({ path: ROOT_DIR_NAME, directory: DOCUMENTS_DIR });
      if (res && typeof res.uri === 'string' && res.uri) {
        return fallback;
      }
    } catch {}
    return fallback;
  }

  async function getStorageInfo() {
    await ensureRootDir();
    const manifestStat = await statPath(MANAGED_DIR_ID, 'manifest.json');
    const displayPath = await getDisplayStoragePath();
    return {
      dirId: MANAGED_DIR_ID,
      name: ROOT_DIR_NAME,
      path: displayPath,
      defaultPath: displayPath,
      isDefault: true,
      hasManifest: Boolean(manifestStat.exists && manifestStat.kind === 'file')
    };
  }

  async function dirBytesRecursive(storagePath) {
    const fsPlugin = requireFilesystem();
    let res;
    try {
      res = await fsPlugin.readdir({ path: storagePath, directory: DOCUMENTS_DIR });
    } catch {
      return 0;
    }
    let total = 0;
    const entries = Array.isArray(res?.files) ? res.files : [];
    for (const entry of entries) {
      const name = typeof entry === 'string' ? entry : entry?.name;
      if (!name) continue;
      const childPath = `${storagePath}/${name}`;
      let type = entry?.type;
      let size = typeof entry?.size === 'number' ? entry.size : null;
      if (!type || (type === 'file' && size === null)) {
        try {
          const info = await fsPlugin.stat({ path: childPath, directory: DOCUMENTS_DIR });
          type = info?.type;
          if (typeof info?.size === 'number') size = info.size;
        } catch {
          continue;
        }
      }
      if (type === 'directory') {
        total += await dirBytesRecursive(childPath);
      } else if (type === 'file') {
        total += size || 0;
      }
    }
    return total;
  }

  async function getStorageStats() {
    const info = await getStorageInfo();
    const fsPlugin = requireFilesystem();
    const stats = {
      path: info.path,
      defaultPath: info.defaultPath,
      isDefault: true,
      totalBytes: 0,
      jsonBytes: 0,
      audioBytes: 0,
      audioCount: 0,
      mediaBytes: 0,
      mediaCount: 0,
      backupBytes: 0,
      backupCount: 0,
      otherBytes: 0,
      shows: {},
      allPaths: []
    };

    try {
      const bRes = await fsPlugin.readdir({
        path: `${ROOT_DIR_NAME}/backups`,
        directory: DOCUMENTS_DIR
      });
      const bEntries = Array.isArray(bRes?.files) ? bRes.files : [];
      stats.backupCount = bEntries.filter(
        e => e && typeof e.name === 'string' && !e.name.startsWith('.') && e.type === 'directory'
      ).length;
    } catch {
      stats.backupCount = 0;
    }

    async function walk(storagePath, relPrefix) {
      let res;
      try {
        res = await fsPlugin.readdir({ path: storagePath, directory: DOCUMENTS_DIR });
      } catch {
        return;
      }
      const entries = Array.isArray(res?.files) ? res.files : [];
      for (const entry of entries) {
        const name = typeof entry === 'string' ? entry : entry?.name;
        if (!name || name.startsWith('.')) continue;
        const childStoragePath = `${storagePath}/${name}`;
        const rel = relPrefix ? `${relPrefix}/${name}` : name;
        let type = entry?.type;
        let size = typeof entry?.size === 'number' ? entry.size : null;
        if (!type || (type === 'file' && size === null)) {
          try {
            const st = await fsPlugin.stat({ path: childStoragePath, directory: DOCUMENTS_DIR });
            type = st?.type;
            if (typeof st?.size === 'number') size = st.size;
          } catch {
            continue;
          }
        }
        if (type === 'directory') {
          await walk(childStoragePath, rel);
          continue;
        }
        if (type !== 'file') continue;
        const fileBytes = size || 0;
        stats.totalBytes += fileBytes;
        if (rel === 'backups' || rel.startsWith('backups/')) {
          stats.backupBytes += fileBytes;
          continue;
        }
        if (rel.startsWith('shows/')) {
          stats.allPaths.push(rel);
        }
        const ext = extOf(name);
        const showMatch = rel.match(/^shows\/([^/]+)\//);
        if (showMatch) {
          const sid = showMatch[1];
          if (!stats.shows[sid]) {
            stats.shows[sid] = { bytes: 0, files: 0, mediaBytes: 0 };
          }
          stats.shows[sid].bytes += fileBytes;
          stats.shows[sid].files++;
        }
        if (ext === '.json') {
          stats.jsonBytes += fileBytes;
        } else if (AUDIO_EXTS.has(ext)) {
          stats.audioBytes += fileBytes;
          stats.audioCount++;
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += fileBytes;
        } else if (MEDIA_EXTS.has(ext)) {
          stats.mediaBytes += fileBytes;
          stats.mediaCount++;
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += fileBytes;
        } else {
          stats.otherBytes += fileBytes;
        }
      }
    }

    await walk(ROOT_DIR_NAME, '');
    return stats;
  }

  async function pruneBackups(keepCount = 3) {
    const keep = Math.max(0, Math.floor(Number(keepCount) || 0));
    await ensureRootDir();
    const fsPlugin = requireFilesystem();
    const backupsRoot = `${ROOT_DIR_NAME}/backups`;
    let res;
    try {
      res = await fsPlugin.readdir({ path: backupsRoot, directory: DOCUMENTS_DIR });
    } catch {
      return { removed: 0, freedBytes: 0 };
    }
    const entries = Array.isArray(res?.files) ? res.files : [];
    const dirs = entries
      .filter(e => e && typeof e.name === 'string' && !e.name.startsWith('.') && e.type === 'directory')
      .map(e => e.name)
      .sort()
      .reverse();
    const stale = dirs.slice(keep);
    let freedBytes = 0;
    for (const name of stale) {
      const fullPath = `${backupsRoot}/${name}`;
      freedBytes += await dirBytesRecursive(fullPath);
      await fsPlugin.rmdir({ path: fullPath, directory: DOCUMENTS_DIR, recursive: true });
    }
    return { removed: stale.length, freedBytes };
  }

  async function saveDownload(filename, base64, _mimeType) {
    if (typeof base64 !== 'string') throw new Error('Invalid export payload');
    const fsPlugin = requireFilesystem();
    const safeName = sanitizeFilename(filename);
    const cachePath = `stagebook-share/${safeName}`;
    const writeRes = await fsPlugin.writeFile({
      path: cachePath,
      data: base64,
      directory: CACHE_DIR,
      recursive: true
    });
    let fileUri = writeRes && typeof writeRes.uri === 'string' ? writeRes.uri : '';
    if (!fileUri && typeof fsPlugin.getUri === 'function') {
      const uriRes = await fsPlugin.getUri({ path: cachePath, directory: CACHE_DIR });
      fileUri = uriRes?.uri || '';
    }
    if (!Share || typeof Share.share !== 'function') {
      throw new Error('Native Share plugin is unavailable.');
    }
    try {
      await Share.share({
        title: safeName,
        url: fileUri,
        dialogTitle: safeName
      });
      return { saved: true, path: fileUri };
    } catch (err) {
      const msg = String(err?.message || err || '');
      if (/cancel|abort|dismiss/i.test(msg)) {
        return { saved: false, cancelled: true };
      }
      throw err;
    }
  }

  // Command queue bridging incoming native URL / file opens into StagebookDesktopBridge
  const commandListeners = new Set();
  const pendingCommands = [];
  let lastDirtyState = null;

  function emitCommand(cmd) {
    if (!cmd || !cmd.type) return;
    if (commandListeners.size === 0) {
      pendingCommands.push(cmd);
      return;
    }
    for (const listener of commandListeners) {
      try {
        listener(cmd);
      } catch (err) {
        console.error('Stagebook mobile command error:', err);
      }
    }
  }

  function onCommand(fn) {
    if (typeof fn !== 'function') return;
    commandListeners.add(fn);
    while (pendingCommands.length > 0) {
      const next = pendingCommands.shift();
      try {
        fn(next);
      } catch (err) {
        console.error('Stagebook mobile queued command error:', err);
      }
    }
  }

  function extractFilenameFromUrl(rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const last = decodeURIComponent((parsed.pathname || '').split('/').pop() || '');
      return last || 'production.zip';
    } catch {
      const parts = String(rawUrl || '').split('/');
      return decodeURIComponent(parts[parts.length - 1] || '') || 'production.zip';
    }
  }

  async function importZipFromNativeUrl(rawUrl, fallbackName) {
    const fsPlugin = requireFilesystem();
    const res = await fsPlugin.readFile({ path: rawUrl });
    const base64 = await normalizeReadData(res?.data);
    if (!base64) return;
    const name = fallbackName || extractFilenameFromUrl(rawUrl);
    emitCommand({
      type: 'open-zip-payload',
      name: name.toLowerCase().endsWith('.zip') ? name : `${name}.zip`,
      base64
    });
  }

  async function handleIncomingUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return;
    const trimmed = rawUrl.trim();
    if (!trimmed) return;

    let parsed = null;
    try {
      parsed = new URL(trimmed);
    } catch {}

    const lower = trimmed.toLowerCase();
    const pathnameLower = (parsed?.pathname || '').toLowerCase();

    // 1. Direct .zip file open from AirDrop, WeChat, iOS Files, or Android content provider
    if (
      lower.startsWith('file://') ||
      lower.startsWith('content://') ||
      pathnameLower.endsWith('.zip')
    ) {
      if (pathnameLower.endsWith('.zip') || lower.startsWith('content://')) {
        try {
          await importZipFromNativeUrl(trimmed);
          return;
        } catch (err) {
          console.error('Stagebook failed to read incoming file URL:', err);
        }
      }
    }

    // 2. Custom stagebook:// deep links (commands, ZIP path, or LAN rehearsal room URLs)
    if (parsed && parsed.protocol === 'stagebook:') {
      const route = (parsed.hostname || parsed.pathname.replace(/^\/+/, '') || '').toLowerCase();
      const params = Object.fromEntries(parsed.searchParams.entries());
      if ((route === 'open-zip' || route === 'import') && params.url) {
        const paramLower = String(params.url).trim().toLowerCase();
        if (paramLower.startsWith('file://') || paramLower.startsWith('content://')) {
          try {
            await importZipFromNativeUrl(params.url, params.name);
            return;
          } catch (err) {
            console.error('Stagebook failed to import stagebook:// ZIP link:', err);
          }
        }
      }
      if (ALLOWED_URL_COMMANDS.has(route)) {
        emitCommand({ type: route });
      }
      try {
        window.dispatchEvent(
          new CustomEvent('stagebook:app-url', {
            detail: { url: trimmed, route, params }
          })
        );
      } catch {}
    }
  }

  if (CapApp && typeof CapApp.addListener === 'function') {
    try {
      void CapApp.addListener('appUrlOpen', event => {
        if (event && event.url) {
          void handleIncomingUrl(event.url);
        }
      });
    } catch {}
    if (typeof CapApp.getLaunchUrl === 'function') {
      void Promise.resolve(CapApp.getLaunchUrl())
        .then(launch => {
          if (launch && launch.url) {
            void handleIncomingUrl(launch.url);
          }
        })
        .catch(() => {});
    }
  }

  async function haptic(style = 'LIGHT') {
    if (!Haptics || typeof Haptics.impact !== 'function') return false;
    try {
      await Haptics.impact({ style: String(style || 'LIGHT').toUpperCase() });
      return true;
    } catch {
      return false;
    }
  }

  async function readTextBatch(dirId, relPaths) {
    assertDirId(dirId);
    await ensureRootDir();
    const fsPlugin = requireFilesystem();
    const files = {};
    const missing = [];
    for (const rawRel of Array.isArray(relPaths) ? relPaths : []) {
      const clean = normalizeRelPath(String(rawRel || ''));
      if (!clean) {
        missing.push(String(rawRel || ''));
        continue;
      }
      try {
        const res = await fsPlugin.readFile({ path: toStoragePath(clean), directory: DOCUMENTS_DIR, encoding: 'utf8' });
        if (typeof res?.data === 'string') {
          files[clean] = res.data;
        } else {
          missing.push(clean);
        }
      } catch {
        missing.push(clean);
      }
    }
    return { files, missing };
  }

  async function writeTextBatch(dirId, entries) {
    assertDirId(dirId);
    await ensureRootDir();
    const fsPlugin = requireFilesystem();
    let written = 0;
    for (const entry of Array.isArray(entries) ? entries : []) {
      if (!entry || typeof entry.relPath !== 'string' || typeof entry.text !== 'string') continue;
      const clean = normalizeRelPath(entry.relPath);
      const targetPath = toStoragePath(clean);
      const slash = targetPath.lastIndexOf('/');
      if (slash > 0) await ensureDirectoryExists(targetPath.slice(0, slash));
      await fsPlugin.writeFile({ path: targetPath, directory: DOCUMENTS_DIR, data: entry.text, encoding: 'utf8', recursive: true });
      written++;
    }
    return { written };
  }

  async function deduplicateStorage() {
    const stats = await getStorageStats();
    let removedSidecars = 0;
    let freedBytes = 0;
    for (const rel of stats.allPaths || []) {
      if (String(rel).endsWith('.stagebook.js')) {
        try {
          const info = await requireFilesystem().stat({ path: toStoragePath(rel), directory: DOCUMENTS_DIR });
          await deletePath(MANAGED_DIR_ID, rel);
          removedSidecars++;
          freedBytes += Number(info?.size) || 0;
        } catch {}
      }
    }
    return { deduplicatedFiles: 0, removedSidecars, prunedVaultFiles: 0, freedBytes };
  }

  // Expose StagebookDesktop contract consumed by src/desktop-bridge.js & src/storage-manager.js.
  // Deliberately omit openZipFile so mobile Storage Manager falls back to native <input type="file" accept=".zip">.
  window.StagebookDesktop = Object.freeze({
    platform: platformTag,
    version: APP_VERSION,
    pickDirectory: async () => null,
    openDirectoryByPath: async dirPath => {
      const info = await getStorageInfo();
      if (dirPath === info.path || dirPath === ROOT_DIR_NAME) {
        return { id: info.dirId, name: info.name, path: info.path };
      }
      return null;
    },
    listDirectory,
    statPath,
    readFile,
    writeFile,
    readTextBatch,
    writeTextBatch,
    mkdir,
    deletePath,
    saveDownload,
    revealDirectory: async () => ({ supported: false }),
    recordRecent: async () => [],
    getStorageInfo,
    getStorageStats,
    deduplicateStorage,
    pruneBackups,
    changeStorageLocation: async () => ({ cancelled: true }),
    resetStorageLocation: async () => getStorageInfo(),
    revealStorage: async () => ({ supported: false, path: await getDisplayStoragePath() }),
    setDirtyState: state => {
      lastDirtyState = state || null;
    },
    onCommand
  });

  window.StagebookMobile = Object.freeze({
    isNative: true,
    platform: platformTag,
    haptic,
    acquireWakeLock,
    releaseWakeLock,
    getDirtyState: () => lastDirtyState
  });
})();
