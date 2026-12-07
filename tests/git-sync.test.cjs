'use strict';
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createDesktopFSService } = require('../desktop/electron/fs-service.cjs');
const { createGitSyncService } = require('../desktop/electron/git-sync.cjs');

(async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'stagebook-git-sync-test-'));
  try {
    const bareRepo = path.join(tmpRoot, 'production-remote.git');
    const dirA = path.join(tmpRoot, 'director-a');
    const dirB = path.join(tmpRoot, 'stage-manager-b');
    const parentRepo = path.join(tmpRoot, 'unrelated-parent-repo');
    const nestedChild = path.join(parentRepo, 'nested-folder');

    fs.mkdirSync(bareRepo, { recursive: true });
    fs.mkdirSync(dirA, { recursive: true });
    fs.mkdirSync(dirB, { recursive: true });
    fs.mkdirSync(nestedChild, { recursive: true });

    // Initialize bare remote repository and an unrelated parent repo
    execFileSync('git', ['init', '--bare', bareRepo], { stdio: 'pipe' });
    execFileSync('git', ['init', parentRepo], { stdio: 'pipe' });

    const gitSync = createGitSyncService();

    // 1. Missing Git binary handling
    const missingGitSync = createGitSyncService({ gitBinary: path.join(tmpRoot, 'no-such-git') });
    const missingStatus = await missingGitSync.getStatus(dirA);
    assert.equal(missingStatus.gitAvailable, false);
    assert.equal(missingStatus.isRepo, false);
    assert.equal(missingStatus.error, 'Git is not installed');

    // 2. Non-repo status (plain folder & nested folder inside unrelated parent repo)
    const statusBefore = await gitSync.getStatus(dirA);
    assert.equal(statusBefore.gitAvailable, true);
    assert.equal(statusBefore.isRepo, false);
    assert.equal(statusBefore.path, fs.realpathSync(dirA));

    const nestedStatus = await gitSync.getStatus(nestedChild);
    assert.equal(nestedStatus.gitAvailable, true);
    assert.equal(nestedStatus.isRepo, false, 'Must not treat unrelated parent Git repo as target repo');
    assert.equal(nestedStatus.path, fs.realpathSync(nestedChild));

    // 3. Reject unsafe remote URLs and unsafe branch names
    const unsafeUrls = [
      '--upload-pack=touch /tmp/pwned',
      '--upload-pack=evil',
      '-oProxyCommand=evil',
      'https://example.com/repo.git --upload-pack=evil',
      'https://example.com/repo\n.git',
      'https://example.com/repo\r.git',
      'https://example.com/repo\0.git',
      'ext::sh'
    ];
    for (const badUrl of unsafeUrls) {
      await assert.rejects(
        () => gitSync.initRepo(dirA, { remoteUrl: badUrl, branch: 'main' }),
        /Invalid Git remote URL/,
        `Must reject unsafe remote URL: ${JSON.stringify(badUrl)}`
      );
    }

    for (const badBranch of ['-main', 'main..dev', '/main', 'main/', 'a//b', 'HEAD', 'bad branch']) {
      await assert.rejects(
        () => gitSync.initRepo(dirA, { remoteUrl: bareRepo, branch: badBranch }),
        /Invalid Git branch name/,
        `Must reject unsafe branch name: ${JSON.stringify(badBranch)}`
      );
    }

    // 4. Director A initializes repo with remote URL
    const initA = await gitSync.initRepo(dirA, { remoteUrl: bareRepo, branch: 'main' });
    assert.equal(initA.gitAvailable, true);
    assert.equal(initA.isRepo, true);
    assert.equal(initA.branch, 'main');
    assert.equal(initA.remoteUrl, bareRepo);
    assert.equal(initA.lastCommit, null);

    // Verify .gitignore contains required Stagebook ignore entries
    const ignoreText = fs.readFileSync(path.join(dirA, '.gitignore'), 'utf8');
    for (const entry of ['backups/', '.DS_Store', '.stagebook-tmp-*', 'Thumbs.db']) {
      assert(ignoreText.split(/\r?\n/).includes(entry), `.gitignore must include ${entry}`);
    }

    // Pulling from an empty bare remote succeeds gracefully without throwing
    const emptyPull = await gitSync.pull(dirA);
    assert.equal(emptyPull.ok, true);
    assert.equal(emptyPull.updated, false);

    // 5. Director A writes manifest.json plus ignored artifacts & commits/pushes
    const manifestV1 = JSON.stringify(
      {
        format: 'stagebook-library',
        version: 1,
        shows: [{ id: 'hamilton', path: 'shows/hamilton/show.json' }]
      },
      null,
      2
    ) + '\n';
    fs.writeFileSync(path.join(dirA, 'manifest.json'), manifestV1, 'utf8');
    fs.mkdirSync(path.join(dirA, 'backups', '2026-12-07T04-00-00Z'), { recursive: true });
    fs.writeFileSync(path.join(dirA, 'backups', '2026-12-07T04-00-00Z', 'manifest.json'), '{"old":true}\n', 'utf8');
    fs.writeFileSync(path.join(dirA, '.DS_Store'), 'junk', 'utf8');
    fs.writeFileSync(path.join(dirA, '.stagebook-tmp-999'), 'temp', 'utf8');

    // Configure local user on Director A to verify configured identity is respected
    execFileSync('git', ['config', 'user.name', 'Director Alice'], { cwd: dirA });
    execFileSync('git', ['config', 'user.email', 'alice@theatre.org'], { cwd: dirA });

    const pushA = await gitSync.commitAndPush(dirA, { message: 'Director initial blocking\nwith newline' });
    assert.equal(pushA.ok, true);
    assert.equal(pushA.committed, true);
    assert.equal(pushA.pushed, true);
    assert.equal(pushA.commit.subject, 'Director initial blocking with newline');
    assert.equal(pushA.status.dirtyCount, 0);
    assert.equal(pushA.status.ahead, 0);
    assert.equal(pushA.status.behind, 0);

    // Verify configured author was preserved and ignored files were excluded
    const authorA = execFileSync('git', ['log', '-1', '--format=%an <%ae>'], { cwd: dirA, encoding: 'utf8' }).trim();
    assert.equal(authorA, 'Director Alice <alice@theatre.org>');
    const trackedFiles = execFileSync('git', ['ls-files'], { cwd: dirA, encoding: 'utf8' }).trim().split(/\r?\n/);
    assert(trackedFiles.includes('manifest.json'), 'manifest.json must be tracked');
    assert(trackedFiles.includes('.gitignore'), '.gitignore must be tracked');
    assert(!trackedFiles.some(f => f.startsWith('backups/')), 'backups/ must be ignored by Git');
    assert(!trackedFiles.includes('.DS_Store'), '.DS_Store must be ignored by Git');
    assert(!trackedFiles.includes('.stagebook-tmp-999'), '.stagebook-tmp-* must be ignored by Git');

    // 6. Stage Manager B initializes with remote and pulls Director A's exact manifest.json
    const initB = await gitSync.initRepo(dirB, { remoteUrl: bareRepo, branch: 'main' });
    assert.equal(initB.isRepo, true);
    const pullB1 = await gitSync.pull(dirB);
    assert.equal(pullB1.ok, true);
    assert.equal(pullB1.updated, true);
    assert.equal(pullB1.status.dirtyCount, 0);
    assert.equal(fs.readFileSync(path.join(dirB, 'manifest.json'), 'utf8'), manifestV1);

    // Second pull when already up to date reports updated: false
    const pullB2 = await gitSync.pull(dirB);
    assert.equal(pullB2.ok, true);
    assert.equal(pullB2.updated, false);

    // 7. Stage Manager B makes local edit -> pull refuses cleanly when dirtyCount > 0
    const manifestV2 = JSON.stringify(
      {
        format: 'stagebook-library',
        version: 1,
        shows: [
          { id: 'hamilton', path: 'shows/hamilton/show.json' },
          { id: 'hadestown', path: 'shows/hadestown/show.json' }
        ]
      },
      null,
      2
    ) + '\n';
    fs.writeFileSync(path.join(dirB, 'manifest.json'), manifestV2, 'utf8');
    const dirtyStatusB = await gitSync.getStatus(dirB);
    assert.equal(dirtyStatusB.dirtyCount, 1);

    const dirtyPull = await gitSync.pull(dirB);
    assert.equal(dirtyPull.ok, false);
    assert.equal(dirtyPull.dirty, true);
    assert.match(dirtyPull.error, /Uncommitted local changes exist/);

    // 8. Stage Manager B commits & pushes using default message and fallback author when unset
    const prevGlobalCfg = process.env.GIT_CONFIG_GLOBAL;
    const prevNoSystem = process.env.GIT_CONFIG_NOSYSTEM;
    process.env.GIT_CONFIG_GLOBAL = '/dev/null';
    process.env.GIT_CONFIG_NOSYSTEM = '1';
    let pushB;
    try {
      pushB = await gitSync.commitAndPush(dirB);
    } finally {
      if (prevGlobalCfg === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = prevGlobalCfg;
      if (prevNoSystem === undefined) delete process.env.GIT_CONFIG_NOSYSTEM;
      else process.env.GIT_CONFIG_NOSYSTEM = prevNoSystem;
    }
    assert.equal(pushB.ok, true);
    assert.equal(pushB.committed, true);
    assert.equal(pushB.pushed, true);
    assert.match(pushB.commit.subject, /^Stagebook sync update \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const authorB = execFileSync('git', ['log', '-1', '--format=%an <%ae>'], { cwd: dirB, encoding: 'utf8' }).trim();
    assert.equal(authorB, 'Stagebook <stagebook@local>', 'Unset user.name/email falls back to Stagebook identity');

    // Clean re-push does not create an empty commit
    const noopPushB = await gitSync.commitAndPush(dirB);
    assert.equal(noopPushB.ok, true);
    assert.equal(noopPushB.committed, false);
    assert.equal(noopPushB.pushed, false);

    // 9. Director A fetches (sees behind === 1) then pulls and receives Stage Manager B's update
    execFileSync('git', ['fetch', 'origin'], { cwd: dirA, stdio: 'pipe' });
    const behindStatusA = await gitSync.getStatus(dirA);
    assert.equal(behindStatusA.behind, 1, 'Director A should see 1 commit behind origin/main after fetch');
    assert.equal(behindStatusA.ahead, 0);

    const pullA = await gitSync.pull(dirA);
    assert.equal(pullA.ok, true);
    assert.equal(pullA.updated, true);
    assert.equal(pullA.status.dirtyCount, 0);
    assert.equal(pullA.status.behind, 0);
    assert.equal(fs.readFileSync(path.join(dirA, 'manifest.json'), 'utf8'), manifestV2);

    // 9b. Local-only repo (no remote): commitAndPush commits without pushing; pull rejects cleanly
    const localOnlyDir = path.join(tmpRoot, 'local-only');
    fs.mkdirSync(localOnlyDir, { recursive: true });
    await assert.rejects(() => gitSync.pull(localOnlyDir), /not a Git repository/);
    await assert.rejects(() => gitSync.commitAndPush(localOnlyDir), /not a Git repository/);
    await gitSync.initRepo(localOnlyDir, { branch: 'main' });
    await assert.rejects(() => gitSync.pull(localOnlyDir), /No Git remote/);
    fs.writeFileSync(path.join(localOnlyDir, 'manifest.json'), manifestV1, 'utf8');
    execFileSync('git', ['config', 'user.name', 'Local User'], { cwd: localOnlyDir });
    execFileSync('git', ['config', 'user.email', 'local@theatre.org'], { cwd: localOnlyDir });
    const localCommit = await gitSync.commitAndPush(localOnlyDir, { message: 'Local checkpoint' });
    assert.equal(localCommit.ok, true);
    assert.equal(localCommit.committed, true);
    assert.equal(localCommit.pushed, false);
    assert.equal(localCommit.commit.subject, 'Local checkpoint');

    // Updating remoteUrl on an existing repo sets origin cleanly
    const updatedRemote = await gitSync.initRepo(localOnlyDir, { remoteUrl: bareRepo, branch: 'main' });
    assert.equal(updatedRemote.remoteUrl, bareRepo);

    // 10. Verify default targetDir resolution via fsService.getStorageInfo().path
    const stateDir = path.join(tmpRoot, 'fs-state');
    const fsService = createDesktopFSService({ stateDir });
    const managedGitSync = createGitSyncService({ fsService });
    const managedStatus0 = await managedGitSync.getStatus();
    assert.equal(managedStatus0.gitAvailable, true);
    assert.equal(managedStatus0.isRepo, false);
    assert.equal(managedStatus0.path, fsService.getStorageInfo().path);
    await managedGitSync.initRepo(undefined, { remoteUrl: bareRepo, branch: 'main' });
    const managedPull = await managedGitSync.pull();
    assert.equal(managedPull.ok, true);
    assert.equal(managedPull.updated, true);
    assert.equal(fs.readFileSync(path.join(fsService.getStorageInfo().path, 'manifest.json'), 'utf8'), manifestV2);

    console.log('PASS: git-sync service (status, parent-repo isolation, URL/branch validation, init/.gitignore, commit/push, pull, dirty guard, identity fallback, fsService integration)');
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
})().catch(err => {
  console.error(err);
  process.exitCode = 1;
});
