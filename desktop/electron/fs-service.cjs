'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

/**
 * Isolated filesystem and recent-projects service for the Stagebook Electron host.
 * Kept free of Electron imports so it can be unit-tested directly under Node.js.
 */
function createDesktopFSService(options = {}) {
  const stateDir = options.stateDir || null;
  const defaultStorageDir = options.defaultStorageDir || (stateDir ? path.join(stateDir, 'Library') : null);
  const directories = new Map(); // dirId -> canonical root path
  const recentFile = stateDir ? path.join(stateDir, 'recent-projects.json') : null;
  const storageConfigFile = stateDir ? path.join(stateDir, 'storage-config.json') : null;

  function canonicalPath(targetPath) {
    return fs.realpathSync(path.resolve(String(targetPath)));
  }

  function registerDirectory(dirPath) {
    const canonical = canonicalPath(dirPath);
    const stat = fs.statSync(canonical);
    if (!stat.isDirectory()) throw new Error('Not a directory: ' + canonical);
    for (const [existingId, existingPath] of directories) {
      if (existingPath === canonical) {
        return { id: existingId, name: path.basename(canonical), path: canonical };
      }
    }
    const id = crypto.randomUUID();
    directories.set(id, canonical);
    return { id, name: path.basename(canonical), path: canonical };
  }

  function openDirectoryByPath(dirPath) {
    try {
      return registerDirectory(dirPath);
    } catch {
      return null;
    }
  }

  function getDirectoryPath(dirId) {
    return directories.get(dirId) || null;
  }

  function resolveSafePath(dirId, relPath = '') {
    const root = directories.get(dirId);
    if (!root) throw new Error('Unknown directory handle');
    if (typeof relPath !== 'string') throw new Error('Invalid relative path');
    if (relPath === '') return root;
    if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) {
      throw new Error('Invalid relative path');
    }
    const segments = relPath.split('/');
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..') {
        throw new Error('Unsafe path segment');
      }
    }
    const candidate = path.resolve(root, ...segments);
    const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
    if (candidate !== root && !candidate.startsWith(rootPrefix)) {
      throw new Error('Path escapes authorized root');
    }
    // Verify no symlink ancestor escapes root
    let probe = candidate;
    while (!fs.existsSync(probe) && probe !== root && probe.length > root.length) {
      probe = path.dirname(probe);
    }
    const resolvedProbe = fs.realpathSync(probe);
    if (resolvedProbe !== root && !resolvedProbe.startsWith(rootPrefix)) {
      throw new Error('Symlink escapes authorized root');
    }
    return candidate;
  }

  function listDirectory(dirId, relPath = '') {
    const dir = resolveSafePath(dirId, relPath);
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    const out = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;
      out.push({ name: entry.name, kind: entry.isDirectory() ? 'directory' : 'file' });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  function statPath(dirId, relPath = '') {
    const target = resolveSafePath(dirId, relPath);
    if (!fs.existsSync(target)) return { exists: false };
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink()) return { exists: false };
    return { exists: true, kind: stat.isDirectory() ? 'directory' : 'file' };
  }

  function readFile(dirId, relPath) {
    const target = resolveSafePath(dirId, relPath);
    if (!fs.existsSync(target)) return null;
    const stat = fs.lstatSync(target);
    if (stat.isDirectory() || stat.isSymbolicLink()) return null;
    const buf = fs.readFileSync(target);
    return { base64: buf.toString('base64'), size: buf.byteLength };
  }

  function saveBufferAtomic(targetPath, buffer) {
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.stagebook-tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.writeFileSync(tmp, buffer);
      fs.renameSync(tmp, targetPath);
    } catch (err) {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      throw err;
    }
  }

  function writeFile(dirId, relPath, base64) {
    if (typeof base64 !== 'string') throw new Error('Invalid base64 payload');
    const target = resolveSafePath(dirId, relPath);
    const buffer = Buffer.from(base64, 'base64');
    saveBufferAtomic(target, buffer);
    return true;
  }

  function mkdir(dirId, relPath) {
    const target = resolveSafePath(dirId, relPath);
    fs.mkdirSync(target, { recursive: true });
    return true;
  }

  function recentProjects() {
    if (!recentFile || !fs.existsSync(recentFile)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(recentFile, 'utf8'));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(item =>
        item && typeof item.path === 'string' && fs.existsSync(item.path) && fs.statSync(item.path).isDirectory()
      );
    } catch {
      return [];
    }
  }

  function recordRecent(dirId, label = '') {
    const dirPath = directories.get(dirId);
    if (!dirPath || !recentFile) return recentProjects();
    const name = path.basename(dirPath);
    const cleanLabel = String(label || '').trim() || name;
    const next = recentProjects().filter(item => item.path !== dirPath);
    next.unshift({ path: dirPath, name, label: cleanLabel });
    const trimmed = next.slice(0, 10);
    saveBufferAtomic(recentFile, Buffer.from(JSON.stringify(trimmed, null, 2) + '\n', 'utf8'));
    return trimmed;
  }

  function clearRecent() {
    if (recentFile && fs.existsSync(recentFile)) {
      try { fs.unlinkSync(recentFile); } catch {}
    }
    return [];
  }

  function deletePath(dirId, relPath) {
    if (!relPath || typeof relPath !== 'string') throw new Error('Cannot delete root directory');
    const target = resolveSafePath(dirId, relPath);
    if (!fs.existsSync(target)) return false;
    fs.rmSync(target, { recursive: true, force: true });
    return true;
  }

  function resolveDefaultStoragePath() {
    if (!defaultStorageDir) throw new Error('Managed storage directory is not configured');
    fs.mkdirSync(defaultStorageDir, { recursive: true });
    return canonicalPath(defaultStorageDir);
  }

  function getActiveStoragePath() {
    const defPath = resolveDefaultStoragePath();
    if (storageConfigFile && fs.existsSync(storageConfigFile)) {
      try {
        const cfg = JSON.parse(fs.readFileSync(storageConfigFile, 'utf8'));
        if (cfg && typeof cfg.storagePath === 'string' && cfg.storagePath.trim()) {
          fs.mkdirSync(cfg.storagePath, { recursive: true });
          const custom = canonicalPath(cfg.storagePath);
          if (fs.statSync(custom).isDirectory()) return custom;
        }
      } catch {}
    }
    return defPath;
  }

  function getStorageInfo() {
    const defPath = resolveDefaultStoragePath();
    const activePath = getActiveStoragePath();
    const reg = registerDirectory(activePath);
    return {
      dirId: reg.id,
      name: reg.name,
      path: activePath,
      defaultPath: defPath,
      isDefault: activePath === defPath,
      hasManifest: fs.existsSync(path.join(activePath, 'manifest.json'))
    };
  }

  function dirBytesRecursive(dir) {
    let total = 0;
    if (!fs.existsSync(dir)) return 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += dirBytesRecursive(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
    return total;
  }

  function getStorageStats() {
    const info = getStorageInfo();
    const root = info.path;
    const stats = {
      path: info.path,
      defaultPath: info.defaultPath,
      isDefault: info.isDefault,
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
    const audioExts = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.aac']);
    const mediaExts = new Set(['.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp']);
    const backupsRoot = path.join(root, 'backups');
    if (fs.existsSync(backupsRoot) && fs.statSync(backupsRoot).isDirectory()) {
      const bDirs = fs.readdirSync(backupsRoot, { withFileTypes: true }).filter(e => !e.name.startsWith('.') && e.isDirectory());
      stats.backupCount = bDirs.length;
    }

    function walk(dir, relPrefix) {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          walk(full, rel);
          continue;
        }
        if (!entry.isFile()) continue;
        const size = fs.statSync(full).size;
        stats.totalBytes += size;
        if (rel === 'backups' || rel.startsWith('backups/')) {
          stats.backupBytes += size;
          continue;
        }
        if (rel.startsWith('shows/')) stats.allPaths.push(rel);
        const ext = path.extname(entry.name).toLowerCase();
        const showMatch = rel.match(/^shows\/([^/]+)\//);
        if (showMatch) {
          const sid = showMatch[1];
          stats.shows[sid] ||= { bytes: 0, files: 0, mediaBytes: 0 };
          stats.shows[sid].bytes += size;
          stats.shows[sid].files++;
        }
        if (ext === '.json') {
          stats.jsonBytes += size;
        } else if (audioExts.has(ext)) {
          stats.audioBytes += size;
          stats.audioCount++;
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += size;
        } else if (mediaExts.has(ext)) {
          stats.mediaBytes += size;
          stats.mediaCount++;
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += size;
        } else {
          stats.otherBytes += size;
        }
      }
    }
    walk(root, '');
    return stats;
  }

  function pruneBackups(keepCount = 3) {
    const keep = Math.max(0, Math.floor(Number(keepCount) || 0));
    const root = getActiveStoragePath();
    const backupsRoot = path.join(root, 'backups');
    if (!fs.existsSync(backupsRoot) || !fs.statSync(backupsRoot).isDirectory()) {
      return { removed: 0, freedBytes: 0 };
    }
    const dirs = fs.readdirSync(backupsRoot, { withFileTypes: true })
      .filter(e => !e.name.startsWith('.') && !e.isSymbolicLink() && e.isDirectory())
      .map(e => e.name)
      .sort()
      .reverse();
    const stale = dirs.slice(keep);
    let freedBytes = 0;
    for (const name of stale) {
      const full = path.join(backupsRoot, name);
      freedBytes += dirBytesRecursive(full);
      fs.rmSync(full, { recursive: true, force: true });
    }
    return { removed: stale.length, freedBytes };
  }

  function copyDirectoryContents(srcDir, dstDir) {
    fs.mkdirSync(dstDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const src = path.join(srcDir, entry.name);
      const dst = path.join(dstDir, entry.name);
      if (entry.isDirectory()) copyDirectoryContents(src, dst);
      else if (entry.isFile()) fs.copyFileSync(src, dst);
    }
  }

  function setStorageLocation(newDirPath, options = {}) {
    const migrate = options.migrate !== false;
    const current = getActiveStoragePath();
    fs.mkdirSync(newDirPath, { recursive: true });
    const next = canonicalPath(newDirPath);
    if (!fs.statSync(next).isDirectory()) throw new Error('Target storage location is not a directory');
    if (next === current) return getStorageInfo();
    const curPrefix = current.endsWith(path.sep) ? current : current + path.sep;
    const nextPrefix = next.endsWith(path.sep) ? next : next + path.sep;
    if (next.startsWith(curPrefix) || current.startsWith(nextPrefix)) {
      throw new Error('Cannot choose a nested storage folder inside or containing the current storage folder');
    }
    if (migrate && !fs.existsSync(path.join(next, 'manifest.json')) && fs.existsSync(path.join(current, 'manifest.json'))) {
      copyDirectoryContents(current, next);
    }
    if (storageConfigFile) {
      saveBufferAtomic(storageConfigFile, Buffer.from(JSON.stringify({ storagePath: next }, null, 2) + '\n', 'utf8'));
    }
    return getStorageInfo();
  }

  function resetStorageLocation() {
    if (storageConfigFile && fs.existsSync(storageConfigFile)) {
      try { fs.unlinkSync(storageConfigFile); } catch {}
    }
    return getStorageInfo();
  }

  return {
    registerDirectory,
    openDirectoryByPath,
    getDirectoryPath,
    resolveSafePath,
    listDirectory,
    statPath,
    readFile,
    writeFile,
    mkdir,
    deletePath,
    saveBufferAtomic,
    recentProjects,
    recordRecent,
    clearRecent,
    getStorageInfo,
    getStorageStats,
    pruneBackups,
    setStorageLocation,
    resetStorageLocation
  };
}

module.exports = { createDesktopFSService };
