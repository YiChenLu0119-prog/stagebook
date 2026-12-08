'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const { createDesktopFSService } = require('../desktop/electron/fs-service.cjs');
const C = require('../src/core.js');
const demo = JSON.parse(fs.readFileSync(path.join(root, 'demo.json'), 'utf8'));

// Minimal in-memory IndexedDB + OPFS mock for testing Browser Storage v2 & v1->v2 migration
function createMockBrowserEnv() {
  const databases = new Map();
  const opfsFiles = new Map();
  const opfsWriteLog = [];
  const idbReadLog = [];
  const idbPutLog = [];

  function wrapReq(executor) {
    const req = { result: undefined, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    queueMicrotask(() => {
      try {
        executor(req);
      } catch (err) {
        req.error = err;
        req.onerror?.({ target: req });
      }
    });
    return req;
  }

  function makeDBHandle(dbRec) {
    return {
      objectStoreNames: { contains: name => dbRec.stores.has(name) },
      createObjectStore: name => {
        if (!dbRec.stores.has(name)) dbRec.stores.set(name, new Map());
        return {};
      },
      close() {},
      transaction(names) {
        const list = Array.isArray(names) ? names : [names];
        const tx = {
          oncomplete: null,
          onerror: null,
          error: null,
          objectStore(name) {
            if (!list.includes(name) || !dbRec.stores.has(name)) {
              throw new Error('Unknown object store: ' + name);
            }
            const map = dbRec.stores.get(name);
            return {
              get(key) {
                idbReadLog.push(`${dbRec.name}:${name}:${String(key)}`);
                return wrapReq(r => {
                  r.result = map.has(key) ? map.get(key) : undefined;
                  r.onsuccess?.({ target: r });
                });
              },
              put(val, key) {
                idbPutLog.push(`${dbRec.name}:${name}:${String(key)}`);
                map.set(key, val);
                return wrapReq(r => { r.result = key; r.onsuccess?.({ target: r }); });
              },
              delete(key) {
                map.delete(key);
                return wrapReq(r => { r.onsuccess?.({ target: r }); });
              },
              clear() {
                map.clear();
                return wrapReq(r => { r.onsuccess?.({ target: r }); });
              },
              getAllKeys() {
                return wrapReq(r => { r.result = [...map.keys()]; r.onsuccess?.({ target: r }); });
              },
              openCursor() {
                const entries = [...map.entries()];
                let idx = 0;
                const req = { result: null, error: null, onsuccess: null, onerror: null };
                const step = () => {
                  queueMicrotask(() => {
                    if (idx < entries.length) {
                      const [key, value] = entries[idx++];
                      req.result = { key, value, continue: step };
                    } else {
                      req.result = null;
                    }
                    req.onsuccess?.({ target: req });
                  });
                };
                step();
                return req;
              }
            };
          }
        };
        queueMicrotask(() => {
          setTimeout(() => tx.oncomplete?.(), 0);
        });
        return tx;
      }
    };
  }

  const indexedDB = {
    open(name) {
      return wrapReq(req => {
        let rec = databases.get(name);
        const fresh = !rec;
        if (fresh) {
          rec = { name, stores: new Map() };
          databases.set(name, rec);
        }
        const handle = makeDBHandle(rec);
        req.result = handle;
        if (fresh && req.onupgradeneeded) req.onupgradeneeded({ target: req });
        req.onsuccess?.({ target: req });
      });
    }
  };

  function makeOPFSFileHandle(name) {
    return {
      async getFile() {
        const b = opfsFiles.get(name);
        if (!b) throw Object.assign(new Error('Not found'), { name: 'NotFoundError' });
        return b;
      },
      async createWritable() {
        let written = null;
        return {
          async write(data) {
            written = data instanceof Blob ? data : new Blob([data]);
          },
          async close() {
            opfsWriteLog.push(name);
            opfsFiles.set(name, written || new Blob([]));
          },
          async abort() {}
        };
      }
    };
  }

  const opfsVault = {
    async getFileHandle(name, opts = {}) {
      if (!opts.create && !opfsFiles.has(name)) {
        throw Object.assign(new Error('Not found'), { name: 'NotFoundError' });
      }
      if (opts.create && !opfsFiles.has(name)) opfsFiles.set(name, new Blob([]));
      return makeOPFSFileHandle(name);
    },
    async removeEntry(name) {
      opfsFiles.delete(name);
    },
    async *keys() {
      for (const k of opfsFiles.keys()) yield k;
    }
  };

  let persisted = false;
  const navigator = {
    storage: {
      async getDirectory() {
        return {
          async getDirectoryHandle(name, opts = {}) {
            if (name === 'stagebook-vault' && opts.create) return opfsVault;
            throw new Error('Unknown OPFS dir: ' + name);
          }
        };
      },
      async persist() { persisted = true; return true; },
      async persisted() { return persisted; },
      async estimate() { return { usage: 1024 * 1024, quota: 10 * 1024 * 1024 * 1024 }; }
    }
  };

  return { databases, opfsFiles, opfsWriteLog, idbReadLog, idbPutLog, indexedDB, navigator };
}

function buildMultiSongShow(id, title, songCount) {
  const base = C.clone(demo.shows[0]);
  base.id = id;
  base.title = title;
  const tpl = C.clone(base.songs[0]);
  base.songs = [];
  for (let i = 1; i <= songCount; i++) {
    const q = C.clone(tpl);
    q.id = `song-${String(i).padStart(2, '0')}`;
    q.title = `Number ${String(i).padStart(2, '0')}`;
    q.audio = { file: `assets/track-${String(i).padStart(2, '0')}.mp3`, originalName: `track-${i}.mp3` };
    base.songs.push(q);
  }
  return base;
}

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stagebook-storage-v2-'));
  try {
    // =========================================================================
    // PART 1: Desktop Native Storage Engine v2 (50-song show, incremental save,
    //         chunked writes, CAS hardlink dedup, zero-RAM native ZIP export/import)
    // =========================================================================
    const stateDir = path.join(tmpRoot, 'state');
    const svc = createDesktopFSService({ stateDir });
    const mp3Bytes = fs.readFileSync(path.join(root, 'tests/fixtures/silence.mp3'));
    // Create a 3.2 MB synthetic media buffer (> 2 MB streaming chunk boundary!)
    const bigMediaBuf = Buffer.alloc(3.2 * 1024 * 1024);
    for (let i = 0; i < bigMediaBuf.length; i += 4096) bigMediaBuf[i] = (i >>> 12) & 0xff;

    let readFileCalls = 0;
    let writeFileCalls = 0;
    let readTextBatchCalls = 0;
    let writeTextBatchCalls = 0;
    let writtenBatchRelPaths = [];
    let chunkedWriteCount = 0;
    let copyAssetCalls = 0;
    const exportedNativeZips = [];

    const host = {
      platform: 'electron',
      version: '10.1.2',
      assetUrlBase: 'stagebook://app/__stagebook_asset__/',
      pickDirectory: async () => null,
      openDirectoryByPath: async p => svc.openDirectoryByPath(p),
      openZipAsDirectory: async () => null,
      extractZipByPath: async p => svc.extractZipFileToTempDir(p),
      releaseTempDirectory: async id => svc.releaseTempDirectory(id),
      listDirectory: async (id, rel) => svc.listDirectory(id, rel),
      statPath: async (id, rel) => svc.statPath(id, rel),
      statFileSize: async (id, rel) => {
        const full = svc.resolveSafePath(id, rel);
        return fs.existsSync(full) ? fs.statSync(full).size : null;
      },
      readFile: async (id, rel) => { readFileCalls++; return svc.readFile(id, rel); },
      writeFile: async (id, rel, b64) => { writeFileCalls++; return svc.writeFile(id, rel, b64); },
      readTextBatch: async (id, rels) => { readTextBatchCalls++; return svc.readTextBatch(id, rels); },
      writeTextBatch: async (id, entries) => {
        writeTextBatchCalls++;
        writtenBatchRelPaths.push(...entries.map(e => e.relPath));
        return svc.writeTextBatch(id, entries);
      },
      beginFileWrite: async (id, rel, opts) => { chunkedWriteCount++; return svc.beginFileWrite(id, rel, opts); },
      appendFileChunk: async (uid, chunk) => svc.appendFileChunk(uid, chunk),
      commitFileWrite: async uid => svc.commitFileWrite(uid),
      abortFileWrite: async uid => svc.abortFileWrite(uid),
      copyAssetBetweenDirs: async (sId, sRel, dId, dRel, opts) => {
        copyAssetCalls++;
        return svc.copyAssetBetweenDirs(sId, sRel, dId, dRel, opts);
      },
      exportNativeZip: async spec => {
        const outZip = path.join(tmpRoot, spec.suggestedName || 'native-out.zip');
        const res = svc.writeNativeZipToPath(outZip, spec);
        exportedNativeZips.push({ path: outZip, spec, res });
        return res;
      },
      mkdir: async (id, rel) => svc.mkdir(id, rel),
      deletePath: async (id, rel) => svc.deletePath(id, rel),
      getStorageInfo: async () => svc.getStorageInfo(),
      getStorageStats: async () => svc.getStorageStats(),
      deduplicateStorage: async () => svc.deduplicateStorage(),
      pruneBackups: async keep => svc.pruneBackups(keep),
      changeStorageLocation: async () => ({ cancelled: true }),
      resetStorageLocation: async () => svc.resetStorageLocation(),
      revealStorage: async () => true,
      revealDirectory: async () => true,
      recordRecent: async (id, label) => svc.recordRecent(id, label),
      setDirtyState: () => {},
      onCommand: () => {}
    };

    const nodes = new Map();
    const $ = id => {
      if (!nodes.has(id)) nodes.set(id, { id, innerHTML: '', textContent: '', value: '', title: '', disabled: false, querySelector: () => null, classList: { toggle() {}, add() {}, remove() {} } });
      return nodes.get(id);
    };
    const windowObj = { addEventListener() {}, removeEventListener() {} };

    const show50 = buildMultiSongShow('show-epic-50', 'Epic 50-Song Musical', 50);
    const ctx = vm.createContext({
      console, TextEncoder, TextDecoder, Blob, File, URL, Response, DecompressionStream, crypto: globalThis.crypto,
      Uint8Array, Uint32Array, DataView, ArrayBuffer, Map, Set, JSON, Error, Date, Promise,
      atob, btoa, setTimeout, clearTimeout,
      tr: s => s,
      ui: (parts, ...values) => parts.reduce((s, p, i) => s + p + (i < values.length ? values[i] : ''), ''),
      C,
      lib: { version: 1, shows: [show50] },
      showId: show50.id,
      songId: show50.songs[0].id,
      dirty: true,
      restoring: false,
      editVersion: 1,
      rootDir: null,
      diskSnapshots: new Map(),
      resources: new Map(),
      pendingAssets: new Map(),
      appHTML: '<!doctype html><html><head><title>Stagebook</title></head><body>app</body></html>',
      PAYLOAD: { guide: 'AI guide', entry: 'Entry', schema: { type: 'object' }, validator: '# validator', readme: 'readme' },
      $, $$: () => [], window: windowObj,
      selected: [],
      mutate: fn => { fn(); ctx.editVersion++; ctx.dirty = true; },
      saveDraft: () => {},
      esc: s => String(s),
      document: { documentElement: { setAttribute() {} }, createElement: () => ({ click() {}, remove() {} }), body: { append() {}, classList: { toggle() {} } } },
      StagebookDesktop: host,
      toast: () => {},
      modal: () => {},
      closeModal: () => {},
      confirmAction: async () => true,
      pause: () => {},
      snapshot: () => {},
      repairSelection: () => {},
      prepareHumanScene: () => {},
      beginSongVisit: () => {},
      saveSongVisit: () => {},
      resetTransportLoop: () => {},
      loadAudio: async () => {},
      renderAll: () => {},
      action: async () => {},
      clean: () => { ctx.dirty = false; },
      changed: () => { ctx.dirty = true; },
      resourceFile: async k => ctx.pendingAssets.get(k) || (ctx.resources.get(k)?.getFile ? await ctx.resources.get(k).getFile() : ctx.resources.get(k)),
      show: () => ctx.lib.shows.find(s => s.id === ctx.showId),
      song: () => ctx.show()?.songs.find(q => q.id === ctx.songId)
    });
    ctx.window = windowObj;
    ctx.globalThis = ctx;
    const ioSrc = fs.readFileSync(path.join(root, 'src/io.js'), 'utf8').replace(/boot\(\)\.catch[\s\S]*$/, '');
    vm.runInContext(ioSrc, ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/desktop-bridge.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/storage-manager.js'), 'utf8'), ctx);
    ctx.showDirectoryPicker = windowObj.showDirectoryPicker;

    // Seed 50 MP3s: songs 1-5 share identical 3.2 MB bigMediaBuf (testing chunked streaming + CAS dedup!),
    // songs 6-50 share mp3Bytes (testing massive dedup across a 50-song musical!)
    const bigFile = new File([bigMediaBuf], 'big.mp3', { type: 'audio/mpeg' });
    const smallFile = new File([mp3Bytes], 'small.mp3', { type: 'audio/mpeg' });
    for (let i = 0; i < 50; i++) {
      const q = show50.songs[i];
      const key = `shows/${show50.id}/songs/${q.id}/${q.audio.file}`;
      ctx.pendingAssets.set(key, i < 5 ? bigFile : smallFile);
    }

    // 1a. Initialize Managed Storage & save 50-song show
    await ctx.StagebookStorage.initManagedStorageOnBoot();
    const managedInfo = svc.getStorageInfo();
    assert.equal(managedInfo.hasManifest, true);
    assert(chunkedWriteCount >= 50, 'All 50 media files wrote via streaming chunked CAS API');
    assert.equal(writeFileCalls, 0, 'Zero monolithic base64 writeFile calls during managed save');
    // Verify NO .stagebook.js sidecars or duplicate HTML bloat inside Managed App Storage!
    assert.equal(fs.existsSync(path.join(managedInfo.path, 'index.html')), false, 'Managed App Storage avoids duplicate index.html bloat');
    assert.equal(fs.existsSync(path.join(managedInfo.path, '走台本.html')), false, 'Managed App Storage avoids duplicate 走台本.html bloat');

    // Verify validate.py passes on lean Managed App Storage!
    const valOut = execFileSync('python3', [path.join(root, 'validate.py'), managedInfo.path], { encoding: 'utf8' });
    assert.match(valOut, /1 shows \/ 50 songs — PASS/);

    // Verify CAS hardlink deduplication: 5 x 3.2MB + 45 x small -> 1 physical copy of each!
    const stats1 = svc.getStorageStats();
    assert.equal(stats1.engine, 'native-cas-streaming');
    assert.equal(stats1.audioCount, 50);
    assert.equal(stats1.sidecarCount, 0);
    const expectedSaved = 4 * bigMediaBuf.length + 44 * mp3Bytes.length;
    assert.equal(stats1.savedByDedupBytes, expectedSaved, 'CAS hardlink deduplication saves 4x big + 44x small');
    assert(stats1.totalBytes < bigMediaBuf.length * 2, 'Physical disk footprint stays under 2x single file despite 50 tracks');

    // Verify direct zero-copy streaming asset URL!
    const song1Key = `shows/${show50.id}/songs/song-01/assets/track-01.mp3`;
    const directUrl = ctx.StagebookDesktopBridge.directAssetURL(song1Key);
    assert(directUrl && directUrl.startsWith('stagebook://app/__stagebook_asset__/'), 'Saved asset exposes same-origin streaming URL');
    // Unsaved override suppresses directAssetURL so playback uses pending blob
    ctx.pendingAssets.set(song1Key, smallFile);
    assert.equal(ctx.StagebookDesktopBridge.directAssetURL(song1Key), null, 'Unsaved pending asset bypasses stale directAssetURL');
    ctx.pendingAssets.delete(song1Key);

    // 1b. Incremental Dirty-Only Save Test: edit ONLY Song #25!
    readFileCalls = 0;
    writeFileCalls = 0;
    readTextBatchCalls = 0;
    writeTextBatchCalls = 0;
    writtenBatchRelPaths = [];
    chunkedWriteCount = 0;

    ctx.lib.shows[0].songs[24].notes = 'Updated Song 25 blocking note';
    ctx.editVersion++;
    ctx.dirty = true;
    await ctx.saveFolder({ skipBackup: true });

    assert.equal(readFileCalls, 0, 'Incremental save NEVER re-reads any of the 50 MP3s!');
    assert.equal(chunkedWriteCount, 0, 'Incremental save writes 0 unchanged media files!');
    assert.equal(readTextBatchCalls, 1, 'External-change check runs in 1 single batch read IPC');
    assert.deepEqual(writtenBatchRelPaths, ['shows/show-epic-50/songs/song-25/song.json'], 'Incremental save writes ONLY the 1 modified song.json!');

    // 1c. Fast Batch Boot Test: re-open 50-song show via readTextBatch!
    readFileCalls = 0;
    readTextBatchCalls = 0;
    await ctx.StagebookStorage.openManagedDesktopStorage({ silent: true });
    assert.equal(readFileCalls, 0, 'Re-opening 50-song show uses 0 individual base64 readFile calls');
    assert(readTextBatchCalls <= 4, `Batch boot read all 50 songs in <=4 IPC calls (got ${readTextBatchCalls})`);
    assert.equal(ctx.lib.shows[0].songs[24].notes, 'Updated Song 25 blocking note');

    // 1d. Legacy .stagebook.js cleanup + duplicate file dedup via deduplicateStorage()
    const legacySidecar = path.join(managedInfo.path, 'shows/show-epic-50/songs/song-01/assets/track-01.mp3.stagebook.js');
    fs.writeFileSync(legacySidecar, 'legacy-sidecar-bloat');
    const dupFile = path.join(managedInfo.path, 'shows/show-epic-50/songs/song-02/assets/track-02.mp3');
    fs.unlinkSync(dupFile);
    fs.writeFileSync(dupFile, bigMediaBuf); // break hardlink into a physical duplicate
    const optRes = await ctx.StagebookStorage.optimizeStorage();
    assert.equal(optRes.removedSidecars, 1, 'Optimizer removes legacy .stagebook.js cache bloat');
    assert.equal(optRes.deduplicatedFiles, 1, 'Optimizer re-links physical duplicate back to CAS vault');
    assert(optRes.freedBytes >= bigMediaBuf.length, 'Optimizer reports freed disk bytes');
    assert.equal(fs.existsSync(legacySidecar), false);

    // 1e. Native Streaming ZIP Export (both Lean Archive & Portable Cast) + Zero-RAM Disk-to-Disk Import!
    readFileCalls = 0;
    await ctx.exportPackage([ctx.lib.shows[0]], { archiveMode: 'archive' });
    assert.equal(exportedNativeZips.length, 1);
    assert.equal(readFileCalls, 0, 'Native streaming archive export reads 0 media bytes into JS!');
    const archiveZipPath = exportedNativeZips[0].path;
    const archiveZipSize = fs.statSync(archiveZipPath).size;
    assert(archiveZipSize > bigMediaBuf.length * 5, 'Archive ZIP holds all 50 MP3s');

    // Import that archive ZIP back via native disk extraction + disk-to-disk CAS copy!
    readFileCalls = 0;
    copyAssetCalls = 0;
    const extracted = await host.extractZipByPath(archiveZipPath);
    const extractedPath = extracted.path;
    assert(fs.existsSync(extractedPath));
    const addedShows = await ctx.StagebookStorage.mergeExtractedDesktopZip(extracted);
    assert.equal(addedShows.length, 1, 'Native disk ZIP merge added colliding show under new ID');
    assert.equal(ctx.lib.shows.length, 2);
    assert.equal(copyAssetCalls, 50, 'All 50 MP3s merged via disk-to-disk copyAssetBetweenDirs (0 IPC media bytes)');
    assert.equal(readFileCalls, 0, 'Zero base64 readFile IPC calls during full 50-song ZIP merge!');
    assert.equal(fs.existsSync(extractedPath), false, 'Temp extraction directory cleaned up automatically');
    const statsAfterMerge = svc.getStorageStats();
    assert.equal(statsAfterMerge.audioCount, 100, '100 logical audio tracks across 2 x 50-song shows');
    assert(statsAfterMerge.totalBytes < bigMediaBuf.length * 2, 'Physical disk usage STILL < 2x single file after merging 2nd 50-song show!');

    // Also test Portable Cast native streaming export (verifying streamed sidecar generation!)
    await ctx.exportPackage([ctx.lib.shows[0]], { archiveMode: 'portable', includeVersions: false });
    assert.equal(exportedNativeZips.length, 2);
    const portableExtracted = svc.extractZipFileToTempDir(exportedNativeZips[1].path);
    const portableHtml = fs.readFileSync(path.join(portableExtracted.path, '走台本.html'), 'utf8');
    assert(portableHtml.includes('id="embedded-asset-index"'), 'Portable native ZIP embeds linked asset index');
    const firstSidecar = path.join(portableExtracted.path, '演出资料', song1Key + '.stagebook.js');
    assert(fs.existsSync(firstSidecar), 'Native ZIP writer streamed .stagebook.js sidecar directly from disk');
    svc.releaseTempDirectory(portableExtracted.dirId);

    // =========================================================================
    // PART 2: Browser Storage v2 (Split IndexedDB + OPFS Vault + CAS Dedup +
    //         Dirty-Only Song Saves + Zero-Blob-Read Boot + Legacy v1->v2 Migration)
    // =========================================================================
    const bEnv = createMockBrowserEnv();
    const bShow = buildMultiSongShow('show-browser-12', 'Browser 12-Song Musical', 12);
    const bCtx = vm.createContext({
      console, TextEncoder, TextDecoder, Blob, File, URL, Response, DecompressionStream, crypto: globalThis.crypto,
      Uint8Array, Uint32Array, DataView, ArrayBuffer, Map, Set, JSON, Error, Date, Promise,
      atob, btoa, setTimeout, clearTimeout,
      indexedDB: bEnv.indexedDB,
      navigator: bEnv.navigator,
      tr: s => s,
      ui: (parts, ...values) => parts.reduce((s, p, i) => s + p + (i < values.length ? values[i] : ''), ''),
      C,
      lib: { version: 1, shows: [bShow] },
      showId: bShow.id,
      songId: bShow.songs[0].id,
      dirty: true,
      restoring: false,
      editVersion: 1,
      rootDir: null,
      appRootDir: null,
      diskSnapshots: new Map(),
      resources: new Map(),
      pendingAssets: new Map(),
      appHTML: '<!doctype html><html><head></head><body>app</body></html>',
      PAYLOAD: { guide: '', entry: '', schema: {}, validator: '', readme: '' },
      $, $$: () => [], window: { addEventListener() {}, removeEventListener() {} },
      selected: [],
      mutate: fn => { fn(); bCtx.editVersion++; bCtx.dirty = true; },
      saveDraft: () => {},
      esc: s => String(s),
      document: { documentElement: { setAttribute() {} }, createElement: () => ({ click() {}, remove() {} }), body: { append() {}, classList: { toggle() {} } } },
      toast: () => {},
      modal: () => {},
      closeModal: () => {},
      confirmAction: async () => true,
      pause: () => {},
      snapshot: () => {},
      repairSelection: () => {},
      prepareHumanScene: () => {},
      beginSongVisit: () => {},
      saveSongVisit: () => {},
      resetTransportLoop: () => {},
      loadAudio: async () => {},
      renderAll: () => {},
      clean: () => { bCtx.dirty = false; },
      changed: () => { bCtx.dirty = true; },
      resourceFile: async k => bCtx.pendingAssets.get(k) || (bCtx.resources.get(k)?.getFile ? await bCtx.resources.get(k).getFile() : bCtx.resources.get(k)),
      show: () => bCtx.lib.shows[0],
      song: () => bCtx.lib.shows[0].songs[0]
    });
    bCtx.globalThis = bCtx;
    vm.runInContext(ioSrc, bCtx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/storage-manager.js'), 'utf8'), bCtx);

    // 2a. Seed legacy stagebook-managed-v1 database & verify automatic migration on boot!
    const legacyShow = buildMultiSongShow('show-legacy', 'Legacy V1 Show', 3);
    const legacyKey = `shows/show-legacy/songs/song-01/assets/track-01.mp3`;
    const legacyRec = {
      name: 'stagebook-managed-v1',
      stores: new Map([
        ['meta', new Map([['library', { library: { version: 1, shows: [legacyShow] }, updatedAt: 1000 }], ['backups', []]])],
        ['assets', new Map([[legacyKey, new Blob([mp3Bytes], { type: 'audio/mpeg' })]])]
      ])
    };
    bEnv.databases.set('stagebook-managed-v1', legacyRec);

    const migratedOk = await bCtx.StagebookStorage.loadBrowserStorage();
    assert.equal(migratedOk, true, 'Legacy stagebook-managed-v1 auto-migrates to v2 seamlessly');
    assert.equal(bCtx.lib.shows[0].id, 'show-legacy');
    assert.equal(bEnv.opfsFiles.size, 1, 'Migrated MP3 stored in OPFS CAS vault');
    const migratedBlob = await bCtx.resourceFile(legacyKey);
    assert(Buffer.from(await migratedBlob.arrayBuffer()).equals(mp3Bytes), 'Migrated MP3 bytes match verbatim');

    // 2b. Save a 12-song show with 12 identical MP3s -> OPFS dedups to 1 physical file!
    bCtx.lib = { version: 1, shows: [bShow] };
    bCtx.showId = bShow.id;
    bCtx.songId = bShow.songs[0].id;
    bCtx.pendingAssets = new Map();
    for (const q of bShow.songs) {
      bCtx.pendingAssets.set(`shows/${bShow.id}/songs/${q.id}/${q.audio.file}`, new File([mp3Bytes], 'dup.mp3', { type: 'audio/mpeg' }));
    }
    bEnv.opfsWriteLog.length = 0;
    await bCtx.StagebookStorage.saveToBrowserStorage({ silent: true });
    assert.equal(bEnv.opfsFiles.size, 1, 'All 12 identical MP3s deduplicated to 1 OPFS vault blob');

    // 2c. Edit ONLY Song #7 -> saveToBrowserStorage writes ONLY Song #7!
    bEnv.idbPutLog.length = 0;
    bEnv.opfsWriteLog.length = 0;
    bCtx.lib.shows[0].songs[6].notes = 'Song 7 incremental browser edit';
    bCtx.editVersion++;
    bCtx.dirty = true;
    await bCtx.StagebookStorage.saveToBrowserStorage({ silent: true, skipBackup: true });
    const songPuts = bEnv.idbPutLog.filter(x => x.startsWith('stagebook-managed-v2:songs:'));
    assert.deepEqual(songPuts, [`stagebook-managed-v2:songs:${bShow.id}/song-07`], 'Browser v2 save writes ONLY the 1 modified song!');
    assert.equal(bEnv.opfsWriteLog.length, 0, 'Browser v2 save writes 0 unchanged blobs');

    // 2d. Stats & Boot perform ZERO blob reads!
    bEnv.idbReadLog.length = 0;
    const bStats = await bCtx.StagebookStorage.getBrowserStorageStats();
    assert.equal(bStats.engine, 'browser-opfs-cas');
    assert.equal(bStats.persisted, true, 'Browser storage requested navigator.storage.persist()');
    // 12 active tracks + 1 orphan from replaced legacy show = 13 indexed refs sharing 1 OPFS blob!
    assert.equal(bStats.audioCount, 13);
    assert.equal(bStats.savedByDedupBytes, 12 * mp3Bytes.length, 'Browser v2 reports exact CAS dedup savings');
    assert.equal(bEnv.idbReadLog.some(x => x.includes(':blobs:')), false, 'Stats never reads blob payloads');

    // 2e. Orphan cleanup + OPFS GC via optimizeStorage()
    bCtx.lib.shows[0].songs[0].audio = null;
    await bCtx.StagebookStorage.saveToBrowserStorage({ silent: true, skipBackup: true });
    const optBrowser = await bCtx.StagebookStorage.optimizeStorage();
    assert.equal(optBrowser.deduplicatedFiles, 2, 'Browser optimizer removes both legacy orphan and newly unreferenced track');
    // Still referenced by songs 2..12 -> OPFS vault file kept!
    assert.equal(bEnv.opfsFiles.size, 1, 'Shared CAS blob stays intact while still referenced');
    // Remove all remaining audio references -> OPFS vault blob reclaimed!
    for (const q of bCtx.lib.shows[0].songs) q.audio = null;
    await bCtx.StagebookStorage.saveToBrowserStorage({ silent: true, skipBackup: true });
    const optBrowser2 = await bCtx.StagebookStorage.optimizeStorage();
    assert.equal(optBrowser2.prunedVaultFiles, 1, 'Unreferenced OPFS vault blob reclaimed cleanly');
    assert.equal(bEnv.opfsFiles.size, 0);

    console.log('PASS: Storage Architecture v2 (50-song incremental saves, 1-call batch boot, chunked streaming writes, CAS hardlink dedup, zero-RAM native ZIP export/import, Browser IDB v2 + OPFS + v1->v2 migration)');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
