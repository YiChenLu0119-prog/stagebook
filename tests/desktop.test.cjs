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

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stagebook-desktop-test-'));
  try {
    // 1. Unit test Electron FS service security, atomic writes, and recent projects
    const stateDir = path.join(tmpRoot, 'state');
    const workDir = path.join(tmpRoot, 'production-a');
    const outsideFile = path.join(tmpRoot, 'secret.txt');
    fs.mkdirSync(workDir, { recursive: true });
    fs.writeFileSync(outsideFile, 'outside-secret');

    const svc = createDesktopFSService({ stateDir });
    const reg = svc.registerDirectory(workDir);
    assert.equal(reg.name, 'production-a');
    assert.equal(svc.registerDirectory(workDir).id, reg.id, 'Same directory reuses handle ID');

    svc.mkdir(reg.id, 'shows/s1');
    svc.writeFile(reg.id, 'shows/s1/note.txt', Buffer.from('Hello Stagebook').toString('base64'));
    const read = svc.readFile(reg.id, 'shows/s1/note.txt');
    assert.equal(Buffer.from(read.base64, 'base64').toString('utf8'), 'Hello Stagebook');
    assert.deepEqual(svc.statPath(reg.id, 'shows/s1/note.txt'), { exists: true, kind: 'file' });
    assert.deepEqual(svc.statPath(reg.id, 'shows/s1'), { exists: true, kind: 'directory' });
    assert.deepEqual(svc.statPath(reg.id, 'shows/missing.json'), { exists: false });

    // Path traversal & symlink escape defenses
    for (const bad of ['../secret.txt', '/etc/passwd', 'shows/../../secret.txt', 'a\\b', 'a/\0b', 'a//b']) {
      assert.throws(() => svc.resolveSafePath(reg.id, bad), `Must reject unsafe path: ${bad}`);
    }
    const symlinkPath = path.join(workDir, 'escape-link');
    fs.symlinkSync(outsideFile, symlinkPath);
    assert.equal(svc.listDirectory(reg.id, '').some(e => e.name === 'escape-link'), false, 'Symlinks are excluded from listings');
    assert.throws(() => svc.readFile(reg.id, 'escape-link'), /Symlink escapes authorized root/, 'Escaping symlink files throw immediately');
    const localLink = path.join(workDir, 'local-link');
    fs.symlinkSync(path.join(workDir, 'shows/s1/note.txt'), localLink);
    assert.equal(svc.readFile(reg.id, 'local-link'), null, 'Even in-root symlink files are not readable');
    const dirLink = path.join(workDir, 'outside-dir-link');
    fs.symlinkSync(tmpRoot, dirLink);
    assert.throws(() => svc.resolveSafePath(reg.id, 'outside-dir-link/secret.txt'), 'Symlink directory escape must throw');

    // Recent projects store
    svc.recordRecent(reg.id, 'Hamilton Rehearsal');
    assert.equal(svc.recentProjects().length, 1);
    assert.equal(svc.recentProjects()[0].label, 'Hamilton Rehearsal');
    svc.clearRecent();
    assert.equal(svc.recentProjects().length, 0);

    // Managed App Storage in fs-service.cjs
    const storageInfo0 = svc.getStorageInfo();
    assert.equal(storageInfo0.isDefault, true);
    assert.equal(storageInfo0.hasManifest, false);
    assert.throws(() => svc.deletePath(storageInfo0.dirId, ''), /Cannot delete root directory/);
    svc.writeFile(storageInfo0.dirId, 'manifest.json', Buffer.from('{"format":"stagebook-library","version":1,"shows":[]}').toString('base64'));
    svc.writeFile(storageInfo0.dirId, 'shows/demo/songs/s1/assets/track.mp3', Buffer.from('mp3-bytes').toString('base64'));
    svc.writeFile(storageInfo0.dirId, 'shows/demo/songs/s1/media/clip.webm', Buffer.from('webm-bytes').toString('base64'));
    for (let i = 1; i <= 5; i++) {
      svc.writeFile(storageInfo0.dirId, `backups/2026-01-0${i}T00-00-00Z/manifest.json`, Buffer.from(`{"b":${i}}`).toString('base64'));
    }
    const stStats = svc.getStorageStats();
    assert.equal(stStats.audioCount, 1);
    assert.equal(stStats.mediaCount, 1);
    assert.equal(stStats.backupCount, 5);
    assert(stStats.totalBytes > 0);
    assert(stStats.allPaths.includes('shows/demo/songs/s1/assets/track.mp3'));
    const pruneRes = svc.pruneBackups(3);
    assert.equal(pruneRes.removed, 2);
    assert.equal(svc.getStorageStats().backupCount, 3);
    assert.equal(svc.deletePath(storageInfo0.dirId, 'shows/demo/songs/s1/media/clip.webm'), true);
    assert.equal(svc.getStorageStats().mediaCount, 0);
    // Reject nested storage folder
    assert.throws(() => svc.setStorageLocation(path.join(storageInfo0.path, 'nested')), /nested storage folder/);
    // Migrate to custom folder and reset back
    const customStorageDir = path.join(tmpRoot, 'custom-icloud-library');
    const migrated = svc.setStorageLocation(customStorageDir, { migrate: true });
    assert.equal(migrated.isDefault, false);
    assert.equal(migrated.hasManifest, true, 'Migration copies existing manifest.json into custom location');
    assert(fs.existsSync(path.join(customStorageDir, 'shows/demo/songs/s1/assets/track.mp3')), 'Migration copies media assets');
    const resetInfo = svc.resetStorageLocation();
    assert.equal(resetInfo.isDefault, true);
    assert.equal(resetInfo.path, storageInfo0.path);
    // Clean default storage before integration tests
    fs.rmSync(storageInfo0.path, { recursive: true, force: true });

    // 2. End-to-end integration: src/io.js + src/desktop-bridge.js + fs-service.cjs
    const saveDir = path.join(tmpRoot, 'saved-production');
    fs.mkdirSync(saveDir, { recursive: true });
    const mp3Bytes = fs.readFileSync(path.join(root, 'tests/fixtures/silence.mp3'));
    const downloads = [];
    const dirtyUpdates = [];
    const revealed = [];
    let hostCommandCb = null;

    const host = {
      platform: 'electron',
      version: '10.1.2',
      pickDirectory: async () => svc.registerDirectory(saveDir),
      openDirectoryByPath: async (p) => svc.openDirectoryByPath(p),
      openZipFile: async () => null,
      listDirectory: async (id, rel) => svc.listDirectory(id, rel),
      statPath: async (id, rel) => svc.statPath(id, rel),
      readFile: async (id, rel) => svc.readFile(id, rel),
      writeFile: async (id, rel, b64) => svc.writeFile(id, rel, b64),
      mkdir: async (id, rel) => svc.mkdir(id, rel),
      deletePath: async (id, rel) => svc.deletePath(id, rel),
      getStorageInfo: async () => svc.getStorageInfo(),
      getStorageStats: async () => svc.getStorageStats(),
      pruneBackups: async (keep) => svc.pruneBackups(keep),
      changeStorageLocation: async () => ({ cancelled: true }),
      resetStorageLocation: async () => svc.resetStorageLocation(),
      revealStorage: async () => { revealed.push(svc.getStorageInfo().path); },
      saveDownload: async (filename, base64, mimeType) => {
        downloads.push({ filename, size: Buffer.from(base64, 'base64').byteLength, mimeType });
        return { saved: true, path: path.join(tmpRoot, filename) };
      },
      revealDirectory: async (id) => { revealed.push(svc.getDirectoryPath(id)); },
      recordRecent: async (id, label) => { svc.recordRecent(id, label); },
      setDirtyState: (state) => { dirtyUpdates.push(state); },
      onCommand: (cb) => { hostCommandCb = cb; }
    };

    const nodes = new Map();
    const $ = id => {
      if (!nodes.has(id)) nodes.set(id, { id, innerHTML: '', textContent: '', value: '', title: '', disabled: false, querySelector: () => null, classList: { toggle() {}, add() {}, remove() {} } });
      return nodes.get(id);
    };
    const $$ = () => [];
    const alerts = [];
    const windowObj = {
      addEventListener() {},
      removeEventListener() {}
    };
    const ctx = vm.createContext({
      console, TextEncoder, TextDecoder, Blob, File, URL, Response, DecompressionStream,
      Uint8Array, Uint32Array, DataView, ArrayBuffer, Map, Set, JSON, Error, Date, Promise,
      atob, btoa, setTimeout, clearTimeout,
      tr: s => s,
      ui: (parts, ...values) => parts.reduce((s, p, i) => s + p + (i < values.length ? values[i] : ''), ''),
      C,
      lib: C.clone(demo),
      showId: demo.shows[0].id,
      songId: demo.shows[0].songs[0].id,
      dirty: true,
      editVersion: 1,
      rootDir: null,
      diskSnapshots: new Map(),
      resources: new Map(),
      pendingAssets: new Map(),
      appHTML: '<!doctype html><html><head><title>Stagebook</title></head><body>app</body></html>',
      PAYLOAD: { guide: 'AI guide', entry: 'Entry', schema: { type: 'object' }, validator: '# validator', readme: 'readme' },
      $, $$, window: windowObj,
      selected: [],
      mutate: (fn) => { fn(); ctx.editVersion++; ctx.dirty = true; },
      saveDraft: () => {},
      esc: s => String(s),
      document: { documentElement: { setAttribute() {} }, createElement: () => ({ click() {}, remove() {} }), body: { append() {} } },
      StagebookDesktop: host,
      toast: s => alerts.push(s),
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
      clean: () => { ctx.dirty = false; ctx.StagebookDesktopBridge.syncDesktopState(); },
      changed: () => { ctx.dirty = true; ctx.StagebookDesktopBridge.syncDesktopState(); },
      resourceFile: async k => ctx.pendingAssets.get(k) || (ctx.resources.get(k)?.getFile ? await ctx.resources.get(k).getFile() : ctx.resources.get(k)),
      show: () => ctx.lib.shows[0],
      song: () => ctx.lib.shows[0].songs[0]
    });
    ctx.window = windowObj;
    ctx.globalThis = ctx;
    // Load io.js (without auto-running boot()) + desktop-bridge.js + storage-manager.js
    const ioSrc = fs.readFileSync(path.join(root, 'src/io.js'), 'utf8').replace(/boot\(\)\.catch[\s\S]*$/, '');
    vm.runInContext(ioSrc, ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/desktop-bridge.js'), 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(path.join(root, 'src/storage-manager.js'), 'utf8'), ctx);
    assert.equal(typeof windowObj.showDirectoryPicker, 'function', 'Desktop bridge installs window.showDirectoryPicker');
    ctx.showDirectoryPicker = windowObj.showDirectoryPicker;

    // Attach synthetic MP3 to first song and save to folder via native desktop bridge
    const firstShow = ctx.lib.shows[0], firstSong = firstShow.songs[0];
    firstSong.audio = { file: 'assets/opening.mp3', originalName: 'opening.mp3' };
    const mp3Key = `shows/${firstShow.id}/songs/${firstSong.id}/assets/opening.mp3`;
    ctx.pendingAssets.set(mp3Key, new File([mp3Bytes], 'opening.mp3', { type: 'audio/mpeg' }));

    await ctx.saveFolder();
    assert.equal(ctx.dirty, false, 'Saving folder clears dirty state');
    assert(fs.existsSync(path.join(saveDir, '演出资料', 'manifest.json')), 'Neat package manifest created on disk');
    assert(fs.existsSync(path.join(saveDir, '走台本.html')), 'Offline companion HTML created beside 演出资料');
    const savedMp3 = fs.readFileSync(path.join(saveDir, '演出资料', mp3Key));
    assert(savedMp3.equals(mp3Bytes), 'Saved MP3 bytes match original exactly');
    assert(dirtyUpdates.some(u => u.dirty === false && u.folderName === 'saved-production'), 'Host received clean state + folder info');
    assert.equal(svc.recentProjects().length, 1, 'Saved folder recorded in recent projects');

    // Run portable validate.py on the desktop-saved production folder
    const validationOut = execFileSync('python3', [path.join(root, 'validate.py'), path.join(saveDir, '演出资料')], { encoding: 'utf8' });
    assert.match(validationOut, /PASS/);

    // Re-save creates timestamped backup under backups/
    ctx.editVersion++;
    ctx.dirty = true;
    await ctx.saveFolder();
    const backupsDir = path.join(saveDir, '演出资料', 'backups');
    assert(fs.existsSync(backupsDir) && fs.readdirSync(backupsDir).length >= 1, 'Re-save creates timestamped backup');

    // Host command: reveal folder & open-recent
    await ctx.StagebookDesktopBridge.handleDesktopCommand({ type: 'reveal-folder' });
    assert.equal(revealed.length, 1);
    assert.equal(revealed[0], fs.realpathSync(saveDir));

    // Host command: exportPackage routes ZIP through saveDownload
    await ctx.exportPackage(ctx.lib.shows);
    assert.equal(downloads.length, 1);
    assert(downloads[0].filename.endsWith('.zip') && downloads[0].size > 1000, 'Exported ZIP delivered via native saveDownload');

    // Re-open via host open-recent command
    ctx.lib = C.clone(demo);
    ctx.dirty = false;
    await ctx.StagebookDesktopBridge.handleDesktopCommand({ type: 'open-recent', path: saveDir });
    assert.equal(ctx.lib.shows[0].songs[0].audio?.file, 'assets/opening.mp3', 'Re-opened production retains audio metadata');
    const reopenedAudio = await ctx.resourceFile(mp3Key);
    assert(Buffer.from(await reopenedAudio.arrayBuffer()).equals(mp3Bytes), 'Re-opened MP3 bytes match exactly');

    // 2b. Unified StagebookStorage (managed storage boot, orphan detection, ZIP merge import with ID collision)
    ctx.lib = C.clone(demo);
    ctx.rootDir = null;
    ctx.appRootDir = null;
    ctx.dirty = false;
    assert.equal(await ctx.StagebookStorage.initManagedStorageOnBoot(), true, 'Desktop managed storage initializes on boot');
    assert.equal(ctx.StagebookStorage.isConnectedToManagedStorage(), true);
    const managedInfo = svc.getStorageInfo();
    assert.equal(managedInfo.hasManifest, true, 'Managed storage wrote manifest.json');
    // Plant an orphan asset & verify computeOrphans flags only the orphan (not active media)
    svc.writeFile(managedInfo.dirId, 'shows/deleted-show/songs/s9/assets/ghost.mp3', Buffer.from('ghost').toString('base64'));
    const orphans = [...ctx.StagebookStorage.computeOrphans(svc.getStorageStats())];
    assert.deepEqual(orphans, ['shows/deleted-show/songs/s9/assets/ghost.mp3']);
    // Export a ZIP package of current show with MP3 and merge it back into managed storage (triggers show-ID collision remap)
    ctx.lib.shows[0].songs[0].audio = { file: 'assets/merged.mp3', originalName: 'merged.mp3' };
    const mergedKey = `shows/${ctx.lib.shows[0].id}/songs/${ctx.lib.shows[0].songs[0].id}/assets/merged.mp3`;
    ctx.pendingAssets.set(mergedKey, new File([mp3Bytes], 'merged.mp3', { type: 'audio/mpeg' }));
    await ctx.StagebookStorage.saveToManagedStorage();
    const exportedMap = ctx.neatPackageFiles(ctx.textFiles(ctx.lib.shows));
    exportedMap.set('演出资料/' + mergedKey, new File([mp3Bytes], 'merged.mp3', { type: 'audio/mpeg' }));
    const zipBlob = await ctx.makeZip(exportedMap);
    const beforeShowCount = ctx.lib.shows.length;
    await ctx.StagebookStorage.mergeZipIntoManagedStorage(zipBlob);
    assert.equal(ctx.lib.shows.length, beforeShowCount + 1, 'ZIP merge appends colliding show under a fresh ID');
    const mergedShow = ctx.lib.shows.at(-1);
    assert.notEqual(mergedShow.id, ctx.lib.shows[0].id);
    const remappedMp3Path = path.join(managedInfo.path, `shows/${mergedShow.id}/songs/${mergedShow.songs[0].id}/assets/merged.mp3`);
    assert(fs.existsSync(remappedMp3Path), 'Merged show MP3 was remapped and saved to managed storage');
    assert(fs.readFileSync(remappedMp3Path).equals(mp3Bytes));

    // 3. Verify Electron host syntax & security configuration
    for (const file of ['desktop/electron/fs-service.cjs', 'desktop/electron/preload.cjs', 'desktop/electron/main.cjs', 'desktop/electron/forge.config.cjs']) {
      execFileSync(process.execPath, ['--check', path.join(root, file)]);
    }
    const mainSrc = fs.readFileSync(path.join(root, 'desktop/electron/main.cjs'), 'utf8');
    assert.match(mainSrc, /contextIsolation:\s*true/);
    assert.match(mainSrc, /sandbox:\s*true/);
    assert.match(mainSrc, /nodeIntegration:\s*false/);
    assert.equal(typeof hostCommandCb, 'function');

    console.log('PASS: desktop bridge, Electron FS security/atomic writes/recents, folder save+backup+validate+reopen round-trip, native download routing, and Electron host checks');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
