'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_PORT = 47821;
const MAX_STAGED_BYTES = 150 * 1024 * 1024;
const HEARTBEAT_INTERVAL_MS = 15000;
const MAX_CLIENT_META_BODY_BYTES = 4096;
const MAX_CLIENT_NAME_LEN = 60;
const MAX_CLIENT_ROLE_LEN = 40;
const MAX_CLIENT_ID_LEN = 80;

const MEDIA_MIME_BY_EXT = Object.freeze({
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.aac': 'audio/aac',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp'
});

const CORS_HEADERS = Object.freeze({
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type, X-Stagebook-Token',
  'Access-Control-Allow-Methods': 'GET, POST, HEAD, OPTIONS'
});

function sanitizeText(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function normalizeIp(address) {
  if (typeof address !== 'string') return '';
  if (address.startsWith('::ffff:')) return address.slice(7);
  return address;
}

function interfacePriority(name, address) {
  const lower = String(name || '').toLowerCase();
  if (lower === 'en0' || lower === 'wi-fi' || lower === 'wifi' || lower.startsWith('wi-fi ') || lower === 'wlan0') {
    return 0;
  }
  if (/^(en\d+|wlan\d+|wlp\w+|eth\d+|enp\w+)$/.test(lower) || lower.includes('wi-fi') || lower.includes('ethernet')) {
    return 1;
  }
  if (/^(utun|awdl|llw|bridge|docker|veth|br-|virbr|vmnet|vboxnet|tun|tap|zt)/.test(lower)) {
    return 4;
  }
  if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(address)) {
    return 2;
  }
  return 3;
}

function enumerateLanInterfaces(port, token) {
  const seen = new Set();
  const entries = [];
  let nets = {};
  try {
    nets = os.networkInterfaces() || {};
  } catch {
    nets = {};
  }

  for (const [name, list] of Object.entries(nets)) {
    if (!Array.isArray(list)) continue;
    for (const info of list) {
      if (!info || info.internal) continue;
      if (info.family !== 'IPv4' && info.family !== 4) continue;
      const address = String(info.address || '').trim();
      if (!address || address.startsWith('169.254.') || seen.has(address)) continue;
      seen.add(address);
      entries.push({ name, address });
    }
  }

  entries.sort((a, b) => {
    const pa = interfacePriority(a.name, a.address);
    const pb = interfacePriority(b.name, b.address);
    if (pa !== pb) return pa - pb;
    const nameCmp = a.name.localeCompare(b.name);
    if (nameCmp !== 0) return nameCmp;
    return a.address.localeCompare(b.address);
  });

  if (!entries.length) {
    entries.push({ name: 'loopback', address: '127.0.0.1' });
  }

  return entries.map(({ name, address }) => ({
    name,
    address,
    url: `http://${address}:${port}/?room=${token}`
  }));
}

function validateMediaRelPath(relPath) {
  if (typeof relPath !== 'string' || !relPath) {
    return { ok: false, error: 'Invalid media path' };
  }
  if (relPath.startsWith('/') || relPath.endsWith('/') || relPath.includes('\\') || relPath.includes('\0')) {
    return { ok: false, error: 'Unsafe media path' };
  }
  const segments = relPath.split('/');
  if (segments.length < 2 || segments[0] !== 'shows') {
    return { ok: false, error: 'Media path must be inside shows/' };
  }
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      return { ok: false, error: 'Unsafe media path segment' };
    }
  }
  const ext = path.extname(segments[segments.length - 1]).toLowerCase();
  const mime = MEDIA_MIME_BY_EXT[ext];
  if (!mime) {
    return { ok: false, error: 'Unsupported media file type' };
  }
  return { ok: true, relPath, ext, mime };
}

