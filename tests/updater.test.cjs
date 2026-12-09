'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./app-harness.cjs');

const run = (h, code) => vm.runInContext(code, h.ctx);

function makeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k)
  };
}

const SAMPLE_RELEASE = {
  ok: true,
  tag: 'v10.3.0',
  name: 'Stagebook 10.3.0',
  body: 'New rhythm-game rehearsal cue and native trackpad zoom.',
  htmlUrl: 'https://github.com/YiChenLu0119-prog/stagebook/releases/tag/v10.3.0',
  publishedAt: '2026-12-08T01:00:00Z',
  assets: [
    { name: 'Stagebook-v10.3.0-source.zip', url: 'https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.3.0/Stagebook-v10.3.0-source.zip', size: 1200000 },
    { name: 'Stagebook-v10.3.0-offline.zip', url: 'https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.3.0/Stagebook-v10.3.0-offline.zip', size: 2400000 },
    { name: 'Stagebook-v10.3.0-macOS-arm64.dmg', url: 'https://github.com/YiChenLu0119-prog/stagebook/releases/download/v10.3.0/Stagebook-v10.3.0-macOS-arm64.dmg', size: 6800000 }
  ]
};

(async () => {
  const h = createApp();
  h.ctx.localStorage = makeStorage();
  h.ctx.PAYLOAD.appVersion = '10.1.2';
  const U = h.ctx.StagebookUpdater;
  assert(U, 'StagebookUpdater is exposed globally');

  // 1. Semver comparison & URL safety
  assert.equal(U.compareVersions('v10.2.0', '10.1.2'), 1);
  assert.equal(U.compareVersions('10.1.10', '10.1.2'), 1);
  assert.equal(U.compareVersions('10.2.0', '10.2.0-beta.1'), 1);
  assert.equal(U.compareVersions('v10.1.2', '10.1.2'), 0);
  assert.equal(U.compareVersions('10.1.1', '10.1.2'), -1);
  assert.equal(U.isSafeGithubUrl('https://github.com/YiChenLu0119-prog/stagebook/releases'), true);
  assert.equal(U.isSafeGithubUrl('https://objects.githubusercontent.com/file.dmg'), true);
  assert.equal(U.isSafeGithubUrl('http://github.com/insecure'), false);
  assert.equal(U.isSafeGithubUrl('https://evil.example.com/Stagebook.dmg'), false);

  // 2. Platform-aware direct download asset picker
  const macAsset = U.pickDownloadAsset(SAMPLE_RELEASE, 'macos');
  assert.equal(macAsset.name, 'Stagebook-v10.3.0-macOS-arm64.dmg', 'macOS prefers .dmg installer');
  assert.equal(macAsset.isDirectAsset, true);
  const webAsset = U.pickDownloadAsset(SAMPLE_RELEASE, 'web');
  assert.equal(webAsset.name, 'Stagebook-v10.3.0-offline.zip', 'Web prefers offline ZIP and skips source.zip');

  // 3. Auto-check on launch finds update -> displays floating update banner
  let calls = 0;
  let downloadedCalls = [];
  let openedPaths = [];
  let revealedPaths = [];
  h.ctx.StagebookDesktop = {
    platform: 'macos-native',
    version: '10.1.2',
    checkForUpdates: async () => { calls++; return SAMPLE_RELEASE; },
    downloadUpdate: async (url, filename) => {
      downloadedCalls.push({ url, filename });
      U.onDownloadProgress({ received: 3400000, total: 6800000, percent: 50 });
      return { ok: true, path: '/Users/test/Downloads/' + filename, filename, bytes: 6800000 };
    },
    openDownloadedUpdate: async (p) => { openedPaths.push(p); return true; },
    revealDownloadedUpdate: async (p) => { revealedPaths.push(p); return true; }
  };

  const resAuto = await U.checkForUpdates({ manual: false });
  assert.equal(resAuto.status, 'available');
  assert.equal(calls, 1);
  assert(!h.$('#updateBanner').classList.contains('hidden'), 'Update banner appears when newer release is found');
  assert(h.$('#updateBanner').innerHTML.includes('v10.3.0'), 'Banner shows latest version tag');
  assert(h.$('#updateBanner').innerHTML.includes('data-action="update-download"'), 'Banner offers direct Download button');

  // 4. Direct download via native bridge -> saves DMG & exposes Open/Reveal installer buttons
  await h.api.action('update-open-dialog');
  assert(h.$('#dialog').open, 'Update dialog opens');
  assert(h.$('#updateDialogBody').innerHTML.includes('Stagebook-v10.3.0-macOS-arm64.dmg'), 'Dialog names the exact recommended DMG');
  await h.api.action('update-download');
  assert.equal(downloadedCalls.length, 1);
  assert.equal(downloadedCalls[0].filename, 'Stagebook-v10.3.0-macOS-arm64.dmg');
  assert(h.$('#updateDialogBody').innerHTML.includes('data-action="update-open-file"'), 'Completed download shows Open Installer action');
  await h.api.action('update-open-file');
  await h.api.action('update-reveal-file');
  assert.equal(openedPaths.length, 1);
  assert.equal(revealedPaths.length, 1);

  // 5. Disabling auto-check suppresses background launch checks while manual checks still work
  run(h, "updateOperationPreference('autoCheckUpdates', false)");
  const callsBefore = calls;
  const skipped = await U.checkForUpdates({ manual: false });
  assert.equal(skipped.status, 'disabled');
  assert.equal(calls, callsBefore, 'Disabled auto-check makes zero network calls');
  const manualRes = await U.checkForUpdates({ manual: true });
  assert.equal(manualRes.status, 'available');
  assert.equal(calls, callsBefore + 1, 'Manual check still works when auto-check is off');

  // 6. Skip/ignore version hides banner for that version
  await h.api.action('update-ignore-version');
  assert(h.$('#updateBanner').classList.contains('hidden'), 'Ignored version hides update banner');

  // 7. Up-to-date & offline startup checks show a brief auto-dismissing status pill + auto-retry once
  h.ctx.StagebookDesktop.version = '10.3.0';
  run(h, "updateOperationPreference('autoCheckUpdates', true)");
  const upToDate = await U.checkForUpdates({ manual: false, retryDelayMs: 0 });
  assert.equal(upToDate.status, 'up-to-date');
  assert(!h.$('#updateBanner').classList.contains('hidden'), 'Startup up-to-date shows brief status pill');
  assert(h.$('#updateBanner').classList.contains('is-compact'), 'Startup up-to-date uses compact pill style');
  assert(h.$('#updateBanner').innerHTML.includes('v10.3.0'), 'Compact pill displays current version');
  // Firing the scheduled auto-hide timer hides the transient pill automatically
  for (const [tid, entry] of [...h.timers.entries()]) {
    if (entry.ms === 4500) { h.timers.delete(tid); entry.fn(); }
  }
  assert(h.$('#updateBanner').classList.contains('hidden'), 'Startup up-to-date pill auto-hides after timer');

  // Auto-retry recovers cleanly from a transient first-attempt network hiccup
  let flakyCount = 0;
  h.ctx.StagebookDesktop.version = '10.1.2';
  h.ctx.StagebookDesktop.checkForUpdates = async () => {
    flakyCount++;
    if (flakyCount === 1) return { ok: false, offline: true, error: 'TLS reset' };
    return SAMPLE_RELEASE;
  };
  await h.api.action('update-dismiss-banner');
  h.ctx.localStorage.removeItem('stagebook.update.dismissed-version');
  const recovered = await U.checkForUpdates({ manual: false, retries: 1, retryDelayMs: 0 });
  assert.equal(flakyCount, 2, 'Automatically retries once after transient network error');
  assert.equal(recovered.status, 'available', 'Recovers cleanly on retry');

  // Persistent offline shows compact retry pill and auto-hides after 6s (while smokeSkipped stays hidden)
  h.ctx.StagebookDesktop.checkForUpdates = async () => ({ ok: false, offline: true });
  const offlineRes = await U.checkForUpdates({ manual: false, retries: 1, retryDelayMs: 0 });
  assert.equal(offlineRes.status, 'offline');
  assert(!h.$('#updateBanner').classList.contains('hidden'), 'Offline startup check shows brief retryable notice');
  assert(h.$('#updateBanner').innerHTML.includes('data-action="update-recheck"'), 'Offline notice includes Retry action');
  for (const [tid, entry] of [...h.timers.entries()]) {
    if (entry.ms === 6000) { h.timers.delete(tid); entry.fn(); }
  }
  assert(h.$('#updateBanner').classList.contains('hidden'), 'Offline startup notice auto-hides cleanly');

  h.ctx.StagebookDesktop.checkForUpdates = async () => ({ ok: false, offline: true, smokeSkipped: true });
  await U.checkForUpdates({ manual: false, retries: 1, retryDelayMs: 0 });
  assert(h.$('#updateBanner').classList.contains('hidden'), 'Smoke-test skipped check never shows banner');

  // 8. Zero missing translations across en, zh-TW, es, ja for all updater states (including compact startup pills)
  for (const lang of ['en', 'zh-TW', 'es', 'ja']) {
    const hl = createApp();
    hl.ctx.localStorage = makeStorage();
    hl.ctx.PAYLOAD.appVersion = '10.2.0';
    hl.api.setInterfaceLanguage(lang);
    const UL = hl.ctx.StagebookUpdater;
    hl.ctx.StagebookDesktop = {
      platform: 'macos-native',
      version: '10.2.0',
      checkForUpdates: async () => SAMPLE_RELEASE,
      downloadUpdate: async (url, filename) => {
        UL.onDownloadProgress({ received: 1000, total: 2000, percent: 50 });
        return { ok: true, path: '/tmp/' + filename, filename, bytes: 2000 };
      }
    };
    await UL.checkForUpdates({ manual: false, retryDelayMs: 0 });
    await UL.checkForUpdates({ manual: true, retryDelayMs: 0 });
    await hl.api.action('update-download');
    await hl.api.action('update-ignore-version');
    hl.ctx.StagebookDesktop.version = '10.3.0';
    await UL.checkForUpdates({ manual: false, retryDelayMs: 0 });
    await UL.checkForUpdates({ manual: true, retryDelayMs: 0 });
    hl.ctx.StagebookDesktop.checkForUpdates = async () => ({ ok: false, offline: true });
    await UL.checkForUpdates({ manual: false, retries: 0, retryDelayMs: 0 });
    await UL.checkForUpdates({ manual: true, retries: 0, retryDelayMs: 0 });
    await hl.api.action('operation-preferences');
    assert.deepEqual(Array.from(run(hl, 'StageI18n.missing')), [], `Zero missing updater translations in ${lang}`);
  }

  console.log('PASS: semver compare, HTTPS GitHub allowlist, platform asset picker, visible startup pill with auto-hide & retry, native direct download progress/open/reveal, auto-check toggle, and 5-language completeness');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
