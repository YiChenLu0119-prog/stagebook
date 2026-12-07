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
  const directories = new Map(); // dirId -> canonical root path
  const recentFile = stateDir ? path.join(stateDir, 'recent-projects.json') : null;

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
    saveBufferAtomic,
    recentProjects,
    recordRecent,
    clearRecent
  };
}

module.exports = { createDesktopFSService };