function parseByteRange(rangeHeader, total) {
  if (typeof rangeHeader !== 'string') return { kind: 'none' };
  const trimmed = rangeHeader.trim();
  if (!trimmed) return { kind: 'none' };
  const match = /^bytes=([^,]+)$/i.exec(trimmed);
  if (!match) return { kind: 'unsatisfiable' };
  const spec = match[1].trim();
  const dashIdx = spec.indexOf('-');
  if (dashIdx === -1) return { kind: 'unsatisfiable' };
  const startStr = spec.slice(0, dashIdx).trim();
  const endStr = spec.slice(dashIdx + 1).trim();

  if (total <= 0) return { kind: 'unsatisfiable' };

  if (startStr === '' && endStr !== '') {
    if (!/^\d+$/.test(endStr)) return { kind: 'unsatisfiable' };
    const suffix = Number(endStr);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'unsatisfiable' };
    return { kind: 'range', start: Math.max(0, total - suffix), end: total - 1 };
  }

  if (!/^\d+$/.test(startStr)) return { kind: 'unsatisfiable' };
  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= total) {
    return { kind: 'unsatisfiable' };
  }

  let end;
  if (endStr === '') {
    end = total - 1;
  } else {
    if (!/^\d+$/.test(endStr)) return { kind: 'unsatisfiable' };
    end = Number(endStr);
    if (!Number.isSafeInteger(end) || end < start) {
      return { kind: 'unsatisfiable' };
    }
    if (end >= total) end = total - 1;
  }

  return { kind: 'range', start, end };
}

