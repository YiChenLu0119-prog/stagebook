'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');

const CRC32_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

function updateCrc32(crc, buf) {
  let c = crc >>> 0;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return c >>> 0;
}

function sha256FileSync(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let read = 0;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

function isSafeArchiveRelPath(relPath) {
  if (!relPath || typeof relPath !== 'string') return false;
  if (relPath.startsWith('/') || relPath.includes('\\') || relPath.includes('\0')) return false;
  if (/^[A-Za-z]:/.test(relPath)) return false;
  const parts = relPath.split('/');
  return parts.every(seg => seg && seg !== '.' && seg !== '..');
}

function shouldStoreUncompressed(arcPath) {
  const ext = path.extname(String(arcPath || '')).toLowerCase();
  return ext === '.mp3' || ext === '.mp4' || ext === '.m4a' || ext === '.webm' || ext === '.mov' || ext === '.jpg' || ext === '.jpeg' || ext === '.png' || ext === '.webp' || ext === '.ogg' || ext === '.aac';
}

function linkOrCopyAtomic(srcPath, dstPath) {
  const dir = path.dirname(dstPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.stagebook-link-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
  try {
    try {
      fs.linkSync(srcPath, tmp);
    } catch {
      fs.copyFileSync(srcPath, tmp);
    }
    fs.renameSync(tmp, dstPath);
  } catch (err) {
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

/**
 * Isolated filesystem and recent-projects service for the Stagebook Electron host.
 * Kept free of Electron imports so it can be unit-tested directly under Node.js.
 */
function createDesktopFSService(options = {}) {
  const stateDir = options.stateDir || null;
  const defaultStorageDir = options.defaultStorageDir || (stateDir ? path.join(stateDir, 'Library') : null);
  const directories = new Map(); // dirId -> canonical root path
  const tempDirectories = new Set(); // dirIds backed by private temp extraction dirs
  const activeWrites = new Map(); // uploadId -> { fd, tmpPath, targetPath, rootPath, deduplicate, hash, bytesWritten, ext }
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

  function readTextBatch(dirId, relPaths) {
    if (!Array.isArray(relPaths)) throw new Error('relPaths must be an array');
    const files = {};
    const missing = [];
    for (const relPath of relPaths) {
      const target = resolveSafePath(dirId, String(relPath));
      if (!fs.existsSync(target)) {
        missing.push(String(relPath));
        continue;
      }
      const stat = fs.lstatSync(target);
      if (stat.isDirectory() || stat.isSymbolicLink()) {
        missing.push(String(relPath));
        continue;
      }
      files[String(relPath)] = fs.readFileSync(target, 'utf8');
    }
    return { files, missing };
  }

  function writeTextBatch(dirId, entries) {
    if (!Array.isArray(entries)) throw new Error('entries must be an array');
    let written = 0;
    for (const entry of entries) {
      if (!entry || typeof entry.relPath !== 'string' || typeof entry.text !== 'string') {
        throw new Error('Invalid text batch entry');
      }
      const target = resolveSafePath(dirId, entry.relPath);
      saveBufferAtomic(target, Buffer.from(entry.text, 'utf8'));
      written++;
    }
    return { written };
  }

  function vaultPathForHash(rootPath, sha256, ext) {
    const cleanExt = /^[.][a-z0-9]{1,8}$/i.test(ext || '') ? ext.toLowerCase() : '.bin';
    return path.join(rootPath, '.stagebook-vault', 'sha256', sha256.slice(0, 2), `${sha256}${cleanExt}`);
  }

  function commitTempToTargetWithDedup(rootPath, tmpPath, targetPath, sha256, deduplicate) {
    let deduplicated = false;
    if (deduplicate) {
      const vaultFile = vaultPathForHash(rootPath, sha256, path.extname(targetPath));
      fs.mkdirSync(path.dirname(vaultFile), { recursive: true });
      if (fs.existsSync(vaultFile)) {
        deduplicated = true;
        try { fs.unlinkSync(tmpPath); } catch {}
      } else {
        fs.renameSync(tmpPath, vaultFile);
      }
      linkOrCopyAtomic(vaultFile, targetPath);
      return deduplicated;
    }
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.renameSync(tmpPath, targetPath);
    return false;
  }

  function beginFileWrite(dirId, relPath, options = {}) {
    const rootPath = directories.get(dirId);
    if (!rootPath) throw new Error('Unknown directory handle');
    const targetPath = resolveSafePath(dirId, relPath);
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
    const uploadId = crypto.randomUUID();
    const tmpPath = path.join(dir, `.stagebook-stream-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    const fd = fs.openSync(tmpPath, 'w');
    activeWrites.set(uploadId, {
      fd,
      tmpPath,
      targetPath,
      rootPath,
      deduplicate: Boolean(options?.deduplicate),
      hash: crypto.createHash('sha256'),
      bytesWritten: 0
    });
    return { uploadId };
  }

  function appendFileChunk(uploadId, base64Chunk) {
    const job = activeWrites.get(uploadId);
    if (!job) throw new Error('Unknown upload handle');
    if (typeof base64Chunk !== 'string') throw new Error('Invalid chunk payload');
    const buf = Buffer.from(base64Chunk, 'base64');
    if (buf.length) {
      fs.writeSync(job.fd, buf, 0, buf.length);
      job.hash.update(buf);
      job.bytesWritten += buf.length;
    }
    return { bytesWritten: job.bytesWritten };
  }

  function commitFileWrite(uploadId) {
    const job = activeWrites.get(uploadId);
    if (!job) throw new Error('Unknown upload handle');
    activeWrites.delete(uploadId);
    try {
      fs.closeSync(job.fd);
      const sha256 = job.hash.digest('hex');
      const deduplicated = commitTempToTargetWithDedup(job.rootPath, job.tmpPath, job.targetPath, sha256, job.deduplicate);
      return { ok: true, size: job.bytesWritten, sha256, deduplicated };
    } catch (err) {
      try { if (fs.existsSync(job.tmpPath)) fs.unlinkSync(job.tmpPath); } catch {}
      throw err;
    }
  }

  function abortFileWrite(uploadId) {
    const job = activeWrites.get(uploadId);
    if (!job) return false;
    activeWrites.delete(uploadId);
    try { fs.closeSync(job.fd); } catch {}
    try { if (fs.existsSync(job.tmpPath)) fs.unlinkSync(job.tmpPath); } catch {}
    return true;
  }

  function copyAssetBetweenDirs(srcDirId, srcRel, dstDirId, dstRel, options = {}) {
    const srcPath = resolveSafePath(srcDirId, srcRel);
    const dstRoot = directories.get(dstDirId);
    if (!dstRoot) throw new Error('Unknown destination directory handle');
    const dstPath = resolveSafePath(dstDirId, dstRel);
    if (!fs.existsSync(srcPath)) throw new Error('Source asset not found: ' + srcRel);
    const srcStat = fs.lstatSync(srcPath);
    if (srcStat.isDirectory() || srcStat.isSymbolicLink()) throw new Error('Source asset is not a regular file');
    const deduplicate = options?.deduplicate !== false;
    const sha256 = sha256FileSync(srcPath);
    let deduplicated = false;
    if (deduplicate) {
      const vaultFile = vaultPathForHash(dstRoot, sha256, path.extname(dstPath));
      fs.mkdirSync(path.dirname(vaultFile), { recursive: true });
      if (fs.existsSync(vaultFile)) {
        deduplicated = true;
      } else {
        linkOrCopyAtomic(srcPath, vaultFile);
      }
      linkOrCopyAtomic(vaultFile, dstPath);
    } else {
      linkOrCopyAtomic(srcPath, dstPath);
    }
    return { ok: true, size: srcStat.size, sha256, deduplicated };
  }

  function extractZipFileToTempDir(zipPath) {
    const canonicalZip = canonicalPath(zipPath);
    const stat = fs.statSync(canonicalZip);
    if (!stat.isFile()) throw new Error('ZIP path is not a file');
    const fileSize = stat.size;
    if (fileSize < 22) throw new Error('Invalid ZIP archive');

    const fd = fs.openSync(canonicalZip, 'r');
    const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'stagebook-zip-import-'));
    try {
      const tailLen = Math.min(fileSize, 65557);
      const tailOffset = fileSize - tailLen;
      const tailBuf = Buffer.allocUnsafe(tailLen);
      fs.readSync(fd, tailBuf, 0, tailLen, tailOffset);

      let eocdPos = -1;
      for (let i = tailLen - 22; i >= 0; i--) {
        if (tailBuf.readUInt32LE(i) === 0x06054b50 && i + 22 + tailBuf.readUInt16LE(i + 20) === tailLen) {
          eocdPos = i;
          break;
        }
      }
      if (eocdPos < 0) throw new Error('ZIP central directory not found');

      let entryCount = tailBuf.readUInt16LE(eocdPos + 10);
      let cdSize = tailBuf.readUInt32LE(eocdPos + 12);
      let cdOffset = tailBuf.readUInt32LE(eocdPos + 16);

      // Optional ZIP64 EOCD support for archives > 4GB or > 65535 entries
      if (entryCount === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        const locPos = eocdPos - 20;
        if (locPos >= 0 && tailBuf.readUInt32LE(locPos) === 0x07064b50) {
          const zip64Offset = Number(tailBuf.readBigUInt64LE(locPos + 8));
          const z64 = Buffer.allocUnsafe(56);
          fs.readSync(fd, z64, 0, 56, zip64Offset);
          if (z64.readUInt32LE(0) === 0x06064b50) {
            entryCount = Number(z64.readBigUInt64LE(32));
            cdSize = Number(z64.readBigUInt64LE(40));
            cdOffset = Number(z64.readBigUInt64LE(48));
          }
        }
      }
      if (entryCount > 25000) throw new Error('ZIP archive contains too many entries');
      if (cdOffset + cdSize > fileSize) throw new Error('Corrupt ZIP central directory');

      const cdBuf = Buffer.allocUnsafe(cdSize);
      fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

      let pos = 0;
      let fileCount = 0;
      let totalBytes = 0;
      const copyBuf = Buffer.allocUnsafe(1024 * 1024);

      for (let i = 0; i < entryCount; i++) {
        if (pos + 46 > cdBuf.length || cdBuf.readUInt32LE(pos) !== 0x02014b50) {
          throw new Error('Corrupt ZIP central directory entry');
        }
        const method = cdBuf.readUInt16LE(pos + 10);
        let compSize = cdBuf.readUInt32LE(pos + 20);
        let uncompSize = cdBuf.readUInt32LE(pos + 24);
        const nameLen = cdBuf.readUInt16LE(pos + 28);
        const extraLen = cdBuf.readUInt16LE(pos + 30);
        const commentLen = cdBuf.readUInt16LE(pos + 32);
        const extAttr = cdBuf.readUInt32LE(pos + 38);
        let localOffset = cdBuf.readUInt32LE(pos + 42);
        const nameStart = pos + 46;
        const extraStart = nameStart + nameLen;
        pos = extraStart + extraLen + commentLen;
        if (pos > cdBuf.length) throw new Error('Corrupt ZIP entry bounds');

        // Parse ZIP64 extra field if needed
        if (uncompSize === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
          let ep = extraStart;
          const extraEnd = extraStart + extraLen;
          while (ep + 4 <= extraEnd) {
            const hdrId = cdBuf.readUInt16LE(ep);
            const dataSize = cdBuf.readUInt16LE(ep + 2);
            ep += 4;
            if (hdrId === 0x0001 && ep + dataSize <= extraEnd) {
              let zp = ep;
              if (uncompSize === 0xffffffff && zp + 8 <= ep + dataSize) { uncompSize = Number(cdBuf.readBigUInt64LE(zp)); zp += 8; }
              if (compSize === 0xffffffff && zp + 8 <= ep + dataSize) { compSize = Number(cdBuf.readBigUInt64LE(zp)); zp += 8; }
              if (localOffset === 0xffffffff && zp + 8 <= ep + dataSize) { localOffset = Number(cdBuf.readBigUInt64LE(zp)); }
              break;
            }
            ep += dataSize;
          }
        }

        const entryName = cdBuf.subarray(nameStart, nameStart + nameLen).toString('utf8');
        if (entryName.endsWith('/')) continue;
        // Skip macOS AppleDouble / Finder metadata entries safely
        if (entryName.startsWith('__MACOSX/') || entryName.split('/').some(seg => seg.startsWith('._') || seg === '.DS_Store')) continue;
        // Reject UNIX symlinks embedded in ZIP
        const unixMode = (extAttr >>> 16) & 0o170000;
        if (unixMode === 0o120000) continue;
        if (!isSafeArchiveRelPath(entryName)) throw new Error('Unsafe path inside ZIP: ' + entryName);

        const localHdr = Buffer.allocUnsafe(30);
        fs.readSync(fd, localHdr, 0, 30, localOffset);
        if (localHdr.readUInt32LE(0) !== 0x04034b50) throw new Error('Corrupt ZIP local file header');
        const dataOffset = localOffset + 30 + localHdr.readUInt16LE(26) + localHdr.readUInt16LE(28);
        if (dataOffset + compSize > fileSize) throw new Error('Corrupt ZIP entry data bounds');

        const outPath = path.resolve(stagingDir, ...entryName.split('/'));
        const stagingPrefix = stagingDir.endsWith(path.sep) ? stagingDir + '' : stagingDir + path.sep;
        if (!outPath.startsWith(stagingPrefix)) throw new Error('ZIP path escapes staging root');
        fs.mkdirSync(path.dirname(outPath), { recursive: true });

        if (method === 0) {
          const outFd = fs.openSync(outPath, 'w');
          try {
            let remaining = compSize;
            let cursor = dataOffset;
            while (remaining > 0) {
              const chunk = Math.min(remaining, copyBuf.length);
              const n = fs.readSync(fd, copyBuf, 0, chunk, cursor);
              if (n <= 0) throw new Error('Unexpected EOF reading ZIP entry');
              fs.writeSync(outFd, copyBuf, 0, n);
              cursor += n;
              remaining -= n;
            }
          } finally {
            fs.closeSync(outFd);
          }
        } else if (method === 8) {
          const compressed = Buffer.allocUnsafe(compSize);
          let off = 0;
          while (off < compSize) {
            const n = fs.readSync(fd, compressed, off, compSize - off, dataOffset + off);
            if (n <= 0) throw new Error('Unexpected EOF reading compressed ZIP entry');
            off += n;
          }
          const inflated = zlib.inflateRawSync(compressed);
          if (inflated.length !== uncompSize) throw new Error('ZIP entry size mismatch');
          fs.writeFileSync(outPath, inflated);
        } else {
          throw new Error('Unsupported ZIP compression method: ' + method);
        }
        fileCount++;
        totalBytes += uncompSize;
      }

      const reg = registerDirectory(stagingDir);
      tempDirectories.add(reg.id);
      return {
        dirId: reg.id,
        name: path.basename(canonicalZip, path.extname(canonicalZip)) || reg.name,
        zipName: path.basename(canonicalZip),
        path: reg.path,
        fileCount,
        totalBytes
      };
    } catch (err) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }); } catch {}
      throw err;
    } finally {
      fs.closeSync(fd);
    }
  }

  function releaseTempDirectory(dirId) {
    if (!tempDirectories.has(dirId)) return false;
    tempDirectories.delete(dirId);
    const dirPath = directories.get(dirId);
    directories.delete(dirId);
    if (dirPath && fs.existsSync(dirPath)) {
      try { fs.rmSync(dirPath, { recursive: true, force: true }); } catch {}
    }
    return true;
  }

  function writeNativeZipToPath(outputPath, spec) {
    const textEntries = Array.isArray(spec?.textEntries) ? spec.textEntries : [];
    const diskEntries = Array.isArray(spec?.diskEntries) ? spec.diskEntries : [];
    const totalCount = textEntries.length + diskEntries.length;
    if (totalCount > 25000) throw new Error('Too many ZIP entries');

    const outDir = path.dirname(outputPath);
    fs.mkdirSync(outDir, { recursive: true });
    const tmpZip = path.join(outDir, `.stagebook-zip-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`);
    const outFd = fs.openSync(tmpZip, 'w');
    const centralRecords = [];
    let offset = 0;

    function writeEntryHeaderAndTrack(arcPath, method, crc, compSize, uncompSize) {
      const nameBuf = Buffer.from(arcPath, 'utf8');
      const useZip64 = offset >= 0xffffffff || compSize >= 0xffffffff || uncompSize >= 0xffffffff;
      const localExtra = useZip64 ? Buffer.alloc(20) : Buffer.alloc(0);
      if (useZip64) {
        localExtra.writeUInt16LE(0x0001, 0);
        localExtra.writeUInt16LE(16, 2);
        localExtra.writeBigUInt64LE(BigInt(uncompSize), 4);
        localExtra.writeBigUInt64LE(BigInt(compSize), 12);
      }
      const hdr = Buffer.alloc(30);
      hdr.writeUInt32LE(0x04034b50, 0);
      hdr.writeUInt16LE(useZip64 ? 45 : 20, 4);
      hdr.writeUInt16LE(0x0800, 6);
      hdr.writeUInt16LE(method, 8);
      hdr.writeUInt32LE(crc >>> 0, 14);
      hdr.writeUInt32LE(useZip64 ? 0xffffffff : compSize, 18);
      hdr.writeUInt32LE(useZip64 ? 0xffffffff : uncompSize, 22);
      hdr.writeUInt16LE(nameBuf.length, 26);
      hdr.writeUInt16LE(localExtra.length, 28);

      const entryOffset = offset;
      fs.writeSync(outFd, hdr);
      fs.writeSync(outFd, nameBuf);
      if (localExtra.length) fs.writeSync(outFd, localExtra);
      offset += hdr.length + nameBuf.length + localExtra.length;

      centralRecords.push({ nameBuf, method, crc: crc >>> 0, compSize, uncompSize, entryOffset, useZip64 });
    }

    function writeBufferEntry(arcPath, rawBuf) {
      if (!isSafeArchiveRelPath(arcPath)) throw new Error('Unsafe archive entry path: ' + arcPath);
      const crc = (updateCrc32(0xffffffff, rawBuf) ^ 0xffffffff) >>> 0;
      const store = shouldStoreUncompressed(arcPath) || rawBuf.length < 64;
      let payload = rawBuf;
      let method = 0;
      if (!store) {
        const deflated = zlib.deflateRawSync(rawBuf, { level: 6 });
        if (deflated.length < rawBuf.length) {
          payload = deflated;
          method = 8;
        }
      }
      writeEntryHeaderAndTrack(arcPath, method, crc, payload.length, rawBuf.length);
      if (payload.length) {
        fs.writeSync(outFd, payload);
        offset += payload.length;
      }
    }

    function writeStreamedDiskEntry(arcPath, filePath) {
      if (!isSafeArchiveRelPath(arcPath)) throw new Error('Unsafe archive entry path: ' + arcPath);
      const stat = fs.statSync(filePath);
      const uncompSize = stat.size;
      const buf = Buffer.allocUnsafe(1024 * 1024);
      if (!shouldStoreUncompressed(arcPath) && uncompSize <= 32 * 1024 * 1024) {
        writeBufferEntry(arcPath, fs.readFileSync(filePath));
        return;
      }
      // Two-pass streaming STORED entry: constant 1 MB RAM for multi-GB audio/video!
      let crc = 0xffffffff;
      const rfd = fs.openSync(filePath, 'r');
      try {
        let n = 0;
        while ((n = fs.readSync(rfd, buf, 0, buf.length, null)) > 0) {
          crc = updateCrc32(crc, n === buf.length ? buf : buf.subarray(0, n));
        }
        crc = (crc ^ 0xffffffff) >>> 0;
        writeEntryHeaderAndTrack(arcPath, 0, crc, uncompSize, uncompSize);
        let pos = 0;
        while (pos < uncompSize) {
          const toRead = Math.min(buf.length, uncompSize - pos);
          const got = fs.readSync(rfd, buf, 0, toRead, pos);
          if (got <= 0) break;
          fs.writeSync(outFd, buf, 0, got);
          pos += got;
          offset += got;
        }
      } finally {
        fs.closeSync(rfd);
      }
    }

    try {
      for (const item of textEntries) {
        writeBufferEntry(String(item.arcPath), Buffer.from(String(item.text || ''), 'utf8'));
      }
      for (const item of diskEntries) {
        const srcPath = resolveSafePath(item.dirId, String(item.relPath));
        if (!fs.existsSync(srcPath)) throw new Error('Missing export asset: ' + item.relPath);
        if (item.sidecarKey) {
          // Streamed sidecar generation directly from disk slice (never crosses JS IPC!)
          const stat = fs.statSync(srcPath);
          const start = Math.max(0, Number(item.chunkStart) || 0);
          const length = item.chunkLength != null ? Math.min(Number(item.chunkLength), Math.max(0, stat.size - start)) : Math.max(0, stat.size - start);
          const sliceBuf = Buffer.allocUnsafe(length);
          const rfd = fs.openSync(srcPath, 'r');
          try {
            let off = 0;
            while (off < length) {
              const n = fs.readSync(rfd, sliceBuf, off, length - off, start + off);
              if (n <= 0) break;
              off += n;
            }
          } finally {
            fs.closeSync(rfd);
          }
          const sidecarText =
            'globalThis.StagebookLocalAssets=globalThis.StagebookLocalAssets||Object.create(null);globalThis.StagebookLocalAssets[' +
            JSON.stringify(String(item.sidecarKey)).replace(/</g, '\\u003c') +
            ']=' +
            JSON.stringify({ mimeType: String(item.mimeType || 'application/octet-stream'), base64: sliceBuf.toString('base64') }) +
            ';\n';
          writeBufferEntry(String(item.arcPath), Buffer.from(sidecarText, 'utf8'));
        } else {
          writeStreamedDiskEntry(String(item.arcPath), srcPath);
        }
      }

      const cdStart = offset;
      let cdSize = 0;
      for (const rec of centralRecords) {
        const extraParts = [];
        if (rec.useZip64) {
          const z = Buffer.alloc(28);
          z.writeUInt16LE(0x0001, 0);
          z.writeUInt16LE(24, 2);
          z.writeBigUInt64LE(BigInt(rec.uncompSize), 4);
          z.writeBigUInt64LE(BigInt(rec.compSize), 12);
          z.writeBigUInt64LE(BigInt(rec.entryOffset), 20);
          extraParts.push(z);
        }
        const extraBuf = extraParts.length ? Buffer.concat(extraParts) : Buffer.alloc(0);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE(rec.useZip64 ? 45 : 20, 4);
        cd.writeUInt16LE(rec.useZip64 ? 45 : 20, 6);
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(rec.method, 10);
        cd.writeUInt32LE(rec.crc, 16);
        cd.writeUInt32LE(rec.useZip64 ? 0xffffffff : rec.compSize, 20);
        cd.writeUInt32LE(rec.useZip64 ? 0xffffffff : rec.uncompSize, 24);
        cd.writeUInt16LE(rec.nameBuf.length, 28);
        cd.writeUInt16LE(extraBuf.length, 30);
        cd.writeUInt32LE(rec.useZip64 ? 0xffffffff : rec.entryOffset, 42);
        fs.writeSync(outFd, cd);
        fs.writeSync(outFd, rec.nameBuf);
        if (extraBuf.length) fs.writeSync(outFd, extraBuf);
        cdSize += cd.length + rec.nameBuf.length + extraBuf.length;
      }
      offset += cdSize;

      const needZip64Eocd = centralRecords.length >= 0xffff || cdStart >= 0xffffffff || cdSize >= 0xffffffff;
      if (needZip64Eocd) {
        const zip64EocdOffset = offset;
        const z64 = Buffer.alloc(56);
        z64.writeUInt32LE(0x06064b50, 0);
        z64.writeBigUInt64LE(44n, 4);
        z64.writeUInt16LE(45, 12);
        z64.writeUInt16LE(45, 14);
        z64.writeBigUInt64LE(BigInt(centralRecords.length), 24);
        z64.writeBigUInt64LE(BigInt(centralRecords.length), 32);
        z64.writeBigUInt64LE(BigInt(cdSize), 40);
        z64.writeBigUInt64LE(BigInt(cdStart), 48);
        fs.writeSync(outFd, z64);
        offset += z64.length;

        const loc = Buffer.alloc(20);
        loc.writeUInt32LE(0x07064b50, 0);
        loc.writeBigUInt64LE(BigInt(zip64EocdOffset), 8);
        loc.writeUInt32LE(1, 16);
        fs.writeSync(outFd, loc);
        offset += loc.length;
      }

      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(needZip64Eocd ? 0xffff : centralRecords.length, 8);
      eocd.writeUInt16LE(needZip64Eocd ? 0xffff : centralRecords.length, 10);
      eocd.writeUInt32LE(needZip64Eocd ? 0xffffffff : cdSize, 12);
      eocd.writeUInt32LE(needZip64Eocd ? 0xffffffff : cdStart, 16);
      fs.writeSync(outFd, eocd);
      offset += eocd.length;

      fs.closeSync(outFd);
      fs.renameSync(tmpZip, outputPath);
      return { saved: true, path: outputPath, bytes: offset };
    } catch (err) {
      try { fs.closeSync(outFd); } catch {}
      try { if (fs.existsSync(tmpZip)) fs.unlinkSync(tmpZip); } catch {}
      throw err;
    }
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
      engine: 'native-cas-streaming',
      path: info.path,
      defaultPath: info.defaultPath,
      isDefault: info.isDefault,
      totalBytes: 0,
      jsonBytes: 0,
      audioBytes: 0,
      audioCount: 0,
      mediaBytes: 0,
      mediaCount: 0,
      logicalMediaBytes: 0,
      uniqueMediaBytes: 0,
      savedByDedupBytes: 0,
      sidecarBytes: 0,
      sidecarCount: 0,
      backupBytes: 0,
      backupCount: 0,
      otherBytes: 0,
      freeDiskBytes: null,
      shows: {},
      allPaths: []
    };
    try {
      if (typeof fs.statfsSync === 'function') {
        const stfs = fs.statfsSync(root);
        stats.freeDiskBytes = Number(stfs.bavail) * Number(stfs.bsize);
      }
    } catch {}
    const audioExts = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.aac']);
    const mediaExts = new Set(['.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp']);
    const seenInodes = new Set();
    const seenMediaInodes = new Set();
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
        const st = fs.statSync(full);
        const size = st.size;
        const inodeKey = st.ino ? `${st.dev}:${st.ino}` : rel;
        const isFirstInode = !seenInodes.has(inodeKey);
        if (isFirstInode) {
          seenInodes.add(inodeKey);
          stats.totalBytes += size;
        }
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
        if (entry.name.endsWith('.stagebook.js')) {
          stats.sidecarBytes += size;
          stats.sidecarCount++;
        } else if (ext === '.json') {
          stats.jsonBytes += size;
        } else if (audioExts.has(ext)) {
          stats.audioBytes += size;
          stats.audioCount++;
          stats.logicalMediaBytes += size;
          if (!seenMediaInodes.has(inodeKey)) {
            seenMediaInodes.add(inodeKey);
            stats.uniqueMediaBytes += size;
          }
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += size;
        } else if (mediaExts.has(ext)) {
          stats.mediaBytes += size;
          stats.mediaCount++;
          stats.logicalMediaBytes += size;
          if (!seenMediaInodes.has(inodeKey)) {
            seenMediaInodes.add(inodeKey);
            stats.uniqueMediaBytes += size;
          }
          if (showMatch) stats.shows[showMatch[1]].mediaBytes += size;
        } else {
          stats.otherBytes += size;
        }
      }
    }
    walk(root, '');
    stats.savedByDedupBytes = Math.max(0, stats.logicalMediaBytes - stats.uniqueMediaBytes);
    return stats;
  }

  function deduplicateStorage() {
    const root = getActiveStoragePath();
    const showsRoot = path.join(root, 'shows');
    const vaultRoot = path.join(root, '.stagebook-vault', 'sha256');
    const mediaExts = new Set(['.mp3', '.m4a', '.wav', '.ogg', '.aac', '.mp4', '.webm', '.mov', '.jpg', '.jpeg', '.png', '.webp']);
    let deduplicatedFiles = 0;
    let removedSidecars = 0;
    let prunedVaultFiles = 0;
    let freedBytes = 0;

    function walkShows(dir) {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkShows(full);
          continue;
        }
        if (!entry.isFile()) continue;
        if (entry.name.endsWith('.stagebook.js')) {
          const sz = fs.statSync(full).size;
          fs.unlinkSync(full);
          removedSidecars++;
          freedBytes += sz;
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        if (!mediaExts.has(ext)) continue;
        const st = fs.statSync(full);
        const sha = sha256FileSync(full);
        const vaultFile = vaultPathForHash(root, sha, ext);
        fs.mkdirSync(path.dirname(vaultFile), { recursive: true });
        if (!fs.existsSync(vaultFile)) {
          linkOrCopyAtomic(full, vaultFile);
        } else {
          const vst = fs.statSync(vaultFile);
          if (vst.ino !== st.ino || vst.dev !== st.dev) {
            linkOrCopyAtomic(vaultFile, full);
            deduplicatedFiles++;
            freedBytes += st.size;
          }
        }
      }
    }
    walkShows(showsRoot);

    // Prune unreferenced vault files (nlink === 1 means nothing in shows/ links to it anymore)
    function walkVault(dir) {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walkVault(full);
          continue;
        }
        if (!entry.isFile()) continue;
        const st = fs.statSync(full);
        if (st.nlink <= 1) {
          fs.unlinkSync(full);
          prunedVaultFiles++;
          freedBytes += st.size;
        }
      }
    }
    walkVault(vaultRoot);

    return { deduplicatedFiles, removedSidecars, prunedVaultFiles, freedBytes };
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
    readTextBatch,
    writeTextBatch,
    beginFileWrite,
    appendFileChunk,
    commitFileWrite,
    abortFileWrite,
    copyAssetBetweenDirs,
    extractZipFileToTempDir,
    releaseTempDirectory,
    writeNativeZipToPath,
    mkdir,
    deletePath,
    saveBufferAtomic,
    recentProjects,
    recordRecent,
    clearRecent,
    getStorageInfo,
    getStorageStats,
    deduplicateStorage,
    pruneBackups,
    setStorageLocation,
    resetStorageLocation
  };
}

module.exports = { createDesktopFSService };
