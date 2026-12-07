'use strict';
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_GITIGNORE_ENTRIES = Object.freeze([
  'backups/',
  '.DS_Store',
  '.stagebook-tmp-*',
  'Thumbs.db'
]);

const DEFAULT_GITIGNORE_SET = new Set(DEFAULT_GITIGNORE_ENTRIES);

/**
 * Pure Node.js Git synchronization service for Stagebook production libraries.
 * Uses only built-in modules and argument-array execFile calls (zero shell interpolation).
 */
function createGitSyncService(options = {}) {
  const fsService = options.fsService || null;
  const gitBinary = options.gitBinary || 'git';

  function runGit(args, { cwd, env } = {}) {
    return new Promise((resolve, reject) => {
      const execEnv = {
        ...process.env,
        ...(env || {}),
        GIT_TERMINAL_PROMPT: '0'
      };
      execFile(
        gitBinary,
        args,
        {
          cwd,
          env: execEnv,
          encoding: 'utf8',
          maxBuffer: 10 * 1024 * 1024
        },
        (error, stdout, stderr) => {
          if (error) {
            error.stdout = stdout || '';
            error.stderr = stderr || '';
            reject(error);
            return;
          }
          resolve({ stdout: stdout || '', stderr: stderr || '' });
        }
      );
    });
  }

  async function tryGit(args, opts = {}) {
    try {
      const res = await runGit(args, opts);
      return { ok: true, stdout: res.stdout, stderr: res.stderr };
    } catch (error) {
      return {
        ok: false,
        code: error.code,
        stdout: error.stdout || '',
        stderr: error.stderr || '',
        error
      };
    }
  }

  function formatGitError(prefix, error) {
    const detail = String(error?.stderr || error?.stdout || error?.message || '').trim();
    return new Error(detail ? `${prefix}: ${detail}` : prefix);
  }

  function canonicalIfExists(targetPath) {
    const resolved = path.resolve(String(targetPath));
    try {
      return fs.realpathSync(resolved);
    } catch {
      return resolved;
    }
  }

  function resolveTargetDir(targetDir) {
    const raw =
      targetDir !== undefined && targetDir !== null && String(targetDir).trim() !== ''
        ? String(targetDir)
        : fsService && typeof fsService.getStorageInfo === 'function'
          ? fsService.getStorageInfo().path
          : '';
    if (!raw) {
      throw new Error('Target directory is not configured.');
    }
    return canonicalIfExists(raw);
  }

  function validateBranch(branch) {
    if (typeof branch !== 'string' || branch.length === 0) {
      throw new Error('Invalid Git branch name.');
    }
    if (
      branch.startsWith('-') ||
      !/^[A-Za-z0-9._/-]+$/.test(branch) ||
      branch.startsWith('/') ||
      branch.endsWith('/') ||
      branch.includes('..') ||
      branch.includes('//') ||
      branch.endsWith('.') ||
      branch.endsWith('.lock') ||
      branch === '@' ||
      branch === 'HEAD'
    ) {
      throw new Error(`Invalid Git branch name: ${branch}`);
    }
    return branch;
  }

  function validateRemoteUrl(remoteUrl, { required = false } = {}) {
    if (remoteUrl === undefined || remoteUrl === null || remoteUrl === '') {
      if (required) throw new Error('Git remote URL is required.');
      return '';
    }
    if (typeof remoteUrl !== 'string') {
      throw new Error('Invalid Git remote URL.');
    }
    if (remoteUrl.startsWith('-')) {
      throw new Error('Invalid Git remote URL: must not start with "-".');
    }
    if (/[\s\x00-\x1f\x7f]/.test(remoteUrl)) {
      throw new Error('Invalid Git remote URL: whitespace and control characters are not allowed.');
    }
    if (/^ext::/i.test(remoteUrl)) {
      throw new Error('Invalid Git remote URL: unsupported transport protocol.');
    }
    return remoteUrl;
  }

  function sanitizeCommitMessage(message) {
    const cleaned = String(message || '')
      .replace(/\0/g, '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .slice(0, 500);
    if (cleaned) return cleaned;
    const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
    return `Stagebook sync update ${stamp}`;
  }

  function writeFileAtomic(targetPath, content) {
    const dir = path.dirname(targetPath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(
      dir,
      `.stagebook-tmp-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`
    );
    try {
      fs.writeFileSync(tmp, content, 'utf8');
      fs.renameSync(tmp, targetPath);
    } catch (err) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {}
      throw err;
    }
  }

  function ensureGitignore(dir) {
    const ignorePath = path.join(dir, '.gitignore');
    let existing = '';
    if (fs.existsSync(ignorePath)) {
      existing = fs.readFileSync(ignorePath, 'utf8');
    }
    const existingLines = new Set(
      existing
        .split(/\r?\n/)
        .map(line => line.trim())
        .filter(Boolean)
    );
    const missing = DEFAULT_GITIGNORE_ENTRIES.filter(entry => !existingLines.has(entry));
    if (missing.length === 0) return false;
    const prefix = existing.length === 0 ? '' : existing.endsWith('\n') ? existing : `${existing}\n`;
    writeFileAtomic(ignorePath, `${prefix}${missing.join('\n')}\n`);
    return true;
  }

  function parsePorcelainLines(stdout) {
    return String(stdout || '')
      .split(/\r?\n/)
      .filter(line => line.length > 0);
  }

  function isOnlyDefaultGitignoreDirty(dir, porcelainLines) {
    if (porcelainLines.length !== 1 || porcelainLines[0] !== '?? .gitignore') {
      return false;
    }
    const ignorePath = path.join(dir, '.gitignore');
    if (!fs.existsSync(ignorePath)) return false;
    const lines = fs
      .readFileSync(ignorePath, 'utf8')
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean);
    return lines.length > 0 && lines.every(line => DEFAULT_GITIGNORE_SET.has(line));
  }

  async function isGitAvailable() {
    const res = await tryGit(['--version']);
    return res.ok;
  }

  async function isExactGitRepo(dir) {
    if (!fs.existsSync(dir)) return false;
    try {
      if (!fs.statSync(dir).isDirectory()) return false;
    } catch {
      return false;
    }
    const inside = await tryGit(['rev-parse', '--is-inside-work-tree'], { cwd: dir });
    if (!inside.ok || inside.stdout.trim() !== 'true') return false;
    const top = await tryGit(['rev-parse', '--show-toplevel'], { cwd: dir });
    if (!top.ok || !top.stdout.trim()) return false;
    return canonicalIfExists(top.stdout.trim()) === canonicalIfExists(dir);
  }

  async function readLastCommit(dir) {
    const res = await tryGit(['log', '-1', '--format=%H%x1f%s%x1f%cI'], { cwd: dir });
    if (!res.ok) return null;
    const line = res.stdout.trim();
    if (!line) return null;
    const [hash = '', subject = '', date = ''] = line.split('\x1f');
    if (!hash) return null;
    return { hash, subject, date };
  }

  async function readBranch(dir) {
    const sym = await tryGit(['symbolic-ref', '--short', 'HEAD'], { cwd: dir });
    if (sym.ok && sym.stdout.trim()) return sym.stdout.trim();
    const rev = await tryGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
    if (rev.ok && rev.stdout.trim()) return rev.stdout.trim();
    return '';
  }

  async function readRemoteUrl(dir) {
    const res = await tryGit(['remote', 'get-url', 'origin'], { cwd: dir });
    return res.ok ? res.stdout.trim() : '';
  }

  async function readAheadBehind(dir, branch, hasCommit) {
    if (!hasCommit) return { ahead: 0, behind: 0 };
    let upstreamRef = '';
    const upstream = await tryGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], { cwd: dir });
    if (upstream.ok && upstream.stdout.trim()) {
      upstreamRef = upstream.stdout.trim();
    } else if (branch && branch !== 'HEAD') {
      const remoteRef = `refs/remotes/origin/${branch}`;
      const verify = await tryGit(['rev-parse', '--verify', '--quiet', remoteRef], { cwd: dir });
      if (verify.ok) upstreamRef = remoteRef;
    }
    if (!upstreamRef) return { ahead: 0, behind: 0 };
    const counts = await tryGit(['rev-list', '--left-right', '--count', `HEAD...${upstreamRef}`], { cwd: dir });
    if (!counts.ok) return { ahead: 0, behind: 0 };
    const [aheadRaw = '0', behindRaw = '0'] = counts.stdout.trim().split(/\s+/);
    return {
      ahead: Number.parseInt(aheadRaw, 10) || 0,
      behind: Number.parseInt(behindRaw, 10) || 0
    };
  }

  async function getStatus(targetDir) {
    const dir = resolveTargetDir(targetDir);
    if (!(await isGitAvailable())) {
      return {
        gitAvailable: false,
        isRepo: false,
        path: dir,
        error: 'Git is not installed'
      };
    }
    if (!(await isExactGitRepo(dir))) {
      return {
        gitAvailable: true,
        isRepo: false,
        path: dir
      };
    }

    const [branch, remoteUrl, porcelainRes, lastCommit] = await Promise.all([
      readBranch(dir),
      readRemoteUrl(dir),
      tryGit(['status', '--porcelain'], { cwd: dir }),
      readLastCommit(dir)
    ]);
    const dirtyCount = porcelainRes.ok ? parsePorcelainLines(porcelainRes.stdout).length : 0;
    const { ahead, behind } = await readAheadBehind(dir, branch, Boolean(lastCommit));

    return {
      gitAvailable: true,
      isRepo: true,
      path: dir,
      branch,
      remoteUrl,
      dirtyCount,
      ahead,
      behind,
      lastCommit
    };
  }

  async function initRepo(targetDir, { remoteUrl = '', branch = 'main' } = {}) {
    const cleanBranch = validateBranch(branch);
    const cleanRemote = validateRemoteUrl(remoteUrl, { required: false });
    if (!(await isGitAvailable())) {
      throw new Error('Git is not installed');
    }

    const rawDir =
      targetDir !== undefined && targetDir !== null && String(targetDir).trim() !== ''
        ? String(targetDir)
        : fsService && typeof fsService.getStorageInfo === 'function'
          ? fsService.getStorageInfo().path
          : '';
    if (!rawDir) {
      throw new Error('Target directory is not configured.');
    }
    fs.mkdirSync(path.resolve(rawDir), { recursive: true });
    const dir = canonicalIfExists(rawDir);

    if (!(await isExactGitRepo(dir))) {
      const initWithBranch = await tryGit(['init', '-b', cleanBranch], { cwd: dir });
      if (!initWithBranch.ok) {
        try {
          await runGit(['init'], { cwd: dir });
          await runGit(['checkout', '-B', cleanBranch], { cwd: dir });
        } catch (err) {
          throw formatGitError('Failed to initialize Git repository', err);
        }
      }
    }

    ensureGitignore(dir);

    if (cleanRemote) {
      const existingRemote = await tryGit(['remote', 'get-url', 'origin'], { cwd: dir });
      try {
        if (existingRemote.ok) {
          await runGit(['remote', 'set-url', 'origin', cleanRemote], { cwd: dir });
        } else {
          await runGit(['remote', 'add', 'origin', cleanRemote], { cwd: dir });
        }
      } catch (err) {
        throw formatGitError('Failed to configure Git remote', err);
      }
    }

    return getStatus(dir);
  }

  async function pull(targetDir) {
    const dir = resolveTargetDir(targetDir);
    const status = await getStatus(dir);
    if (!status.gitAvailable) {
      throw new Error(status.error || 'Git is not installed');
    }
    if (!status.isRepo) {
      throw new Error('Target folder is not a Git repository.');
    }
    if (!status.remoteUrl) {
      throw new Error('No Git remote (origin) is configured.');
    }
    validateRemoteUrl(status.remoteUrl, { required: true });
    const branch = validateBranch(status.branch);

    let unbornDefaultGitignoreOnly = false;
    if (status.dirtyCount > 0) {
      const porcelainRes = await tryGit(['status', '--porcelain'], { cwd: dir });
      const lines = porcelainRes.ok ? parsePorcelainLines(porcelainRes.stdout) : [];
      if (status.lastCommit === null && isOnlyDefaultGitignoreDirty(dir, lines)) {
        unbornDefaultGitignoreOnly = true;
      } else {
        return {
          ok: false,
          dirty: true,
          error: 'Uncommitted local changes exist; push or commit before pulling.'
        };
      }
    }

    const beforeHash = status.lastCommit ? status.lastCommit.hash : null;

    try {
      await runGit(['fetch', 'origin'], { cwd: dir });
    } catch (err) {
      throw formatGitError('Git fetch failed', err);
    }

    const remoteBranchRef = `refs/remotes/origin/${branch}`;
    const remoteHasBranch = await tryGit(['rev-parse', '--verify', '--quiet', remoteBranchRef], { cwd: dir });
    if (!remoteHasBranch.ok) {
      return {
        ok: true,
        updated: false,
        summary: `Remote branch origin/${branch} has no commits yet.`,
        status: await getStatus(dir)
      };
    }

    let stashedGitignore = null;
    const ignorePath = path.join(dir, '.gitignore');
    if (unbornDefaultGitignoreOnly && fs.existsSync(ignorePath)) {
      const remoteHasIgnore = await tryGit(['ls-tree', '--name-only', remoteBranchRef, '--', '.gitignore'], {
        cwd: dir
      });
      if (remoteHasIgnore.ok && remoteHasIgnore.stdout.trim() === '.gitignore') {
        stashedGitignore = fs.readFileSync(ignorePath, 'utf8');
        fs.unlinkSync(ignorePath);
      }
    }

    try {
      await runGit(['pull', '--ff-only', 'origin', branch], { cwd: dir });
    } catch (err) {
      if (stashedGitignore !== null && !fs.existsSync(ignorePath)) {
        try {
          writeFileAtomic(ignorePath, stashedGitignore);
        } catch {}
      }
      throw formatGitError('Git pull failed (cannot fast-forward)', err);
    }

    ensureGitignore(dir);

    // Ensure upstream tracking is configured after initial unborn pull
    const upstreamCheck = await tryGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}'], {
      cwd: dir
    });
    if (!upstreamCheck.ok) {
      await tryGit(['branch', '--set-upstream-to', `origin/${branch}`, branch], { cwd: dir });
    }

    const nextStatus = await getStatus(dir);
    const afterHash = nextStatus.lastCommit ? nextStatus.lastCommit.hash : null;
    const updated = Boolean(afterHash && afterHash !== beforeHash);
    const summary = updated
      ? `Updated ${branch} from origin/${branch} (${afterHash.slice(0, 7)}).`
      : `Already up to date with origin/${branch}.`;

    return {
      ok: true,
      updated,
      summary,
      status: nextStatus
    };
  }

  async function commitAndPush(targetDir, { message = '' } = {}) {
    const dir = resolveTargetDir(targetDir);
    const status = await getStatus(dir);
    if (!status.gitAvailable) {
      throw new Error(status.error || 'Git is not installed');
    }
    if (!status.isRepo) {
      throw new Error('Target folder is not a Git repository.');
    }
    const branch = validateBranch(status.branch);
    if (status.remoteUrl) {
      validateRemoteUrl(status.remoteUrl, { required: true });
    }

    ensureGitignore(dir);

    try {
      await runGit(['add', '-A'], { cwd: dir });
    } catch (err) {
      throw formatGitError('Failed to stage changes', err);
    }

    const porcelainRes = await tryGit(['status', '--porcelain'], { cwd: dir });
    const hasChanges = porcelainRes.ok && parsePorcelainLines(porcelainRes.stdout).length > 0;

    let committed = false;
    if (hasChanges) {
      const commitMessage = sanitizeCommitMessage(message);
      const [nameCfg, emailCfg] = await Promise.all([
        tryGit(['config', '--get', 'user.name'], { cwd: dir }),
        tryGit(['config', '--get', 'user.email'], { cwd: dir })
      ]);
      const commitArgs = [];
      if (!nameCfg.ok || !nameCfg.stdout.trim()) {
        commitArgs.push('-c', 'user.name=Stagebook');
      }
      if (!emailCfg.ok || !emailCfg.stdout.trim()) {
        commitArgs.push('-c', 'user.email=stagebook@local');
      }
      commitArgs.push('commit', '-m', commitMessage);

      try {
        await runGit(commitArgs, { cwd: dir });
        committed = true;
      } catch (err) {
        throw formatGitError('Git commit failed', err);
      }
    }

    const currentCommit = await readLastCommit(dir);
    let pushed = false;
    if (status.remoteUrl && currentCommit) {
      try {
        const pushRes = await runGit(['push', '-u', 'origin', branch], { cwd: dir });
        pushed = committed || !/Everything up-to-date/i.test(pushRes.stderr || '');
      } catch (err) {
        throw formatGitError('Git push failed', err);
      }
    }

    const nextStatus = await getStatus(dir);
    let summary;
    if (committed && pushed) {
      summary = `Committed and pushed to origin/${branch}.`;
    } else if (committed && !status.remoteUrl) {
      summary = `Committed locally on ${branch} (no remote configured).`;
    } else if (!committed && pushed) {
      summary = `Pushed existing commits to origin/${branch}.`;
    } else {
      summary = status.remoteUrl
        ? `Working tree clean; already up to date with origin/${branch}.`
        : 'Working tree clean; nothing to commit.';
    }

    return {
      ok: true,
      committed,
      pushed,
      commit: nextStatus.lastCommit,
      summary,
      status: nextStatus
    };
  }

  return {
    getStatus,
    initRepo,
    pull,
    commitAndPush
  };
}

module.exports = { createGitSyncService };