function formatSseEvent(eventName, payload) {
  return `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
}

function readJsonBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const finishError = (statusCode, message) => {
      if (settled) return;
      settled = true;
      const err = new Error(message);
      err.statusCode = statusCode;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        finishError(413, 'Payload too large');
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          const err = new Error('JSON body must be an object');
          err.statusCode = 400;
          reject(err);
          return;
        }
        resolve(parsed);
      } catch {
        const err = new Error('Invalid JSON payload');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', () => {
      finishError(400, 'Request stream error');
    });
  });
}

function listenServer(httpServer, targetPort) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      httpServer.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      httpServer.removeListener('error', onError);
      resolve(httpServer.address());
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(targetPort, '0.0.0.0');
  });
}

/**
 * Pure Node.js LAN Rehearsal Room HTTP + SSE server for Stagebook Electron host.
 * Streams Stagebook.html, live library JSON snapshots, Range-capable media assets,
 * and real-time playback/client events with 4-digit PIN authentication.
 */
function createLanRoomService({ fsService, getHtmlPath, appVersion = '10.1.2', onStateChange } = {}) {
  let server = null;
  let running = false;
  let port = null;
  let token = null;
  let rev = 1;
  let heartbeatTimer = null;
  const activeSockets = new Set();

  let roomMeta = {
    showTitle: '',
    songTitle: '',
    showId: null,
    songId: null,
    activeDirId: null,
    summary: '',
    updatedAt: Date.now()
  };

  let hasLibrarySnapshot = false;
  let libraryJson = JSON.stringify({
    version: 1,
    shows: [],
    workspace: { showId: null, songId: null },
    rev,
    updatedAt: roomMeta.updatedAt
  });

  let playbackState = {
    rev,
    showId: null,
    songId: null,
    time: 0,
    playing: false,
    rate: 1,
    mode: 'edit',
    followEnabled: true,
    sentAt: Date.now()
  };

  const stagedAssets = new Map();
  let stagedBytesTotal = 0;
  const clients = new Map();

  function publicClientsList() {
    return Array.from(clients.values())
      .sort((a, b) => a.connectedAt - b.connectedAt)
      .map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        connectedAt: c.connectedAt,
        ip: c.ip
      }));
  }

  function getStatus() {
    const interfaces = running && port && token ? enumerateLanInterfaces(port, token) : [];
    const urls = interfaces.map((item) => item.url);
    return {
      running,
      port: running ? port : null,
      token: running ? token : null,
      rev,
      interfaces,
      urls,
      primaryUrl: urls.length ? urls[0] : null,
      followEnabled: Boolean(playbackState.followEnabled),
      showTitle: roomMeta.showTitle,
      songTitle: roomMeta.songTitle,
      showId: roomMeta.showId,
      songId: roomMeta.songId,
      clients: publicClientsList()
    };
  }

  function notifyStateChange() {
    if (typeof onStateChange !== 'function') return;
    try {
      onStateChange(getStatus());
    } catch {}
  }

  function verifyToken(candidate) {
    if (!token || typeof candidate !== 'string') return false;
    const trimmed = candidate.trim();
    if (!trimmed) return false;
    const expectedBuf = Buffer.from(token, 'utf8');
    const providedBuf = Buffer.from(trimmed, 'utf8');
    if (expectedBuf.length !== providedBuf.length) return false;
    return crypto.timingSafeEqual(expectedBuf, providedBuf);
  }

  function extractToken(req, parsedUrl) {
    const headerVal = req.headers['x-stagebook-token'];
    if (typeof headerVal === 'string' && headerVal.trim()) return headerVal.trim();
    if (Array.isArray(headerVal) && headerVal[0]) return String(headerVal[0]).trim();
    const queryVal = parsedUrl.searchParams.get('token');
    if (typeof queryVal === 'string' && queryVal.trim()) return queryVal.trim();
    return '';
  }

  function sendJson(res, statusCode, payload, extraHeaders = {}) {
    const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
    const headers = {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': Buffer.byteLength(body, 'utf8'),
      ...extraHeaders
    };
    res.writeHead(statusCode, headers);
    if (res.req && res.req.method === 'HEAD') {
      res.end();
    } else {
      res.end(body);
    }
  }

  function broadcastRaw(chunk, { notifyOnDrop = true } = {}) {
    const dropped = [];
    for (const [id, client] of clients) {
      try {
        if (client.res.writableEnded || client.res.destroyed) {
          dropped.push([id, client]);
        } else {
          client.res.write(chunk);
        }
      } catch {
        dropped.push([id, client]);
        try { client.res.destroy(); } catch {}
      }
    }
    if (dropped.length) {
      let removedAny = false;
      for (const [id, client] of dropped) {
        if (clients.get(id) === client) {
          clients.delete(id);
          removedAny = true;
        }
      }
      if (removedAny && notifyOnDrop) {
        broadcastClients();
      }
    }
  }

  function broadcastSse(eventName, payload) {
    if (!clients.size) return;
    broadcastRaw(formatSseEvent(eventName, payload), { notifyOnDrop: true });
  }

  function broadcastClients() {
    const list = publicClientsList();
    if (clients.size) {
      const frame = formatSseEvent('clients', {
        clients: list,
        list,
        count: list.length
      });
      broadcastRaw(frame, { notifyOnDrop: false });
    }
    notifyStateChange();
  }

  function getStorageDirId() {
    if (!fsService || typeof fsService.getStorageInfo !== 'function') return null;
    try {
      const info = fsService.getStorageInfo();
      return info && info.dirId ? info.dirId : null;
    } catch {
      return null;
    }
  }

  function resolveDiskAsset(dirId, candidateRel) {
    if (!fsService || typeof fsService.resolveSafePath !== 'function' || !dirId) {
      return { status: 'not_found' };
    }
    const root = typeof fsService.getDirectoryPath === 'function' ? fsService.getDirectoryPath(dirId) : null;
    if (typeof fsService.getDirectoryPath === 'function' && !root) {
      return { status: 'not_found' };
    }

    let resolved;
    try {
      resolved = fsService.resolveSafePath(dirId, candidateRel);
    } catch (err) {
      return { status: 'forbidden', error: err && err.message ? err.message : 'Forbidden path' };
    }

    // Reject symlinks anywhere along the path under root
    if (root) {
      const relFromRoot = path.relative(root, resolved);
      if (relFromRoot.startsWith('..') || path.isAbsolute(relFromRoot)) {
        return { status: 'forbidden', error: 'Path escapes authorized root' };
      }
      const parts = relFromRoot.split(path.sep).filter(Boolean);
      let cursor = root;
      for (const part of parts) {
        cursor = path.join(cursor, part);
        let st;
        try {
          st = fs.lstatSync(cursor);
        } catch (err) {
          if (err && err.code === 'ENOENT') return { status: 'not_found' };
          return { status: 'forbidden', error: 'Cannot stat asset path' };
        }
        if (st.isSymbolicLink()) {
          return { status: 'forbidden', error: 'Symlinks are not allowed' };
        }
      }
    }

    let stat;
    try {
      stat = fs.lstatSync(resolved);
    } catch (err) {
      if (err && err.code === 'ENOENT') return { status: 'not_found' };
      return { status: 'forbidden', error: 'Cannot stat asset' };
    }
    if (stat.isSymbolicLink()) {
      return { status: 'forbidden', error: 'Symlinks are not allowed' };
    }
    if (!stat.isFile()) {
      return { status: 'not_found' };
    }
    return { status: 'ok', filePath: resolved, size: stat.size };
  }

  function serveHtmlEntry(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    const htmlPath = typeof getHtmlPath === 'function' ? getHtmlPath() : getHtmlPath;
    if (!htmlPath || typeof htmlPath !== 'string') {
      sendJson(res, 404, { ok: false, error: 'Stagebook HTML not configured' });
      return;
    }
    let stat;
    try {
      stat = fs.statSync(htmlPath);
    } catch {
      sendJson(res, 404, { ok: false, error: 'Stagebook HTML not found' });
      return;
    }
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: 'Stagebook HTML not found' });
      return;
    }
    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Length': stat.size
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(htmlPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'Failed to stream Stagebook HTML' });
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded && !stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  }

  function serveMediaResponse(req, res, source, mime) {
    const total = source.kind === 'buffer' ? source.buffer.byteLength : source.size;
    const rangeResult = parseByteRange(req.headers.range, total);

    if (rangeResult.kind === 'unsatisfiable') {
      res.writeHead(416, {
        ...CORS_HEADERS,
        'Accept-Ranges': 'bytes',
        'Content-Type': mime,
        'Cache-Control': 'private, max-age=60',
        'Content-Range': `bytes */${total}`,
        'Content-Length': 0
      });
      res.end();
      return;
    }

    const baseHeaders = {
      ...CORS_HEADERS,
      'Accept-Ranges': 'bytes',
      'Content-Type': mime,
      'Cache-Control': 'private, max-age=60'
    };

    if (rangeResult.kind === 'range') {
      const { start, end } = rangeResult;
      const chunkLen = end - start + 1;
      res.writeHead(206, {
        ...baseHeaders,
        'Content-Range': `bytes ${start}-${end}/${total}`,
        'Content-Length': chunkLen
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      if (source.kind === 'buffer') {
        res.end(source.buffer.subarray(start, end + 1));
        return;
      }
      const stream = fs.createReadStream(source.filePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: 'Failed to read media asset' });
        } else {
          res.destroy();
        }
      });
      res.on('close', () => {
        if (!res.writableEnded && !stream.destroyed) stream.destroy();
      });
      stream.pipe(res);
      return;
    }

    res.writeHead(200, {
      ...baseHeaders,
      'Content-Length': total
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    if (source.kind === 'buffer') {
      res.end(source.buffer);
      return;
    }
    const stream = fs.createReadStream(source.filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendJson(res, 500, { ok: false, error: 'Failed to read media asset' });
      } else {
        res.destroy();
      }
    });
    res.on('close', () => {
      if (!res.writableEnded && !stream.destroyed) stream.destroy();
    });
    stream.pipe(res);
  }

  function handleAssetRequest(req, res, rawTail) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }
    if (!rawTail) {
      sendJson(res, 400, { ok: false, error: 'Missing asset path' });
      return;
    }

    let decoded;
    try {
      decoded = decodeURIComponent(rawTail);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Malformed asset path encoding' });
      return;
    }

    const validation = validateMediaRelPath(decoded);
    if (!validation.ok) {
      sendJson(res, 403, { ok: false, error: validation.error });
      return;
    }

    const stagedBuf = stagedAssets.get(validation.relPath);
    if (stagedBuf) {
      serveMediaResponse(req, res, { kind: 'buffer', buffer: stagedBuf }, validation.mime);
      return;
    }

    const dirId = roomMeta.activeDirId || getStorageDirId();
    if (!dirId) {
      sendJson(res, 404, { ok: false, error: 'Asset not found' });
      return;
    }

    let disk = resolveDiskAsset(dirId, validation.relPath);
    if (disk.status === 'not_found') {
      const neatFallback = resolveDiskAsset(dirId, `演出资料/${validation.relPath}`);
      if (neatFallback.status === 'ok' || neatFallback.status === 'forbidden') {
        disk = neatFallback;
      }
    }

    if (disk.status === 'forbidden') {
      sendJson(res, 403, { ok: false, error: disk.error || 'Forbidden asset path' });
      return;
    }
    if (disk.status !== 'ok') {
      sendJson(res, 404, { ok: false, error: 'Asset not found' });
      return;
    }

    serveMediaResponse(req, res, { kind: 'file', filePath: disk.filePath, size: disk.size }, validation.mime);
  }

  function handleEventsRequest(req, res, parsedUrl) {
    if (req.method !== 'GET') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    const clientId = sanitizeText(parsedUrl.searchParams.get('clientId') || '', MAX_CLIENT_ID_LEN, '') || crypto.randomUUID();
    const name = sanitizeText(parsedUrl.searchParams.get('name') || '', MAX_CLIENT_NAME_LEN, 'Member');
    const role = sanitizeText(parsedUrl.searchParams.get('role') || '', MAX_CLIENT_ROLE_LEN, '');
    const ip = normalizeIp(req.socket?.remoteAddress || '');

    const prev = clients.get(clientId);
    if (prev) {
      clients.delete(clientId);
      try { prev.res.end(); } catch {}
      try { prev.res.destroy(); } catch {}
    }

    req.setTimeout?.(0);
    res.setTimeout?.(0);
    req.socket?.setKeepAlive?.(true, HEARTBEAT_INTERVAL_MS);

    res.writeHead(200, {
      ...CORS_HEADERS,
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.flushHeaders?.();

    const entry = {
      id: clientId,
      name,
      role,
      connectedAt: Date.now(),
      res,
      ip
    };
    clients.set(clientId, entry);

    const onDisconnect = () => {
      if (clients.get(clientId) !== entry) return;
      clients.delete(clientId);
      broadcastClients();
    };
    res.on('close', onDisconnect);
    req.on('aborted', onDisconnect);
    req.socket?.on('close', onDisconnect);

    try {
      res.write(formatSseEvent('state', { ...playbackState }));
    } catch {
      onDisconnect();
      return;
    }

    broadcastClients();
  }

  async function handleClientMetaRequest(req, res) {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req, MAX_CLIENT_META_BODY_BYTES);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message || 'Invalid body' });
      return;
    }

    const clientId = sanitizeText(typeof body.clientId === 'string' ? body.clientId : '', MAX_CLIENT_ID_LEN, '');
    const existing = clientId ? clients.get(clientId) : null;
    if (existing) {
      if (body.name !== undefined) {
        const nextName = sanitizeText(String(body.name ?? ''), MAX_CLIENT_NAME_LEN, '');
        if (nextName) existing.name = nextName;
      }
      if (body.role !== undefined) {
        existing.role = sanitizeText(String(body.role ?? ''), MAX_CLIENT_ROLE_LEN, '');
      }
      broadcastClients();
    }

    sendJson(res, 200, { ok: true });
  }

  function handleRequest(req, res) {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        ...CORS_HEADERS,
        'Cache-Control': 'no-store'
      });
      res.end();
      return;
    }

    const rawUrl = String(req.url || '/');
    const qIdx = rawUrl.indexOf('?');
    const rawPathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;

    let parsedUrl;
    try {
      parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
    } catch {
      sendJson(res, 400, { ok: false, error: 'Bad request URL' });
      return;
    }

    const pathname = parsedUrl.pathname;

    // Public app HTML entry (no token required)
    if (rawPathname === '/' || rawPathname === '/Stagebook.html') {
      serveHtmlEntry(req, res);
      return;
    }

    // All /api/* routes require valid room PIN token
    const isAssetRoute = rawPathname.startsWith('/api/asset/');
    const isApiRoute = isAssetRoute || pathname.startsWith('/api/');
    if (isApiRoute) {
      const suppliedToken = extractToken(req, parsedUrl);
      if (!verifyToken(suppliedToken)) {
        sendJson(res, 401, { ok: false, error: 'Invalid room code' });
        return;
      }
    }

    if (isAssetRoute) {
      handleAssetRequest(req, res, rawPathname.slice('/api/asset/'.length));
      return;
    }

    if (pathname === '/api/info') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, {
        ok: true,
        version: appVersion,
        platform: 'electron',
        rev,
        serverTime: Date.now(),
        showTitle: roomMeta.showTitle,
        songTitle: roomMeta.songTitle,
        showId: roomMeta.showId,
        songId: roomMeta.songId,
        followEnabled: Boolean(playbackState.followEnabled),
        state: { ...playbackState },
        clients: publicClientsList()
      });
      return;
    }

    if (pathname === '/api/library') {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { ok: false, error: 'Method not allowed' });
        return;
      }
      sendJson(res, 200, libraryJson, { 'X-Stagebook-Rev': String(rev) });
      return;
    }

    if (pathname === '/api/events') {
      handleEventsRequest(req, res, parsedUrl);
      return;
    }

    if (pathname === '/api/client-meta') {
      void handleClientMetaRequest(req, res);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Not found' });
  }

  function applyPayloadFields(payload = {}) {
    if (!payload || typeof payload !== 'object') return;
    if (typeof payload.libraryJson === 'string') {
      libraryJson = payload.libraryJson;
      hasLibrarySnapshot = true;
    } else if (payload.libraryJson && typeof payload.libraryJson === 'object') {
      libraryJson = JSON.stringify(payload.libraryJson);
      hasLibrarySnapshot = true;
    }
    if (payload.showTitle !== undefined) roomMeta.showTitle = String(payload.showTitle ?? '');
    if (payload.songTitle !== undefined) roomMeta.songTitle = String(payload.songTitle ?? '');
    if (payload.showId !== undefined) {
      roomMeta.showId = payload.showId === null ? null : String(payload.showId);
      playbackState.showId = roomMeta.showId;
    }
    if (payload.songId !== undefined) {
      roomMeta.songId = payload.songId === null ? null : String(payload.songId);
      playbackState.songId = roomMeta.songId;
    }
    if (payload.activeDirId !== undefined) {
      roomMeta.activeDirId = payload.activeDirId ? String(payload.activeDirId) : null;
    }
    if (payload.summary !== undefined) roomMeta.summary = String(payload.summary ?? '');
    if (payload.followEnabled !== undefined) {
      playbackState.followEnabled = Boolean(payload.followEnabled);
    }
    if (payload.mode !== undefined && typeof payload.mode === 'string' && payload.mode.trim()) {
      playbackState.mode = payload.mode.trim().slice(0, 32);
    }
    if (payload.time !== undefined && Number.isFinite(Number(payload.time))) {
      playbackState.time = Math.max(0, Number(payload.time));
    }
    if (payload.playing !== undefined) {
      playbackState.playing = Boolean(payload.playing);
    }
    if (payload.rate !== undefined && Number.isFinite(Number(payload.rate)) && Number(payload.rate) > 0) {
      playbackState.rate = Number(payload.rate);
    }
  }

  async function startRoom(options = {}) {
    const opts = options && typeof options === 'object' ? options : {};

    if (running && server) {
      if (opts.libraryJson !== undefined) {
        return updateLibrary(opts);
      }
      applyPayloadFields(opts);
      playbackState.rev = rev;
      playbackState.sentAt = Date.now();
      notifyStateChange();
      return getStatus();
    }

    rev = 1;
    token = String(crypto.randomInt(1000, 10000));
    const now = Date.now();
    roomMeta.updatedAt = now;
    playbackState = {
      rev,
      showId: roomMeta.showId,
      songId: roomMeta.songId,
      time: 0,
      playing: false,
      rate: 1,
      mode: 'edit',
      followEnabled: true,
      sentAt: now
    };
    applyPayloadFields(opts);
    if (opts.libraryJson === undefined && !hasLibrarySnapshot) {
      libraryJson = JSON.stringify({
        version: 1,
        shows: [],
        workspace: { showId: roomMeta.showId, songId: roomMeta.songId },
        rev,
        updatedAt: roomMeta.updatedAt
      });
    }
    playbackState.rev = rev;
    playbackState.sentAt = Date.now();

    const rawPort = opts.port !== undefined && opts.port !== null
      ? Number(opts.port)
      : (opts.preferredPort !== undefined && opts.preferredPort !== null
          ? Number(opts.preferredPort)
          : DEFAULT_PORT);
    const targetPort = Number.isInteger(rawPort) && rawPort >= 0 && rawPort <= 65535
      ? rawPort
      : DEFAULT_PORT;

    const createBoundServer = async (bindPort) => {
      const candidate = http.createServer(handleRequest);
      candidate.on('connection', (socket) => {
        activeSockets.add(socket);
        socket.on('close', () => activeSockets.delete(socket));
      });
      try {
        const addr = await listenServer(candidate, bindPort);
        candidate.on('error', () => {});
        return { srv: candidate, boundPort: addr && typeof addr === 'object' ? addr.port : bindPort };
      } catch (err) {
        try { candidate.close(); } catch {}
        throw err;
      }
    };

    let bound;
    try {
      bound = await createBoundServer(targetPort);
    } catch (err) {
      if (targetPort !== 0 && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
        bound = await createBoundServer(0);
      } else {
        token = null;
        throw err;
      }
    }

    server = bound.srv;
    port = bound.boundPort;
    running = true;

    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    heartbeatTimer = setInterval(() => {
      if (!running || !clients.size) return;
      broadcastRaw(': ping\n\n', { notifyOnDrop: true });
    }, HEARTBEAT_INTERVAL_MS);
    heartbeatTimer.unref();

    notifyStateChange();
    return getStatus();
  }

  async function stopRoom() {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }

    const sseEntries = Array.from(clients.values());
    clients.clear();

    const closedFrame = formatSseEvent('closed', { reason: 'host-stopped' });
    const flushTasks = sseEntries.map((client) => new Promise((resolve) => {
      let settled = false;
      const sock = client.res.socket;
      const finish = (forceDestroy) => {
        if (settled) return;
        settled = true;
        if (forceDestroy) {
          try { client.res.destroy(); } catch {}
          try { sock?.destroy(); } catch {}
        }
        resolve();
      };
      const timer = setTimeout(() => finish(true), 250);
      timer.unref();
      try {
        if (client.res.writableEnded || client.res.destroyed) {
          clearTimeout(timer);
          finish(true);
          return;
        }
        if (sock) {
          sock.once('close', () => {
            clearTimeout(timer);
            finish(false);
          });
        }
        client.res.end(closedFrame, 'utf8', () => {
          try { sock?.end(); } catch {}
          if (!sock || sock.destroyed) {
            clearTimeout(timer);
            finish(false);
          }
        });
      } catch {
        clearTimeout(timer);
        finish(true);
      }
    }));

    if (flushTasks.length) {
      await Promise.all(flushTasks);
    }

    stagedAssets.clear();
    stagedBytesTotal = 0;

    const srv = server;
    server = null;
    running = false;
    port = null;
    token = null;

    if (srv) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        try {
          srv.close(finish);
        } catch {
          finish();
        }
        if (typeof srv.closeIdleConnections === 'function') {
          try { srv.closeIdleConnections(); } catch {}
        }
        for (const sock of activeSockets) {
          try { sock.destroy(); } catch {}
        }
        activeSockets.clear();
        if (typeof srv.closeAllConnections === 'function') {
          try { srv.closeAllConnections(); } catch {}
        }
      });
    } else {
      for (const sock of activeSockets) {
        try { sock.destroy(); } catch {}
      }
      activeSockets.clear();
    }

    notifyStateChange();
    return getStatus();
  }

  function updateLibrary({ libraryJson: nextLibJson, showTitle, songTitle, showId, songId, activeDirId, summary } = {}) {
    const updatedAt = Date.now();
    applyPayloadFields({
      libraryJson: nextLibJson,
      showTitle,
      songTitle,
      showId,
      songId,
      activeDirId,
      summary
    });
    roomMeta.updatedAt = updatedAt;
    rev += 1;
    playbackState.rev = rev;
    playbackState.sentAt = updatedAt;

    broadcastSse('library', {
      rev,
      updatedAt,
      showTitle: roomMeta.showTitle,
      songTitle: roomMeta.songTitle,
      summary: roomMeta.summary
    });

    notifyStateChange();
    return getStatus();
  }

  function stageAsset(relPath, base64) {
    const validation = validateMediaRelPath(relPath);
    if (!validation.ok) {
      throw new Error(validation.error);
    }
    if (typeof base64 !== 'string') {
      throw new Error('Invalid base64 payload');
    }
    const buf = Buffer.from(base64, 'base64');
    const prev = stagedAssets.get(validation.relPath);
    const prevBytes = prev ? prev.byteLength : 0;
    const nextTotal = stagedBytesTotal - prevBytes + buf.byteLength;
    if (nextTotal > MAX_STAGED_BYTES) {
      throw new Error(`Staged media memory limit exceeded (${MAX_STAGED_BYTES} bytes)`);
    }
    stagedAssets.set(validation.relPath, buf);
    stagedBytesTotal = nextTotal;
    return { ok: true, bytes: buf.byteLength };
  }

  function clearStagedAssets() {
    stagedAssets.clear();
    stagedBytesTotal = 0;
  }

  function broadcastState(partialState = {}) {
    const input = partialState && typeof partialState === 'object' ? partialState : {};
    const prevFollow = playbackState.followEnabled;
    if (input.showId !== undefined) {
      playbackState.showId = input.showId === null ? null : String(input.showId);
      roomMeta.showId = playbackState.showId;
    }
    if (input.songId !== undefined) {
      playbackState.songId = input.songId === null ? null : String(input.songId);
      roomMeta.songId = playbackState.songId;
    }
    if (input.showTitle !== undefined) {
      roomMeta.showTitle = String(input.showTitle ?? '');
    }
    if (input.songTitle !== undefined) {
      roomMeta.songTitle = String(input.songTitle ?? '');
    }
    if (input.time !== undefined && Number.isFinite(Number(input.time))) {
      playbackState.time = Math.max(0, Number(input.time));
    }
    if (input.playing !== undefined) {
      playbackState.playing = Boolean(input.playing);
    }
    if (input.rate !== undefined && Number.isFinite(Number(input.rate)) && Number(input.rate) > 0) {
      playbackState.rate = Number(input.rate);
    }
    if (input.mode !== undefined && typeof input.mode === 'string' && input.mode.trim()) {
      playbackState.mode = input.mode.trim().slice(0, 32);
    }
    if (input.followEnabled !== undefined) {
      playbackState.followEnabled = Boolean(input.followEnabled);
    }
    playbackState.rev = rev;
    playbackState.sentAt = Date.now();
    const snapshot = { ...playbackState };
    broadcastSse('state', snapshot);
    if (prevFollow !== playbackState.followEnabled) {
      notifyStateChange();
    }
    return snapshot;
  }

  return {
    startRoom,
    stopRoom,
    getStatus,
    updateLibrary,
    stageAsset,
    clearStagedAssets,
    broadcastState
  };
}

module.exports = { createLanRoomService };
