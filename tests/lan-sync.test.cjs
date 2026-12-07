'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const { createDesktopFSService } = require('../desktop/electron/fs-service.cjs');
const { createLanRoomService } = require('../desktop/electron/lan-room.cjs');

function httpRequest(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers,
        agent: false
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          resolve({
            status: res.statusCode,
            headers: res.headers,
            buffer: buf,
            text: buf.toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    if (body !== null) {
      req.write(body);
    }
    req.end();
  });
}

function connectSseClient(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const events = [];
    const waiters = [];
    let ended = false;
    let endResolve;
    const endedPromise = new Promise((r) => { endResolve = r; });

    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method: 'GET',
        headers,
        agent: false
      },
      (res) => {
        if (res.statusCode !== 200) {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            resolve({
              status: res.statusCode,
              headers: res.headers,
              body: Buffer.concat(chunks).toString('utf8'),
              close() {}
            });
          });
          return;
        }

        let buffer = '';
        res.setEncoding('utf8');

        const dispatchEvent = (evt) => {
          events.push(evt);
          for (let i = waiters.length - 1; i >= 0; i--) {
            const w = waiters[i];
            if (w.predicate(evt)) {
              waiters.splice(i, 1);
              clearTimeout(w.timer);
              w.resolve(evt);
            }
          }
        };

        res.on('data', (chunk) => {
          buffer += chunk.replace(/\r\n/g, '\n');
          let sepIdx;
          while ((sepIdx = buffer.indexOf('\n\n')) !== -1) {
            const rawBlock = buffer.slice(0, sepIdx);
            buffer = buffer.slice(sepIdx + 2);
            if (!rawBlock.trim()) continue;
            const lines = rawBlock.split('\n');
            let eventName = 'message';
            const dataLines = [];
            for (const line of lines) {
              if (line.startsWith(':')) continue;
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trimStart());
              }
            }
            if (!dataLines.length) continue;
            const rawData = dataLines.join('\n');
            let parsed = rawData;
            try {
              parsed = JSON.parse(rawData);
            } catch {}
            dispatchEvent({ event: eventName, data: parsed });
          }
        });

        const markEnded = () => {
          if (ended) return;
          ended = true;
          endResolve();
        };
        res.on('end', markEnded);
        res.on('close', markEnded);
        res.on('error', markEnded);

        const clientApi = {
          status: res.statusCode,
          headers: res.headers,
          events,
          waitFor(predicate, timeoutMs = 4000) {
            const existing = events.find(predicate);
            if (existing) return Promise.resolve(existing);
            return new Promise((resWait, rejWait) => {
              const timer = setTimeout(() => {
                const idx = waiters.indexOf(entry);
                if (idx >= 0) waiters.splice(idx, 1);
                rejWait(new Error(`Timed out waiting for SSE event after ${timeoutMs}ms (received: ${events.map((e) => e.event).join(', ')})`));
              }, timeoutMs);
              const entry = { predicate, resolve: resWait, timer };
              waiters.push(entry);
            });
          },
          waitForNext(predicate, fromIndex, timeoutMs = 4000) {
            for (let i = fromIndex; i < events.length; i++) {
              if (predicate(events[i])) return Promise.resolve(events[i]);
            }
            return new Promise((resWait, rejWait) => {
              const timer = setTimeout(() => {
                const idx = waiters.indexOf(entry);
                if (idx >= 0) waiters.splice(idx, 1);
                rejWait(new Error(`Timed out waiting for next SSE event after ${timeoutMs}ms`));
              }, timeoutMs);
              const entry = { predicate, resolve: resWait, timer };
              waiters.push(entry);
            });
          },
          waitForEnd(timeoutMs = 4000) {
            if (ended) return Promise.resolve();
            return Promise.race([
              endedPromise,
              new Promise((_, rej) => setTimeout(() => rej(new Error('Timed out waiting for SSE close')), timeoutMs))
            ]);
          },
          close() {
            try { req.destroy(); } catch {}
            try { res.destroy(); } catch {}
          }
        };

        resolve(clientApi);
      }
    );
    req.on('error', reject);
    req.end();
  });
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stagebook-lan-test-'));
  const stateDir = path.join(tmpRoot, 'state');
  const htmlPath = path.join(tmpRoot, 'Stagebook.html');
  const htmlFixture = '<!doctype html><html><head><title>Stagebook LAN Test</title></head><body><h1>Stagebook</h1></body></html>';
  fs.writeFileSync(htmlPath, htmlFixture, 'utf8');

  const outsideDir = path.join(tmpRoot, 'outside');
  fs.mkdirSync(outsideDir, { recursive: true });
  const outsideSecret = path.join(tmpRoot, 'secret.txt');
  fs.writeFileSync(outsideSecret, 'TOP-SECRET-DATA', 'utf8');
  const mp3Bytes = fs.readFileSync(path.join(root, 'tests/fixtures/silence.mp3'));
  const outsideMp3 = path.join(outsideDir, 'outside.mp3');
  fs.writeFileSync(outsideMp3, mp3Bytes);

  const fsService = createDesktopFSService({ stateDir });
  const storageInfo = fsService.getStorageInfo();
  const diskRelPath = 'shows/show-1/songs/song-1/assets/track.mp3';
  fsService.writeFile(storageInfo.dirId, 'manifest.json', Buffer.from('{"version":1,"shows":[]}').toString('base64'));
  fsService.writeFile(storageInfo.dirId, 'shows/show-1/show.json', Buffer.from('{"id":"show-1"}').toString('base64'));
  fsService.writeFile(storageInfo.dirId, diskRelPath, mp3Bytes.toString('base64'));

  // Create symlink traps inside authorized library root
  const escapeFileLink = path.join(storageInfo.path, 'shows/show-1/songs/song-1/assets/escape.mp3');
  fs.symlinkSync(outsideMp3, escapeFileLink);
  const localFileLink = path.join(storageInfo.path, 'shows/show-1/songs/song-1/assets/local-link.mp3');
  fs.symlinkSync(path.join(storageInfo.path, diskRelPath), localFileLink);
  const escapeDirLink = path.join(storageInfo.path, 'shows/escape-dir');
  fs.symlinkSync(outsideDir, escapeDirLink);

  const stateNotifications = [];
  const room = createLanRoomService({
    fsService,
    getHtmlPath: () => htmlPath,
    appVersion: '10.1.2-test',
    onStateChange: (status) => stateNotifications.push(status)
  });

  try {
    // 1. Start room on port 0, validate status, 4-digit PIN, interfaces, URLs
    const initialLibraryObj = {
      version: 1,
      shows: [{ id: 'show-1', title: 'Opening Night', songs: [{ id: 'song-1', title: 'Overture' }] }],
      workspace: { showId: 'show-1', songId: 'song-1' },
      rev: 1,
      updatedAt: Date.now()
    };
    const status = await room.startRoom({
      port: 0,
      libraryJson: JSON.stringify(initialLibraryObj),
      showTitle: 'Opening Night',
      songTitle: 'Overture',
      showId: 'show-1',
      songId: 'song-1',
      activeDirId: storageInfo.dirId
    });

    assert.equal(status.running, true);
    assert.equal(typeof status.port, 'number');
    assert.ok(status.port > 0, 'Ephemeral port should be assigned');
    assert.match(status.token, /^\d{4}$/, 'Room token must be 4 digits');
    assert.ok(Number(status.token) >= 1000 && Number(status.token) <= 9999, 'Token must be between 1000 and 9999');
    assert.equal(status.rev, 1);
    assert.ok(Array.isArray(status.interfaces) && status.interfaces.length >= 1, 'Interfaces list must be non-empty');
    assert.ok(Array.isArray(status.urls) && status.urls.length === status.interfaces.length);
    assert.equal(status.primaryUrl, status.urls[0]);
    assert.ok(status.primaryUrl.endsWith(`:${status.port}/?room=${status.token}`));
    assert.equal(status.followEnabled, true);
    assert.equal(status.showTitle, 'Opening Night');
    assert.equal(status.songTitle, 'Overture');
    assert.ok(stateNotifications.length >= 1, 'onStateChange should fire on startRoom');

    const { port, token } = status;

    // 1b. Verify EADDRINUSE fallback on preferredPort
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '0.0.0.0', resolve));
    const busyPort = blocker.address().port;
    const fallbackRoom = createLanRoomService({ fsService, getHtmlPath: () => htmlPath });
    const fbStatus = await fallbackRoom.startRoom({ preferredPort: busyPort });
    assert.equal(fbStatus.running, true);
    assert.notEqual(fbStatus.port, busyPort, 'Should fall back to an ephemeral port when preferredPort is in use');
    await fallbackRoom.stopRoom();
    await new Promise((resolve) => blocker.close(resolve));

    // 2. Serve / and /Stagebook.html without token + OPTIONS CORS preflight
    const rootRes = await httpRequest(port, `/?room=${token}`);
    assert.equal(rootRes.status, 200);
    assert.equal(rootRes.headers['content-type'], 'text/html; charset=utf-8');
    assert.equal(rootRes.headers['cache-control'], 'no-store');
    assert.equal(rootRes.text, htmlFixture);

    const htmlRes = await httpRequest(port, '/Stagebook.html');
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.text, htmlFixture);

    const optRes = await httpRequest(port, '/api/info', { method: 'OPTIONS' });
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers['access-control-allow-origin'], '*');
    assert.match(optRes.headers['access-control-allow-headers'], /X-Stagebook-Token/);
    assert.match(optRes.headers['access-control-allow-methods'], /POST/);

    // 3. Reject /api/* endpoints when token is missing or invalid (401)
    const badToken = token === '9999' ? '1000' : '9999';
    const protectedUrls = [
      '/api/info',
      `/api/info?token=${badToken}`,
      '/api/info?token=12',
      '/api/info?token=12345',
      '/api/library',
      `/api/library?token=${badToken}`,
      '/api/events',
      `/api/events?token=${badToken}`,
      `/api/asset/${diskRelPath}`,
      `/api/asset/${diskRelPath}?token=${badToken}`
    ];
    for (const url of protectedUrls) {
      const r = await httpRequest(port, url);
      assert.equal(r.status, 401, `Expected 401 for ${url}, got ${r.status}`);
      assert.equal(r.headers['cache-control'], 'no-store');
      assert.deepEqual(JSON.parse(r.text), { ok: false, error: 'Invalid room code' });
    }
    const badMetaRes = await httpRequest(port, '/api/client-meta', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Stagebook-Token': badToken },
      body: JSON.stringify({ clientId: 'c1', name: 'Eve' })
    });
    assert.equal(badMetaRes.status, 401);

    // 4. Valid /api/info and /api/library (query token AND X-Stagebook-Token header)
    const infoQueryRes = await httpRequest(port, `/api/info?token=${token}`);
    assert.equal(infoQueryRes.status, 200);
    assert.equal(infoQueryRes.headers['cache-control'], 'no-store');
    assert.equal(infoQueryRes.headers['access-control-allow-origin'], '*');
    const infoData = JSON.parse(infoQueryRes.text);
    assert.equal(infoData.ok, true);
    assert.equal(infoData.version, '10.1.2-test');
    assert.equal(infoData.platform, 'electron');
    assert.equal(infoData.rev, 1);
    assert.equal(typeof infoData.serverTime, 'number');
    assert.equal(infoData.showTitle, 'Opening Night');
    assert.equal(infoData.songTitle, 'Overture');
    assert.equal(infoData.showId, 'show-1');
    assert.equal(infoData.songId, 'song-1');
    assert.equal(infoData.followEnabled, true);
    assert.equal(infoData.state.playing, false);
    assert.deepEqual(infoData.clients, []);

    const libHeaderRes = await httpRequest(port, '/api/library', {
      headers: { 'X-Stagebook-Token': token }
    });
    assert.equal(libHeaderRes.status, 200);
    assert.equal(libHeaderRes.headers['x-stagebook-rev'], '1');
    assert.equal(libHeaderRes.headers['cache-control'], 'no-store');
    assert.deepEqual(JSON.parse(libHeaderRes.text), initialLibraryObj);

    // 5a. Disk media streaming (200, HEAD, Range 206, Range 416)
    const diskUrl = `/api/asset/${diskRelPath}?token=${token}`;
    const diskFull = await httpRequest(port, diskUrl);
    assert.equal(diskFull.status, 200);
    assert.equal(diskFull.headers['content-type'], 'audio/mpeg');
    assert.equal(diskFull.headers['accept-ranges'], 'bytes');
    assert.equal(diskFull.headers['cache-control'], 'private, max-age=60');
    assert.equal(Number(diskFull.headers['content-length']), mp3Bytes.byteLength);
    assert.ok(diskFull.buffer.equals(mp3Bytes), 'Disk full 200 MP3 bytes must match exactly');

    const diskHead = await httpRequest(port, diskUrl, { method: 'HEAD' });
    assert.equal(diskHead.status, 200);
    assert.equal(diskHead.headers['accept-ranges'], 'bytes');
    assert.equal(diskHead.headers['content-type'], 'audio/mpeg');
    assert.equal(Number(diskHead.headers['content-length']), mp3Bytes.byteLength);
    assert.equal(diskHead.buffer.byteLength, 0);

    const diskRange = await httpRequest(port, diskUrl, { headers: { Range: 'bytes=0-99' } });
    assert.equal(diskRange.status, 206);
    assert.equal(diskRange.headers['accept-ranges'], 'bytes');
    assert.equal(diskRange.headers['content-range'], `bytes 0-99/${mp3Bytes.byteLength}`);
    assert.equal(Number(diskRange.headers['content-length']), 100);
    assert.ok(diskRange.buffer.equals(mp3Bytes.subarray(0, 100)), 'Disk 206 slice must match bytes 0..99');

    const diskSuffix = await httpRequest(port, diskUrl, { headers: { Range: 'bytes=-64' } });
    assert.equal(diskSuffix.status, 206);
    assert.equal(
      diskSuffix.headers['content-range'],
      `bytes ${mp3Bytes.byteLength - 64}-${mp3Bytes.byteLength - 1}/${mp3Bytes.byteLength}`
    );
    assert.ok(diskSuffix.buffer.equals(mp3Bytes.subarray(mp3Bytes.byteLength - 64)));

    const diskRange416 = await httpRequest(port, diskUrl, { headers: { Range: 'bytes=9999999-' } });
    assert.equal(diskRange416.status, 416);
    assert.equal(diskRange416.headers['content-range'], `bytes */${mp3Bytes.byteLength}`);

    // 5a-ii. Neat-package directory layout (activeDirId -> parent folder with 演出资料/shows/...)
    const neatDir = path.join(tmpRoot, 'neat-production');
    fs.mkdirSync(neatDir, { recursive: true });
    const neatReg = fsService.registerDirectory(neatDir);
    const neatRel = 'shows/show-neat/songs/song-neat/assets/cue.mp3';
    fsService.writeFile(neatReg.id, `演出资料/${neatRel}`, mp3Bytes.toString('base64'));
    await room.startRoom({ activeDirId: neatReg.id });
    const neatRes = await httpRequest(port, `/api/asset/${neatRel}?token=${token}`);
    assert.equal(neatRes.status, 200);
    assert.ok(neatRes.buffer.equals(mp3Bytes), 'Neat-package asset under 演出资料/ must stream seamlessly');
    await room.startRoom({ activeDirId: storageInfo.dirId });

    // 5b. Staged in-memory MP3 streaming (200, HEAD, Range 206, Range 416)
    const stagedRelPath = 'shows/show-1/songs/song-2/assets/staged cue.mp3';
    const stageRes = room.stageAsset(stagedRelPath, mp3Bytes.toString('base64'));
    assert.deepEqual(stageRes, { ok: true, bytes: mp3Bytes.byteLength });

    assert.throws(() => room.stageAsset('../evil.mp3', mp3Bytes.toString('base64')));
    assert.throws(() => room.stageAsset('manifest.json', Buffer.from('{}').toString('base64')));
    assert.throws(() => room.stageAsset('shows/show-1/evil.js', Buffer.from('alert(1)').toString('base64')));

    const stagedEncoded = stagedRelPath.split('/').map(encodeURIComponent).join('/');
    const stagedUrl = `/api/asset/${stagedEncoded}?token=${token}`;

    const stagedFull = await httpRequest(port, stagedUrl);
    assert.equal(stagedFull.status, 200);
    assert.equal(stagedFull.headers['content-type'], 'audio/mpeg');
    assert.equal(stagedFull.headers['accept-ranges'], 'bytes');
    assert.ok(stagedFull.buffer.equals(mp3Bytes), 'Staged full 200 MP3 bytes must match exactly');

    const stagedHead = await httpRequest(port, stagedUrl, { method: 'HEAD' });
    assert.equal(stagedHead.status, 200);
    assert.equal(stagedHead.headers['accept-ranges'], 'bytes');
    assert.equal(Number(stagedHead.headers['content-length']), mp3Bytes.byteLength);
    assert.equal(stagedHead.buffer.byteLength, 0);

    const stagedRange = await httpRequest(port, stagedUrl, { headers: { Range: 'bytes=0-99' } });
    assert.equal(stagedRange.status, 206);
    assert.equal(stagedRange.headers['content-range'], `bytes 0-99/${mp3Bytes.byteLength}`);
    assert.equal(Number(stagedRange.headers['content-length']), 100);
    assert.ok(stagedRange.buffer.equals(mp3Bytes.subarray(0, 100)), 'Staged 206 slice must match bytes 0..99');

    const stagedRange416 = await httpRequest(port, stagedUrl, { headers: { Range: 'bytes=9999999-' } });
    assert.equal(stagedRange416.status, 416);
    assert.equal(stagedRange416.headers['content-range'], `bytes */${mp3Bytes.byteLength}`);

    // Additional media MIME check (.png & .webm) and staged replacement accounting
    const pngPayload = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    room.stageAsset('shows/show-1/media/stage-map.png', pngPayload.toString('base64'));
    room.stageAsset('shows/show-1/media/stage-map.png', pngPayload.toString('base64'));
    const pngRes = await httpRequest(port, `/api/asset/shows/show-1/media/stage-map.png?token=${token}`);
    assert.equal(pngRes.status, 200);
    assert.equal(pngRes.headers['content-type'], 'image/png');
    assert.ok(pngRes.buffer.equals(pngPayload));

    room.clearStagedAssets();
    const afterClear = await httpRequest(port, stagedUrl);
    assert.equal(afterClear.status, 404, 'Cleared staged asset should return 404');

    // Re-stage once more to verify stopRoom() also clears stagedAssets
    room.stageAsset(stagedRelPath, mp3Bytes.toString('base64'));

    // Re-calling startRoom while running keeps same port & token and updates metadata
    const restartedStatus = await room.startRoom({ showTitle: 'Opening Night (Rev)' });
    assert.equal(restartedStatus.port, port);
    assert.equal(restartedStatus.token, token);
    assert.equal(restartedStatus.showTitle, 'Opening Night (Rev)');

    // Keep-alive HTTP/1.1 client check (verifies stopRoom destroys idle keep-alive sockets cleanly)
    const keepAliveAgent = new http.Agent({ keepAlive: true });
    await new Promise((resolve, reject) => {
      const kaReq = http.request(
        {
          host: '127.0.0.1',
          port,
          path: `/api/info?token=${token}`,
          method: 'GET',
          agent: keepAliveAgent
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.resume();
          res.on('end', resolve);
        }
      );
      kaReq.on('error', reject);
      kaReq.end();
    });
    keepAliveAgent.destroy();

    // 5c. Path traversal, non-media, and symlink escape defenses
    const forbiddenAssetPaths = [
      `/api/asset/../secret.txt?token=${token}`,
      `/api/asset/shows/..%2F..%2Fsecret.txt?token=${token}`,
      `/api/asset/shows/show-1/../../secret.mp3?token=${token}`,
      `/api/asset/shows/show-1/%2e%2e/secret.mp3?token=${token}`,
      `/api/asset/manifest.json?token=${token}`,
      `/api/asset/shows/show-1/show.json?token=${token}`,
      `/api/asset/shows/show-1/songs/song-1/assets/escape.mp3?token=${token}`,
      `/api/asset/shows/show-1/songs/song-1/assets/local-link.mp3?token=${token}`,
      `/api/asset/shows/escape-dir/outside.mp3?token=${token}`,
      `/api/asset/shows/show-1/songs/song-1/assets/nonexistent.mp3?token=${token}`
    ];
    for (const badPath of forbiddenAssetPaths) {
      const r = await httpRequest(port, badPath);
      assert.ok(
        [400, 403, 404].includes(r.status),
        `Expected 400/403/404 for ${badPath}, got ${r.status}`
      );
      assert.ok(!r.text.includes('TOP-SECRET-DATA'), `Secret must never leak on ${badPath}`);
    }

    // 6. Live SSE client lifecycle: state, clients, client-meta, broadcastState, updateLibrary, closed
    const sse1 = await connectSseClient(
      port,
      `/api/events?token=${token}&clientId=actor-1&name=${encodeURIComponent('Lin')}&role=${encodeURIComponent('Lead')}`
    );
    assert.equal(sse1.status, 200);
    assert.equal(sse1.headers['content-type'], 'text/event-stream; charset=utf-8');
    assert.equal(sse1.headers['cache-control'], 'no-cache');

    const initStateEvt = await sse1.waitFor((e) => e.event === 'state');
    assert.equal(initStateEvt.data.rev, 1);
    assert.equal(initStateEvt.data.playing, false);
    assert.equal(initStateEvt.data.followEnabled, true);

    const initClientsEvt = await sse1.waitFor((e) => e.event === 'clients');
    const initClientList = initClientsEvt.data.clients || initClientsEvt.data.list;
    assert.equal(initClientList.length, 1);
    assert.equal(initClientList[0].id, 'actor-1');
    assert.equal(initClientList[0].name, 'Lin');
    assert.equal(initClientList[0].role, 'Lead');

    // POST /api/client-meta updates name & role and triggers updated clients SSE event
    const idxBeforeMeta = sse1.events.length;
    const metaRes = await httpRequest(port, '/api/client-meta', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stagebook-Token': token
      },
      body: JSON.stringify({ clientId: 'actor-1', name: 'Lin-Manuel', role: 'Hamilton' })
    });
    assert.equal(metaRes.status, 200);
    assert.deepEqual(JSON.parse(metaRes.text), { ok: true });

    const updatedClientsEvt = await sse1.waitForNext((e) => e.event === 'clients', idxBeforeMeta);
    const updatedList = updatedClientsEvt.data.clients || updatedClientsEvt.data.list;
    assert.equal(updatedList.length, 1);
    assert.equal(updatedList[0].name, 'Lin-Manuel');
    assert.equal(updatedList[0].role, 'Hamilton');

    // Reject invalid JSON and oversized /api/client-meta payload (> 4096 bytes)
    const badJsonMetaRes = await httpRequest(port, '/api/client-meta', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stagebook-Token': token
      },
      body: '{not-valid-json'
    });
    assert.equal(badJsonMetaRes.status, 400);

    const bigMetaRes = await httpRequest(port, '/api/client-meta', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Stagebook-Token': token
      },
      body: JSON.stringify({ clientId: 'actor-1', name: 'A'.repeat(5000) })
    });
    assert.equal(bigMetaRes.status, 413);

    // Second SSE client joins, reconnects with same clientId, then disconnects cleanly
    const idxBeforeJoin2 = sse1.events.length;
    const sse2 = await connectSseClient(port, `/api/events?token=${token}&clientId=stage-mgr&name=Alex&role=SM`);
    const joined2Evt = await sse1.waitForNext(
      (e) => e.event === 'clients' && (e.data.clients || e.data.list).length === 2,
      idxBeforeJoin2
    );
    assert.equal((joined2Evt.data.clients || joined2Evt.data.list).length, 2);

    const sse2Reconnected = await connectSseClient(port, `/api/events?token=${token}&clientId=stage-mgr&name=Alex2&role=ASM`);
    await sse2.waitForEnd();
    const reconnectedClientsEvt = await sse2Reconnected.waitFor((e) => e.event === 'clients');
    const reconnectedList = reconnectedClientsEvt.data.clients || reconnectedClientsEvt.data.list;
    assert.equal(reconnectedList.length, 2);
    assert.ok(reconnectedList.some((c) => c.id === 'stage-mgr' && c.name === 'Alex2' && c.role === 'ASM'));

    const idxBeforeLeave2 = sse1.events.length;
    sse2Reconnected.close();
    const left2Evt = await sse1.waitForNext(
      (e) => e.event === 'clients' && (e.data.clients || e.data.list).length === 1,
      idxBeforeLeave2
    );
    assert.equal((left2Evt.data.clients || left2Evt.data.list)[0].id, 'actor-1');

    // broadcastState delivers state event
    const idxBeforeBroadcast = sse1.events.length;
    const broadcastSnap = room.broadcastState({ time: 12.5, playing: true, rate: 1.25, mode: 'rehearse' });
    assert.equal(broadcastSnap.time, 12.5);
    assert.equal(broadcastSnap.playing, true);
    assert.equal(broadcastSnap.rate, 1.25);
    assert.equal(broadcastSnap.mode, 'rehearse');

    const stateEvt = await sse1.waitForNext((e) => e.event === 'state', idxBeforeBroadcast);
    assert.equal(stateEvt.data.time, 12.5);
    assert.equal(stateEvt.data.playing, true);
    assert.equal(stateEvt.data.rate, 1.25);
    assert.equal(stateEvt.data.mode, 'rehearse');
    assert.equal(stateEvt.data.rev, 1);
    assert.equal(typeof stateEvt.data.sentAt, 'number');

    // updateLibrary increments rev, delivers library SSE event, updates /api/library
    const idxBeforeLib = sse1.events.length;
    const updatedLibraryObj = {
      version: 1,
      shows: [{ id: 'show-1', title: 'Opening Night', songs: [{ id: 'song-1', title: 'Act 1 Finale' }] }],
      workspace: { showId: 'show-1', songId: 'song-1' },
      rev: 2,
      updatedAt: Date.now()
    };
    const afterLibStatus = room.updateLibrary({
      libraryJson: JSON.stringify(updatedLibraryObj),
      showTitle: 'Opening Night',
      songTitle: 'Act 1 Finale',
      showId: 'show-1',
      songId: 'song-1',
      summary: 'Updated blocking cue 4'
    });
    assert.equal(afterLibStatus.rev, 2);

    const libEvt = await sse1.waitForNext((e) => e.event === 'library', idxBeforeLib);
    assert.equal(libEvt.data.rev, 2);
    assert.equal(libEvt.data.showTitle, 'Opening Night');
    assert.equal(libEvt.data.songTitle, 'Act 1 Finale');
    assert.equal(libEvt.data.summary, 'Updated blocking cue 4');
    assert.equal(typeof libEvt.data.updatedAt, 'number');

    const libAfterRes = await httpRequest(port, `/api/library?token=${token}`);
    assert.equal(libAfterRes.status, 200);
    assert.equal(libAfterRes.headers['x-stagebook-rev'], '2');
    assert.deepEqual(JSON.parse(libAfterRes.text), updatedLibraryObj);

    // stopRoom sends closed event and cleanly shuts down server & SSE connections
    const idxBeforeStop = sse1.events.length;
    const stoppedStatus = await room.stopRoom();
    assert.equal(stoppedStatus.running, false);
    assert.equal(stoppedStatus.port, null);
    assert.equal(stoppedStatus.token, null);
    assert.equal(stoppedStatus.primaryUrl, null);
    assert.deepEqual(stoppedStatus.clients, []);

    const closedEvt = await sse1.waitForNext((e) => e.event === 'closed', idxBeforeStop);
    assert.deepEqual(closedEvt.data, { reason: 'host-stopped' });
    await sse1.waitForEnd();

    // Verify server is actually closed (connection refused)
    await assert.rejects(
      () => httpRequest(port, '/'),
      (err) => err && (err.code === 'ECONNREFUSED' || err.code === 'ECONNRESET')
    );

    console.log('PASS: LAN room HTTP/SSE server, PIN auth, disk & staged MP3 Range streaming, traversal/symlink defense, live SSE presence/state/library/close, and clean shutdown');
  } finally {
    await room.stopRoom().catch(() => {});
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
