/* Rehearsal Room LAN sync (Host + Client) and Team Git / Cloud Sync UI. */
(function () {
  'use strict';

  const MAX_STAGE_ASSET_BYTES = 50 * 1024 * 1024;
  const CLIENT_NAME_KEY = 'stagebook.team-client-name';
  const CLIENT_ID_KEY = 'stagebook.team-client-id';
  const AUTO_PUSH_KEY = 'stagebook.lan-autopush';
  const STATION_KEY_PREFIX = 'stagebook.team-station.';

  function loadBoolPref(key, fallback) {
    try {
      const raw = globalThis.localStorage?.getItem(key);
      if (raw === '0' || raw === 'false') return false;
      if (raw === '1' || raw === 'true') return true;
    } catch {}
    return fallback;
  }

  function saveBoolPref(key, value) {
    try { globalThis.localStorage?.setItem(key, value ? '1' : '0'); } catch {}
  }

  function loadStationPref(sid) {
    if (!sid) return null;
    try {
      const raw = globalThis.localStorage?.getItem(STATION_KEY_PREFIX + sid);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.kind === 'string') return parsed;
    } catch {}
    return null;
  }

  function saveStationPref(sid, pref) {
    if (!sid) return;
    try {
      if (pref) globalThis.localStorage?.setItem(STATION_KEY_PREFIX + sid, JSON.stringify(pref));
      else globalThis.localStorage?.removeItem(STATION_KEY_PREFIX + sid);
    } catch {}
  }

  let hostStatus = null;
  let hostFollowEnabled = true;
  let hostAutoPushOnSave = loadBoolPref(AUTO_PUSH_KEY, true);
  let selectedHostUrl = '';
  let hostSyncTimer = null;
  let lastBroadcastState = null;
  let stagedAssetRefs = new Map();

  let activeTeamTab = 'lan';
  let gitBusy = false;
  let hostBusy = false;
  let clientBusy = false;
  let savingOffline = false;
  let booted = false;
  let stateSyncGen = 0;
  let lastSentMetaSig = '';

  const clientState = {
    connected: false,
    baseUrl: '',
    token: '',
    clientId: loadClientId(),
    rev: 0,
    showTitle: '',
    songTitle: '',
    followDirector: true,
    syncAudio: false,
    hostFollowEnabled: true,
    pendingLibraryUpdate: false,
    autoplayBlocked: false,
    reconnecting: false,
    clockOffsetMs: 0,
    lastDirectorState: null,
    remoteMediaKeys: new Set(),
    es: null
  };

  function desktopHost() {
    return globalThis.StagebookDesktop || null;
  }

  function isHostSupported() {
    return Boolean(desktopHost()?.lanStartRoom);
  }

  function isHosting() {
    return Boolean(hostStatus?.running);
  }

  function isConnectedClient() {
    return Boolean(clientState.connected);
  }

  function loadClientId() {
    try {
      const existing = globalThis.sessionStorage?.getItem(CLIENT_ID_KEY);
      if (existing) return existing;
      const next = typeof C !== 'undefined' && C.id ? C.id('client') : 'client-' + Math.random().toString(36).slice(2, 10);
      globalThis.sessionStorage?.setItem(CLIENT_ID_KEY, next);
      return next;
    } catch {
      return typeof C !== 'undefined' && C.id ? C.id('client') : 'client-' + Math.random().toString(36).slice(2, 10);
    }
  }

  function savedClientName() {
    try {
      return (globalThis.localStorage?.getItem(CLIENT_NAME_KEY) || '').trim();
    } catch {
      return '';
    }
  }

  function saveClientName(name) {
    try {
      const clean = String(name || '').trim().slice(0, 40);
      if (clean) globalThis.localStorage?.setItem(CLIENT_NAME_KEY, clean);
      else globalThis.localStorage?.removeItem(CLIENT_NAME_KEY);
    } catch {}
  }

  function currentMode() {
    if (typeof reminderOpen !== 'undefined' && reminderOpen) return 'reminder';
    if (typeof songVideoOpen !== 'undefined' && songVideoOpen) return 'song-video';
    if (typeof singing !== 'undefined' && singing) return 'sing';
    if (typeof rehearsal !== 'undefined' && rehearsal) return 'rehearse';
    return 'edit';
  }

  function modeLabel(mode) {
    switch (mode) {
      case 'rehearse': return tr('走位排练');
      case 'sing': return tr('练歌');
      case 'song-video': return tr('排练视频');
      case 'reminder': return tr('灯光提示');
      default: return tr('编排');
    }
  }

  function currentClientName() {
    const custom = savedClientName();
    if (custom) return custom;
    if (typeof focusActor !== 'undefined' && focusActor && typeof entity === 'function') {
      const actor = entity(focusActor);
      if (actor?.name) return actor.name;
    }
    return tr('排练成员');
  }

  function currentClientRole() {
    const mode = currentMode();
    const label = modeLabel(mode);
    if (typeof focusActor !== 'undefined' && focusActor && typeof entity === 'function') {
      const actor = entity(focusActor);
      if (actor?.name) return actor.name + ' · ' + label;
    }
    return label;
  }

  function bytesToBase64Fallback(bytes) {
    if (typeof StagebookDesktopBridge !== 'undefined' && StagebookDesktopBridge.bytesToBase64) {
      return StagebookDesktopBridge.bytesToBase64(bytes);
    }
    const parts = [];
    for (let i = 0; i < bytes.length; i += 32768) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768)));
    }
    return btoa(parts.join(''));
  }

  function encodeAssetPath(key) {
    return String(key || '').split('/').map(encodeURIComponent).join('/');
  }

  function activeDesktopDirId() {
    const dir = (typeof appRootDir !== 'undefined' ? appRootDir : null) || (typeof rootDir !== 'undefined' ? rootDir : null);
    return dir?.desktopDirId || null;
  }

  function isTeamModalOpen() {
    return Boolean(typeof document !== 'undefined' && $('#dialog')?.open && $('#teamSyncModal'));
  }

  async function copyText(text) {
    const str = String(text || '');
    if (!str) return false;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(str);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = str;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  function injectTeamStyles() {
    if (typeof document === 'undefined' || !document.head || $('#teamSyncStyles')) return;
    const style = document.createElement('style');
    style.id = 'teamSyncStyles';
    style.textContent = `
.team-sync-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 12px;background:var(--accent-soft);border-bottom:1px solid var(--accent-border,var(--line));font-size:12px;color:var(--text)}
.team-sync-bar.hidden{display:none}
.team-sync-dot{width:8px;height:8px;border-radius:999px;background:#7ec89b;box-shadow:0 0 0 3px #7ec89b28;flex:none}
.team-sync-dot.warn{background:var(--gold);box-shadow:0 0 0 3px var(--accent-soft)}
.team-sync-summary{font-weight:600;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.team-sync-bar .spacer{flex:1}
.team-sync-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.team-sync-actions button{min-height:26px;padding:3px 9px;font-size:11.5px;border-radius:6px}
.team-modal{display:grid;gap:14px}
.team-tabs{display:flex;gap:6px;border-bottom:1px solid var(--hairline,var(--line));padding-bottom:10px}
.team-tabs button{flex:1;min-height:34px;border-radius:8px;border:1px solid var(--hairline,var(--line));background:var(--surface,var(--control));font-weight:600}
.team-tabs button.selected{background:var(--accent-soft);border-color:var(--gold);color:var(--gold)}
.team-card{display:grid;gap:10px;padding:12px 14px;border-radius:10px;background:var(--desk,var(--panel));border:1px solid var(--hairline,var(--line))}
.team-card-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.team-card-head h3{margin:0;font-size:13.5px;font-weight:600;color:var(--text)}
.team-qr-layout{display:grid;grid-template-columns:auto minmax(0,1fr);gap:14px;align-items:start}
.team-qr-box{background:#fff;padding:10px;border-radius:10px;display:flex;align-items:center;justify-content:center;width:fit-content;border:1px solid var(--hairline,var(--line))}
.team-qr-box svg{display:block;max-width:100%;height:auto}
.team-qr-meta{display:grid;gap:10px;min-width:0}
.team-code-box{display:flex;align-items:baseline;gap:10px;padding:8px 11px;border-radius:8px;background:var(--surface,var(--control));border:1px solid var(--accent-border,var(--line))}
.team-code-label{font-size:11px;color:var(--muted)}
.team-code-value{font:700 26px/1 ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.18em;color:var(--gold)}
.team-url-row{display:flex;gap:6px;align-items:center}
.team-url-row select,.team-url-row code{flex:1;min-width:0}
.team-clients{display:grid;gap:6px;max-height:168px;overflow:auto}
.team-client-row{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:8px;background:var(--surface,var(--control));border:1px solid var(--hairline,var(--line))}
.team-client-row strong{font-size:12.5px}
.team-client-row small{font-size:11px;color:var(--muted)}
.team-git-meta{display:grid;gap:6px}
.team-git-kv{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px}
.team-git-kv span:first-child{color:var(--muted)}
.team-git-kv code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all}
.team-error{margin:0;color:var(--danger);font-size:12px}
@media(max-width:560px){.team-qr-layout{grid-template-columns:1fr}.team-qr-box{margin-inline:auto}}
`;
    document.head.appendChild(style);
  }

  // =========================================================================
  // 1. LAN Host (Director Desktop)
  // =========================================================================

  function buildShareLibraryPayload() {
    const copy = C.clone(lib);
    for (const s of copy.shows || []) delete s.versions;
    copy.workspace = { showId, songId };
    return {
      version: copy.version || 1,
      shows: copy.shows,
      workspace: copy.workspace
    };
  }

  async function stagePendingMedia() {
    const host = desktopHost();
    if (!host?.lanStageAsset) return { staged: 0, skipped: [] };
    const activeDirId = activeDesktopDirId();
    const sharedShows = buildShareLibraryPayload().shows;
    const refs = libraryMediaReferences(sharedShows);
    const seen = new Set();
    const skipped = [];
    let staged = 0;

    for (const ref of refs) {
      if (seen.has(ref.key)) continue;
      seen.add(ref.key);

      let file = pendingAssets.get(ref.key) || null;
      if (!file && !activeDirId) {
        try {
          file = await resourceFile(ref.key);
        } catch {
          file = null;
        }
      }
      if (!file) continue;
      if (stagedAssetRefs.get(ref.key) === file) continue;

      const size = Number(file.size) || 0;
      if (size > MAX_STAGE_ASSET_BYTES) {
        skipped.push(ref.label || ref.key);
        continue;
      }

      const buf = typeof file.arrayBuffer === 'function' ? await file.arrayBuffer() : null;
      if (!buf) continue;
      const b64 = bytesToBase64Fallback(new Uint8Array(buf));
      await host.lanStageAsset(ref.key, b64);
      stagedAssetRefs.set(ref.key, file);
      staged++;
    }

    if (skipped.length) {
      toast(ui`部分超大素材超过 50 MB，未推送到局域网缓存：${skipped.slice(0, 2).join('、')}`);
    }
    return { staged, skipped };
  }

  function hostUrlOptions(status) {
    if (!status) return [];
    const out = [];
    const seen = new Set();
    const add = (url, label) => {
      const clean = String(url || '').trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      out.push({ url: clean, label: label || clean });
    };
    if (Array.isArray(status.interfaces)) {
      for (const item of status.interfaces) {
        if (!item) continue;
        if (typeof item === 'string') {
          add(item, item);
        } else {
          const url = item.url || (item.address && status.port ? `http://${item.address}:${status.port}/?room=${encodeURIComponent(status.token || '')}` : '');
          const label = item.name ? `${item.name} · ${item.address || url}` : (item.address || url);
          add(url, label);
        }
      }
    }
    if (Array.isArray(status.urls)) {
      for (const u of status.urls) add(u, u);
    }
    if (status.primaryUrl) add(status.primaryUrl, status.primaryUrl);
    return out;
  }

  function pickActiveHostUrl(status) {
    const options = hostUrlOptions(status);
    if (!options.length) return status?.primaryUrl || '';
    if (selectedHostUrl && options.some((o) => o.url === selectedHostUrl)) return selectedHostUrl;
    const primary = status?.primaryUrl;
    selectedHostUrl = (primary && options.some((o) => o.url === primary)) ? primary : options[0].url;
    return selectedHostUrl;
  }

  function buildHostStatePacket() {
    return {
      showId,
      songId,
      playing: Boolean(playing),
      time: Number(current) || 0,
      rate: Number(rate) || 1,
      mode: currentMode(),
      followEnabled: Boolean(hostFollowEnabled),
      showTitle: show()?.title || '',
      songTitle: song()?.title || '',
      sentAt: Date.now()
    };
  }

  function broadcastHostStateIfNeeded(force = false) {
    if (!isHosting()) return;
    const host = desktopHost();
    if (!host?.lanBroadcastState) return;
    const next = buildHostStatePacket();
    const prev = lastBroadcastState;

    let shouldSend = force || !prev;
    if (!shouldSend) {
      if (
        prev.showId !== next.showId ||
        prev.songId !== next.songId ||
        prev.playing !== next.playing ||
        prev.rate !== next.rate ||
        prev.mode !== next.mode ||
        prev.followEnabled !== next.followEnabled
      ) {
        shouldSend = true;
      } else {
        const dtSec = Math.max(0, (next.sentAt - prev.sentAt) / 1000);
        const expectedTime = prev.playing ? prev.time + dtSec * (prev.rate || 1) : prev.time;
        if (Math.abs(next.time - expectedTime) > 0.3) {
          shouldSend = true;
        } else if (!next.playing && Math.abs(next.time - prev.time) > 0.12) {
          shouldSend = true;
        } else if (next.playing && dtSec >= 3.5) {
          shouldSend = true;
        }
      }
    }

    if (!shouldSend) return;
    lastBroadcastState = next;
    try {
      const res = host.lanBroadcastState(next);
      if (res && typeof res.catch === 'function') res.catch(() => {});
    } catch {}
  }

  function stopHostSyncLoop() {
    if (hostSyncTimer) {
      clearInterval(hostSyncTimer);
      hostSyncTimer = null;
    }
    lastBroadcastState = null;
  }

  function startHostSyncLoop() {
    stopHostSyncLoop();
    broadcastHostStateIfNeeded(true);
    hostSyncTimer = setInterval(() => broadcastHostStateIfNeeded(false), 250);
  }

  async function startHosting() {
    const host = desktopHost();
    if (!host?.lanStartRoom) {
      toast(tr('当前环境不支持作为局域网排练房主机，请使用桌面版 Stagebook。'));
      return null;
    }
    if (hostBusy) return hostStatus;
    hostBusy = true;
    try {
      if (isConnectedClient()) disconnectClient({ silent: true });
      stagedAssetRefs = new Map();
      await stagePendingMedia();
      const payload = buildShareLibraryPayload();
      const status = await host.lanStartRoom({
        libraryJson: JSON.stringify(payload),
        showTitle: show()?.title || '',
        songTitle: song()?.title || '',
        showId,
        songId,
        followEnabled: Boolean(hostFollowEnabled),
        activeDirId: activeDesktopDirId()
      });
      hostStatus = status && status.running ? status : null;
      if (hostStatus) {
        if (typeof hostStatus.followEnabled === 'boolean') hostFollowEnabled = hostStatus.followEnabled;
        pickActiveHostUrl(hostStatus);
        startHostSyncLoop();
        toast(ui`局域网排练房已开启 · 口令 ${hostStatus.token || ''}`);
      }
      renderTeamBar();
      refreshTeamModalIfOpen();
      return hostStatus;
    } catch (err) {
      toast(err?.message || tr('开启排练房失败。'));
      return null;
    } finally {
      hostBusy = false;
    }
  }

  async function pushUpdateToRoom(summary = '', options = {}) {
    const host = desktopHost();
    if (!isHosting() || !host?.lanUpdateLibrary) {
      if (!options.silent) toast(tr('尚未开启局域网排练房。'));
      return false;
    }
    if (hostBusy) return false;
    hostBusy = true;
    try {
      await stagePendingMedia();
      const payload = buildShareLibraryPayload();
      const res = await host.lanUpdateLibrary({
        libraryJson: JSON.stringify(payload),
        showTitle: show()?.title || '',
        songTitle: song()?.title || '',
        showId,
        songId,
        summary: String(summary || ''),
        activeDirId: activeDesktopDirId()
      });
      if (res && typeof res === 'object') {
        hostStatus = { ...hostStatus, ...res, running: res.running !== false };
      }
      broadcastHostStateIfNeeded(true);
      const count = Array.isArray(hostStatus?.clients) ? hostStatus.clients.length : 0;
      if (!options.silent) {
        toast(ui`已推送最新走台到排练房（${count} 人在线）。`);
      } else if (count > 0) {
        toast(ui`已自动同步最新走台给 ${count} 位在线成员。`);
      }
      renderTeamBar();
      refreshTeamModalIfOpen({ clientsOnly: true });
      return true;
    } catch (err) {
      if (!options.silent) toast(err?.message || tr('推送走台到排练房失败。'));
      return false;
    } finally {
      hostBusy = false;
    }
  }

  async function notifyLocalSaved() {
    if (!isHosting() || !hostAutoPushOnSave) return false;
    return pushUpdateToRoom('', { silent: true });
  }

  async function stopHosting() {
    const host = desktopHost();
    stopHostSyncLoop();
    stagedAssetRefs = new Map();
    const wasRunning = isHosting();
    hostStatus = null;
    selectedHostUrl = '';
    try {
      if (host?.lanStopRoom) await host.lanStopRoom();
    } catch (err) {
      toast(err?.message || tr('关闭排练房时发生错误。'));
    }
    renderTeamBar();
    refreshTeamModalIfOpen();
    if (wasRunning) toast(tr('排练房已关闭。'));
  }

  function onHostStatusEvent(status) {
    const wasRunning = isHosting();
    hostStatus = status && status.running ? status : null;
    if (!hostStatus) {
      stopHostSyncLoop();
      selectedHostUrl = '';
    } else {
      if (typeof hostStatus.followEnabled === 'boolean') hostFollowEnabled = hostStatus.followEnabled;
      pickActiveHostUrl(hostStatus);
      if (!hostSyncTimer) startHostSyncLoop();
    }
    renderTeamBar();
    if (isTeamModalOpen() && activeTeamTab === 'lan') {
      if (wasRunning === isHosting() && isHosting()) {
        updateLiveHostClientsInModal();
      } else {
        refreshTeamModalIfOpen();
      }
    }
  }

  // =========================================================================
  // 2. LAN Client (Phone / iPad / Browser / Secondary Desktop)
  // =========================================================================

  function normalizeJoinInput(rawUrl, rawToken) {
    let urlStr = String(rawUrl || '').trim();
    let token = String(rawToken || '').trim();
    if (!urlStr) return { baseUrl: '', token };
    if (!/^https?:\/\//i.test(urlStr)) urlStr = 'http://' + urlStr;
    let parsed;
    try {
      parsed = new URL(urlStr);
    } catch {
      throw new Error(tr('请输入有效的排练房地址，例如 http://192.168.1.24:47821。'));
    }
    if (!token) {
      const roomParam = parsed.searchParams.get('room') || parsed.searchParams.get('token') || '';
      if (roomParam.trim()) token = roomParam.trim();
    }
    const baseUrl = parsed.origin.replace(/\/+$/, '');
    return { baseUrl, token };
  }

  function remoteAssetURL(key) {
    if (!clientState.connected || !clientState.baseUrl || !key) return null;
    if (typeof pendingAssets !== 'undefined' && pendingAssets.has(key)) return null;
    if (!clientState.remoteMediaKeys.has(key)) return null;
    return `${clientState.baseUrl}/api/asset/${encodeAssetPath(key)}?token=${encodeURIComponent(clientState.token)}`;
  }

  function remoteAssetHandle(key) {
    const name = String(key || '').split('/').at(-1) || 'asset';
    return {
      kind: 'file',
      name,
      remoteLanKey: key,
      async getFile() {
        const url = remoteAssetURL(key);
        if (!url) return null;
        const res = await fetch(url);
        if (res.status === 404) return null;
        if (!res.ok) throw new Error(tr('无法从排练房读取媒体文件。'));
        const blob = await res.blob();
        const fallbackType = typeof assetMimeType === 'function' ? assetMimeType(key) : '';
        const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : (fallbackType || 'application/octet-stream');
        if (typeof File === 'function') return new File([blob], name, { type });
        return blob.type === type ? blob : new Blob([blob], { type });
      }
    };
  }

  function registerRemoteResources(shows) {
    const keys = new Set(libraryMediaReferences(shows).map((r) => r.key));
    clientState.remoteMediaKeys = keys;
    const nextResources = new Map();
    for (const key of keys) {
      nextResources.set(key, remoteAssetHandle(key));
    }
    resources = nextResources;
  }

  function markClientCleanState() {
    dirty = false;
    const saveEl = $('#saveState');
    if (saveEl) {
      saveEl.textContent = tr('排练房已连接');
      saveEl.classList.remove('dirty');
    }
    $$('[data-action=save]').forEach((b) => {
      b.textContent = tr('保存');
    });
  }

  async function applyRemoteLibrary(remoteLib, options = {}) {
    const preserveView = Boolean(options.preserveView);
    const checked = C.checkStructure(C.clone(remoteLib));
    const prevShowId = showId;
    const prevSongId = songId;
    const prevTime = current;
    const prevActor = focusActor;
    const prevRehearsal = rehearsal;
    const prevSinging = singing;
    const prevReminder = typeof reminderOpen !== 'undefined' ? reminderOpen : false;
    const prevAudioKey = song()?.audio ? `shows/${showId}/songs/${songId}/${song().audio.file}` : null;

    if (!preserveView) {
      if (typeof saveSongVisit === 'function') saveSongVisit();
      pause();
      if (typeof resetTransportLoop === 'function') resetTransportLoop();
    }

    lib = checked;
    rootDir = null;
    if (typeof appRootDir !== 'undefined') appRootDir = null;
    pendingAssets = new Map();
    diskSnapshots = new Map();
    registerRemoteResources(lib.shows);

    if (preserveView) {
      const keepShow = lib.shows.find((s) => s.id === prevShowId);
      const keepSong = keepShow?.songs.find((q) => q.id === prevSongId);
      if (keepShow && keepSong) {
        showId = keepShow.id;
        songId = keepSong.id;
      } else {
        restorePackageFocus(lib);
      }
      repairSelection();
      if (prevActor && song()?.castIds?.includes(prevActor)) focusActor = prevActor;
      rehearsal = prevRehearsal;
      singing = prevSinging;
      if (typeof reminderOpen !== 'undefined') reminderOpen = prevReminder;
    } else {
      restorePackageFocus(lib);
      if (options.info?.showId && lib.shows.some((s) => s.id === options.info.showId)) {
        showId = options.info.showId;
        const targetShow = show();
        if (options.info?.songId && targetShow?.songs.some((q) => q.id === options.info.songId)) {
          songId = options.info.songId;
        } else {
          songId = targetShow?.songs[0]?.id || songId;
        }
        selected = [];
        prepareHumanScene();
      }
      repairSelection();
      if (prevActor && song()?.castIds?.includes(prevActor)) focusActor = prevActor;
      beginSongVisit(focusActor);
    }

    markClientCleanState();
    clientState.pendingLibraryUpdate = false;
    clientState.showTitle = show()?.title || options.info?.showTitle || '';
    clientState.songTitle = song()?.title || options.info?.songTitle || '';

    const nextAudioKey = song()?.audio ? `shows/${showId}/songs/${songId}/${song().audio.file}` : null;
    const needAudioReload = !preserveView || prevAudioKey !== nextAudioKey || (nextAudioKey && typeof audioPlayable === 'function' && !audioPlayable());

    renderAll();
    if (needAudioReload) {
      await loadAudio();
    } else if (preserveView && prevShowId === showId && prevSongId === songId && typeof positionMusicCursor === 'function') {
      positionMusicCursor(prevTime);
    }
    renderAll();
  }

  function computeTargetTime(state) {
    const baseTime = Number(state?.time) || 0;
    if (!state?.playing) return Math.max(0, baseTime);
    const sentAt = Number(state?.sentAt);
    if (!Number.isFinite(sentAt)) return Math.max(0, baseTime);
    const rawElapsed = (Date.now() + clientState.clockOffsetMs - sentAt) / 1000;
    const elapsed = Math.abs(rawElapsed) > 10 ? 0 : Math.max(0, rawElapsed);
    return Math.max(0, baseTime + elapsed * (Number(state?.rate) || 1));
  }

  async function applyDirectorPlaybackState(state) {
    if (!state || !clientState.connected) return;
    clientState.lastDirectorState = state;
    if (typeof state.followEnabled === 'boolean') {
      clientState.hostFollowEnabled = state.followEnabled;
    }
    if (!clientState.followDirector || state.followEnabled === false) {
      renderTeamBar();
      return;
    }

    const gen = ++stateSyncGen;
    const savedActor = focusActor;
    const savedRehearsal = rehearsal;
    let switched = false;

    if (state.showId && state.showId !== showId && lib.shows.some((s) => s.id === state.showId)) {
      await switchShow(state.showId);
      if (gen !== stateSyncGen || !clientState.connected) return;
      switched = true;
    }

    if (state.songId && state.songId !== songId && show()?.songs.some((q) => q.id === state.songId)) {
      await switchSong(state.songId);
      if (gen !== stateSyncGen || !clientState.connected) return;
      switched = true;
    }

    if (switched) {
      rehearsal = savedRehearsal;
      if (savedActor && song()?.castIds?.includes(savedActor)) focusActor = savedActor;
      renderAll();
    }

    if (Number.isFinite(state.rate) && state.rate > 0 && state.rate !== rate) {
      rate = state.rate;
      if (typeof audio !== 'undefined' && audio) {
        audio.playbackRate = rate;
        audio.preservesPitch = true;
      }
      const speedEl = $('#speed');
      if (speedEl) speedEl.value = String(rate);
    }

    if (typeof singleStepEnd !== 'undefined') singleStepEnd = null;
    const targetTime = computeTargetTime(state);

    if (!state.playing) {
      if (playing) pause();
      if (Math.abs(current - targetTime) > 0.08) seek(targetTime);
      clientState.autoplayBlocked = false;
      renderTeamBar();
      return;
    }

    if (Math.abs(current - targetTime) > 0.45) {
      seek(targetTime);
    }

    if (!playing) {
      // Default to silent visual sync during live rehearsal follow so multiple phones never echo against studio PA speakers
      if (!clientState.syncAudio) {
        clientState.autoplayBlocked = false;
        try {
          await play(true, true);
        } catch {}
      } else {
        let audioFailed = false;
        try {
          await play(true, false);
        } catch {
          audioFailed = true;
        }
        if (gen !== stateSyncGen || !clientState.connected) return;

        if (!playing) {
          const hasAudio = typeof audioPlayable === 'function' ? audioPlayable() : Boolean(song()?.audio);
          if (hasAudio || audioFailed) {
            clientState.autoplayBlocked = true;
          }
          try {
            await play(true, true);
          } catch {}
        } else {
          clientState.autoplayBlocked = false;
        }
      }
    }
    renderTeamBar();
  }

  async function unlockClientAudio() {
    if (!clientState.connected) return;
    clientState.autoplayBlocked = false;
    const state = clientState.lastDirectorState;
    if (playing) pause();
    if (state) {
      const targetTime = computeTargetTime(state);
      seek(targetTime);
    }
    try {
      await play(true, false);
      if (!playing) {
        clientState.autoplayBlocked = true;
        await play(true, true);
      }
    } catch {
      clientState.autoplayBlocked = true;
      try { await play(true, true); } catch {}
    }
    renderTeamBar();
    refreshTeamModalIfOpen();
  }

  function syncClientMeta(force = false) {
    if (!clientState.connected || !clientState.baseUrl) return;
    const payload = {
      clientId: clientState.clientId,
      name: currentClientName(),
      role: currentClientRole(),
      actorId: typeof focusActor !== 'undefined' ? (focusActor || '') : '',
      mode: currentMode()
    };
    const sig = JSON.stringify(payload);
    if (!force && sig === lastSentMetaSig) return;
    lastSentMetaSig = sig;
    try {
      fetch(`${clientState.baseUrl}/api/client-meta?token=${encodeURIComponent(clientState.token)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: sig
      }).catch(() => {});
    } catch {}
  }

  async function pullLatestLibrary(options = {}) {
    if (!clientState.connected || !clientState.baseUrl) return false;
    if (clientBusy) return false;
    clientBusy = true;
    try {
      const res = await fetch(`${clientState.baseUrl}/api/library?token=${encodeURIComponent(clientState.token)}`);
      if (!res.ok) throw new Error(tr('拉取最新走台失败，请检查排练房连接。'));
      const remoteLib = await res.json();
      await applyRemoteLibrary(remoteLib, { preserveView: options.preserveView !== false });
      if (options.showToast !== false) {
        toast(tr('导演已推送新版走台。'));
      }
      renderTeamBar();
      refreshTeamModalIfOpen();
      return true;
    } catch (err) {
      toast(err?.message || tr('同步最新走台失败。'));
      return false;
    } finally {
      clientBusy = false;
    }
  }

  async function syncPendingLibraryUpdate() {
    if (!clientState.connected) return false;
    if (dirty && !await confirmAction(tr('同步导演推送的新版走台会覆盖本地未保存修改。继续？'))) {
      return false;
    }
    return pullLatestLibrary({ preserveView: true, showToast: true });
  }

  function handleRoomClosed() {
    if (clientState.es) {
      try { clientState.es.close(); } catch {}
      clientState.es = null;
    }
    clientState.connected = false;
    clientState.reconnecting = false;
    clientState.autoplayBlocked = false;
    clientState.pendingLibraryUpdate = false;
    renderTeamBar();
    refreshTeamModalIfOpen();
    toast(tr('排练房已关闭。'));
  }

  function openClientEventStream() {
    if (clientState.es) {
      try { clientState.es.close(); } catch {}
      clientState.es = null;
    }
    if (typeof EventSource === 'undefined') return;
    const qs = new URLSearchParams({
      token: clientState.token,
      clientId: clientState.clientId,
      name: currentClientName(),
      role: currentClientRole()
    });
    const es = new EventSource(`${clientState.baseUrl}/api/events?${qs.toString()}`);
    clientState.es = es;

    es.addEventListener('open', () => {
      if (clientState.es !== es) return;
      clientState.reconnecting = false;
      renderTeamBar();
      syncClientMeta(true);
    });

    es.addEventListener('state', (ev) => {
      if (clientState.es !== es || !clientState.connected) return;
      try {
        const state = JSON.parse(ev.data);
        void applyDirectorPlaybackState(state);
      } catch {}
    });

    es.addEventListener('library', (ev) => {
      if (clientState.es !== es || !clientState.connected) return;
      try {
        const data = JSON.parse(ev.data || '{}');
        if (data.rev) clientState.rev = data.rev;
      } catch {}
      if (!dirty) {
        void pullLatestLibrary({ preserveView: true, showToast: true });
      } else {
        clientState.pendingLibraryUpdate = true;
        renderTeamBar();
        refreshTeamModalIfOpen();
        toast(tr('导演已推送新版走台，点击顶部横幅即可同步。'));
      }
    });

    es.addEventListener('closed', () => {
      if (clientState.es !== es) return;
      handleRoomClosed();
    });

    es.addEventListener('error', () => {
      if (clientState.es !== es || !clientState.connected) return;
      clientState.reconnecting = true;
      renderTeamBar();
    });
  }

  async function joinRoom(baseUrl, token, options = {}) {
    const normalized = normalizeJoinInput(baseUrl, token);
    if (!normalized.baseUrl) {
      toast(tr('请输入排练房地址。'));
      return false;
    }
    if (!normalized.token) {
      toast(tr('请输入 4 位房间口令。'));
      return false;
    }
    if (clientBusy) return false;
    if (!options.auto && dirty) {
      const ok = await confirmAction(tr('当前有未保存修改，加入排练房会替换当前工作区。继续？'));
      if (!ok) return false;
    }

    clientBusy = true;
    try {
      if (isHosting()) await stopHosting();

      const t0 = Date.now();
      const infoRes = await fetch(`${normalized.baseUrl}/api/info?token=${encodeURIComponent(normalized.token)}`);
      if (infoRes.status === 401 || infoRes.status === 403) {
        throw new Error(tr('房间口令不正确，请核对导演屏幕上的 4 位口令。'));
      }
      if (!infoRes.ok) {
        throw new Error(tr('无法连接排练房，请确认在同一 Wi-Fi 并核对地址。'));
      }
      const info = await infoRes.json();
      const t1 = Date.now();
      if (Number.isFinite(info?.serverTime)) {
        clientState.clockOffsetMs = info.serverTime - Math.round((t0 + t1) / 2);
      } else {
        clientState.clockOffsetMs = 0;
      }

      const libRes = await fetch(`${normalized.baseUrl}/api/library?token=${encodeURIComponent(normalized.token)}`);
      if (!libRes.ok) {
        throw new Error(tr('排练房走台数据读取失败。'));
      }
      const remoteLib = await libRes.json();

      // Establish connection metadata before applyRemoteLibrary so audio.js / remoteAssetURL work immediately
      clientState.connected = true;
      clientState.baseUrl = normalized.baseUrl;
      clientState.token = normalized.token;
      clientState.rev = info?.rev || 1;
      clientState.followDirector = options.followDirector !== undefined ? Boolean(options.followDirector) : true;
      clientState.hostFollowEnabled = info?.followEnabled !== false;
      clientState.pendingLibraryUpdate = false;
      clientState.autoplayBlocked = false;
      clientState.reconnecting = false;
      clientState.lastDirectorState = info?.state || null;
      lastSentMetaSig = '';

      await applyRemoteLibrary(remoteLib, { preserveView: false, info });
      const savedStation = loadStationPref(showId);
      if (options.auto) {
        if (savedStation) {
          applyClientStation(savedStation, { save: false });
        } else {
          // Enter clean read-only Walkthrough immediately so cast never accidentally edits blocking on their phone
          applyClientStation({ kind: 'browse' }, { save: false });
        }
      }
      openClientEventStream();
      syncClientMeta(true);

      if (info?.state) {
        void applyDirectorPlaybackState(info.state);
      }

      renderTeamBar();
      if (options.auto && !savedStation && !options.skipRolePicker) {
        showClientStationPicker();
      } else if (!options.auto && isTeamModalOpen()) {
        refreshTeamModalIfOpen();
      }
      toast(ui`已加入排练房：${show()?.title || info?.showTitle || tr('当前演出')}`);
      return true;
    } catch (err) {
      if (clientState.connected && !clientState.es) {
        clientState.connected = false;
        clientState.baseUrl = '';
        clientState.token = '';
        clientState.remoteMediaKeys = new Set();
      }
      toast(err?.message || tr('加入排练房失败。'));
      renderTeamBar();
      return false;
    } finally {
      clientBusy = false;
    }
  }

  async function saveConnectedRoomOffline() {
    if (!isConnectedClient()) {
      toast(tr('当前未连接到排练房。'));
      return false;
    }
    if (typeof StagebookStorage === 'undefined') {
      toast(tr('当前环境不支持本地应用储存。'));
      return false;
    }
    if (savingOffline) return false;
    savingOffline = true;
    toast(tr('正在离线下载排练素材并保存到本机…'));
    try {
      const activeShow = show();
      const refs = activeShow ? libraryMediaReferences([activeShow]) : [];
      const seen = new Set();
      let failed = 0;
      for (const ref of refs) {
        if (seen.has(ref.key)) continue;
        seen.add(ref.key);
        if (pendingAssets.has(ref.key)) continue;
        const url = remoteAssetURL(ref.key);
        if (!url) continue;
        try {
          const res = await fetch(url);
          if (!res.ok) {
            failed++;
            continue;
          }
          const blob = await res.blob();
          const fallbackType = typeof assetMimeType === 'function' ? assetMimeType(ref.key) : '';
          const type = blob.type && blob.type !== 'application/octet-stream' ? blob.type : (fallbackType || 'application/octet-stream');
          const file = typeof File === 'function'
            ? new File([blob], ref.key.split('/').at(-1) || 'asset', { type })
            : (blob.type === type ? blob : new Blob([blob], { type }));
          pendingAssets.set(ref.key, file);
        } catch {
          failed++;
        }
      }

      if (StagebookStorage.isDesktopManaged && StagebookStorage.isDesktopManaged()) {
        await StagebookStorage.saveToManagedStorage();
      } else {
        await StagebookStorage.saveToBrowserStorage({ silent: true });
      }
      toast(failed
        ? tr('走台已离线保存到本机，部分媒体文件下载未完成。')
        : tr('已离线保存到本机应用储存，离开排练厅后也能继续练习。'));
      return true;
    } catch (err) {
      toast(err?.message || tr('离线保存失败。'));
      return false;
    } finally {
      savingOffline = false;
    }
  }

  function disconnectClient(options = {}) {
    if (clientState.es) {
      try { clientState.es.close(); } catch {}
      clientState.es = null;
    }
    const wasConnected = clientState.connected;
    clientState.connected = false;
    clientState.baseUrl = '';
    clientState.token = '';
    clientState.rev = 0;
    clientState.pendingLibraryUpdate = false;
    clientState.autoplayBlocked = false;
    clientState.reconnecting = false;
    clientState.lastDirectorState = null;
    clientState.remoteMediaKeys = new Set();
    lastSentMetaSig = '';

    if (typeof resources !== 'undefined' && resources instanceof Map) {
      for (const [k, handle] of [...resources.entries()]) {
        if (handle && handle.remoteLanKey) resources.delete(k);
      }
    }

    renderTeamBar();
    refreshTeamModalIfOpen();
    if (wasConnected && !options.silent) {
      toast(tr('已断开排练房连接。'));
    }
  }

  async function initOnBoot() {
    if (booted) return false;
    booted = true;
    injectTeamStyles();

    if (typeof location !== 'undefined' && (location.protocol === 'http:' || location.protocol === 'https:')) {
      try {
        const roomCode = new URLSearchParams(location.search).get('room');
        if (roomCode && roomCode.trim()) {
          return await joinRoom(location.origin, roomCode.trim(), { auto: true });
        }
      } catch {}
    }

    const host = desktopHost();
    if (host?.lanGetStatus) {
      try {
        const status = await host.lanGetStatus();
        if (status?.running) onHostStatusEvent(status);
      } catch {}
    }

    renderTeamBar();
    return false;
  }

  function applyClientStation(pref, options = {}) {
    if (!pref) return;
    if (options.save !== false && showId) saveStationPref(showId, pref);
    if (pref.kind === 'lighting') {
      if (typeof singing !== 'undefined' && singing && typeof exitSinging === 'function') exitSinging();
      if (typeof songVideoOpen !== 'undefined' && songVideoOpen && typeof leaveSongVideo === 'function') leaveSongVideo();
      if (typeof openReminder === 'function') openReminder();
    } else if (pref.kind === 'sing') {
      if (typeof reminderOpen !== 'undefined' && reminderOpen && typeof leaveReminder === 'function') leaveReminder();
      if (typeof songVideoOpen !== 'undefined' && songVideoOpen && typeof leaveSongVideo === 'function') leaveSongVideo();
      if (typeof enterSinging === 'function') enterSinging();
    } else {
      if (typeof reminderOpen !== 'undefined' && reminderOpen && typeof leaveReminder === 'function') leaveReminder();
      if (typeof singing !== 'undefined' && singing && typeof exitSinging === 'function') exitSinging();
      if (typeof songVideoOpen !== 'undefined' && songVideoOpen && typeof leaveSongVideo === 'function') leaveSongVideo();
      rehearsal = true;
      stagePhase = 'live';
      tool = 'select';
      if (pref.kind === 'actor' && pref.actorId && song()?.castIds?.includes(pref.actorId)) {
        focusActor = pref.actorId;
      } else if (song()?.castIds?.length && !song().castIds.includes(focusActor)) {
        focusActor = song().castIds[0];
      }
      if (focusActor && typeof syncCastRoleToSinging === 'function') syncCastRoleToSinging(focusActor);
      renderAll();
    }
    syncClientMeta(true);
    renderTeamBar();
  }

  function showClientStationPicker() {
    if (typeof modal !== 'function') return;
    injectTeamStyles();
    const q = song();
    const cast = (q?.castIds || []).map((id) => entity(id)).filter(Boolean);
    const castButtons = cast.map((en) => {
      const color = typeof safeColor === 'function' ? safeColor(en.color) : '#d4a84b';
      const label = en.label || (en.name || '?').slice(0, 2);
      return `<button type="button" class="team-station-actor${en.id === focusActor ? ' selected' : ''}" data-station-actor="${esc(en.id)}"><span class="team-station-dot" style="background:${color}" aria-hidden="true">${esc(label)}</span><span>${esc(en.name)}</span></button>`;
    }).join('');
    modal(tr('选择我在本场的身份'), `<div id="teamStationModal" class="team-modal">
      <p class="muted" style="margin:0">${esc(tr('选一次你的角色或岗位，舞台会只高亮你的走位和提示，且不会误改导演走台。'))}</p>
      ${cast.length ? `<div class="team-station-grid">${castButtons}</div>` : ''}
      <div class="team-station-crew">
        <button type="button" id="teamStationLighting">${esc(tr('灯光台（进灯光提示）'))}</button>
        <button type="button" id="teamStationSing">${esc(tr('练歌（大字歌词）'))}</button>
      </div>
      <p class="footer-note" style="margin:0">${esc(tr('排练厅联排时默认静音跟排，避免多台手机外放回声；戴耳机可在详情里开启本机伴奏。'))}</p>
      <div class="dialogactions"><button type="button" id="teamStationSkip">${esc(tr('先直接看走台'))}</button></div>
    </div>`);

    $$('[data-station-actor]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const actorId = btn.dataset.stationActor;
        closeModal();
        applyClientStation({ kind: 'actor', actorId }, { save: true });
      });
    });
    $('#teamStationLighting')?.addEventListener('click', () => {
      closeModal();
      applyClientStation({ kind: 'lighting' }, { save: true });
    });
    $('#teamStationSing')?.addEventListener('click', () => {
      closeModal();
      applyClientStation({ kind: 'sing' }, { save: true });
    });
    $('#teamStationSkip')?.addEventListener('click', () => {
      closeModal();
      applyClientStation({ kind: 'browse' }, { save: true });
    });
  }

  function updateTeamTopButton() {
    const btn = typeof document !== 'undefined' ? $('#teamTopButton') : null;
    if (!btn) return;
    const showBtn = isHostSupported() || isHosting() || isConnectedClient();
    btn.classList.toggle('hidden', !showBtn);
    if (!showBtn) return;
    const autoSaveCalm = Boolean(typeof StagebookStorage !== 'undefined' && StagebookStorage.isConnectedToManagedStorage?.() && StagebookStorage.isAutoSaveEnabled?.());
    btn.classList.toggle('gold', (isHostSupported() && autoSaveCalm) || isHosting());
    btn.classList.toggle('live', isHosting() || isConnectedClient());
    if (isHosting()) {
      const count = Array.isArray(hostStatus?.clients) ? hostStatus.clients.length : 0;
      btn.textContent = count > 0 ? ui`排练房 · ${count}` : tr('排练房');
      btn.title = ui`排练房运行中 · 口令 ${hostStatus.token || ''} · ${count} 人在线`;
    } else if (isConnectedClient()) {
      btn.textContent = tr('排练房');
      btn.title = tr('已连接排练房');
    } else {
      btn.textContent = tr('排练房');
      btn.title = tr('团队同步与排练房');
    }
  }

  // =========================================================================
  // 3. Live Status Bar (#teamSyncBar)
  // =========================================================================

  function renderTeamBar() {
    updateTeamTopButton();
    if (isConnectedClient()) syncClientMeta(false);
    const bar = typeof document !== 'undefined' ? $('#teamSyncBar') : null;
    if (!bar) return;

    injectTeamStyles();

    if (isHosting()) {
      const clients = Array.isArray(hostStatus?.clients) ? hostStatus.clients : [];
      bar.classList.remove('hidden');
      bar.innerHTML =
        `<span class="team-sync-dot" aria-hidden="true"></span>` +
        `<span class="team-sync-summary">${esc(ui`排练房运行中 · 口令 ${hostStatus.token || ''} · ${clients.length} 人在线`)}</span>` +
        `<span class="spacer"></span>` +
        `<span class="team-sync-actions">` +
        `<button id="teamBarPush" class="gold">${esc(tr('推送更新'))}</button>` +
        `<button id="teamBarManage">${esc(tr('二维码 / 管理'))}</button>` +
        `<button id="teamBarStop" class="danger">${esc(tr('关闭'))}</button>` +
        `</span>`;

      $('#teamBarPush')?.addEventListener('click', () => { void pushUpdateToRoom(); });
      $('#teamBarManage')?.addEventListener('click', () => { void teamSyncDialog('lan'); });
      $('#teamBarStop')?.addEventListener('click', async () => {
        const count = Array.isArray(hostStatus?.clients) ? hostStatus.clients.length : 0;
        if (count > 0 && !await confirmAction(ui`当前还有 ${count} 位成员在线，确定关闭排练房？`)) return;
        await stopHosting();
      });
      return;
    }

    if (isConnectedClient()) {
      bar.classList.remove('hidden');
      const followLabel = clientState.followDirector
        ? (clientState.syncAudio ? tr('跟随导演中') : tr('静音跟排中'))
        : tr('自由查看中');
      const statusText = clientState.reconnecting
        ? tr('排练房重连中…')
        : ui`已连入排练房 · ${followLabel}`;
      bar.innerHTML =
        `<span class="team-sync-dot${clientState.reconnecting ? ' warn' : ''}" aria-hidden="true"></span>` +
        `<span class="team-sync-summary">${esc(statusText)}</span>` +
        `<span class="spacer"></span>` +
        `<span class="team-sync-actions">` +
        (clientState.autoplayBlocked ? `<button id="teamBarUnlockAudio" class="gold">${esc(tr('点击解锁音频'))}</button>` : '') +
        (clientState.pendingLibraryUpdate ? `<button id="teamBarSyncUpdate" class="gold">${esc(tr('有新版走台 · 点击同步'))}</button>` : '') +
        `<button id="teamBarStation">${esc(tr('切换身份'))}</button>` +
        `<button id="teamBarToggleFollow">${esc(clientState.followDirector ? tr('暂停跟随') : tr('跟随导演'))}</button>` +
        `<button id="teamBarSaveOffline">${esc(tr('离线保存'))}</button>` +
        `<button id="teamBarDetails">${esc(tr('详情'))}</button>` +
        `</span>`;

      $('#teamBarUnlockAudio')?.addEventListener('click', () => { void unlockClientAudio(); });
      $('#teamBarSyncUpdate')?.addEventListener('click', () => { void syncPendingLibraryUpdate(); });
      $('#teamBarStation')?.addEventListener('click', () => { showClientStationPicker(); });
      $('#teamBarToggleFollow')?.addEventListener('click', () => {
        clientState.followDirector = !clientState.followDirector;
        renderTeamBar();
        if (clientState.followDirector && clientState.lastDirectorState) {
          void applyDirectorPlaybackState(clientState.lastDirectorState);
        }
        refreshTeamModalIfOpen();
      });
      $('#teamBarSaveOffline')?.addEventListener('click', () => { void saveConnectedRoomOffline(); });
      $('#teamBarDetails')?.addEventListener('click', () => { void teamSyncDialog('lan'); });
      return;
    }

    bar.classList.add('hidden');
    bar.innerHTML = '';
  }

  // =========================================================================
  // 4. Unified Team Sync Modal (LAN Rehearsal Room + Git / Cloud Sync)
  // =========================================================================

  function renderClientListHTML(clients) {
    if (!clients.length) {
      return `<p class="muted" style="margin:0">${esc(tr('让演员或灯光师连接同一 Wi-Fi，用手机相机扫描上方二维码即可加入。'))}</p>`;
    }
    return clients.map((c) => {
      const name = c?.name || tr('排练成员');
      const role = c?.role || tr('成员');
      const extra = c?.ip ? `<small>${esc(c.ip)}</small>` : '';
      return `<div class="team-client-row"><div><strong>${esc(name)}</strong> ${extra}</div><span class="storage-pill">${esc(role)}</span></div>`;
    }).join('');
  }

  function updateLiveHostClientsInModal() {
    if (!isTeamModalOpen() || !isHosting()) return;
    const clients = Array.isArray(hostStatus?.clients) ? hostStatus.clients : [];
    const pill = $('#teamHostOnlinePill');
    if (pill) pill.textContent = ui`${clients.length} 人在线`;
    const heading = $('#teamHostClientsHeading');
    if (heading) heading.textContent = ui`在线成员 · ${clients.length}`;
    const list = $('#teamHostClients');
    if (list) list.innerHTML = renderClientListHTML(clients);
  }

  function renderQrMarkup(url) {
    if (!url) return `<p class="muted" style="margin:0">${esc(tr('暂无可用局域网地址'))}</p>`;
    if (typeof StagebookQR === 'undefined' || !StagebookQR.toSVG) {
      return `<p class="muted" style="margin:0">${esc(tr('二维码模块未就绪'))}</p>`;
    }
    try {
      return StagebookQR.toSVG(url, 196);
    } catch {
      return `<p class="muted" style="margin:0;max-width:196px">${esc(tr('地址较长，请直接复制下方链接分享给成员。'))}</p>`;
    }
  }

  function joinFormHTML(compact = false) {
    const defaultName = savedClientName();
    return `<form id="teamJoinForm" class="stack">
      <div class="${compact ? 'stack' : 'two'}">
        <label class="field"><span>${esc(tr('排练房地址'))}</span><input id="teamJoinUrl" type="text" autocomplete="off" placeholder="http://192.168.1.24:47821"></label>
        <label class="field"><span>${esc(tr('4 位房间口令'))}</span><input id="teamJoinToken" type="text" inputmode="numeric" autocomplete="off" maxlength="16" placeholder="4829"></label>
      </div>
      <label class="field"><span>${esc(tr('我的名字或岗位（可选）'))}</span><input id="teamJoinName" type="text" maxlength="40" value="${esc(defaultName)}" placeholder="${esc(tr('例如：A 组女主角 / 灯光'))}"></label>
      <button type="submit" id="teamJoinSubmit" class="gold full">${esc(tr('加入排练房'))}</button>
    </form>`;
  }

  function connectedClientCardHTML() {
    return `<section class="team-card">
      <div class="team-card-head">
        <h3>${esc(tr('已连接排练房'))}</h3>
        <span class="storage-pill ok">${esc(clientState.reconnecting ? tr('重连中…') : tr('已连接'))}</span>
      </div>
      <code class="storage-path">${esc(clientState.baseUrl)} · ${esc(tr('口令'))} ${esc(clientState.token)}</code>
      <label class="smallcheck"><input type="checkbox" id="teamClientFollow" ${clientState.followDirector ? 'checked' : ''}>${esc(tr('跟随导演播放与切歌'))}</label>
      <label class="smallcheck"><input type="checkbox" id="teamClientSyncAudio" ${clientState.syncAudio ? 'checked' : ''}>${esc(tr('跟随时本机出声（仅戴耳机时开启）'))}</label>
      ${clientState.autoplayBlocked ? `<button id="teamClientUnlockAudio" class="gold full">${esc(tr('点击解锁音频播放'))}</button>` : ''}
      <div class="row wrap">
        <button id="teamClientStation">${esc(tr('切换身份'))}</button>
        <button id="teamClientSync" class="${clientState.pendingLibraryUpdate ? 'gold' : ''}">${esc(tr('同步最新走台'))}</button>
        <button id="teamClientSaveOffline">${esc(tr('离线保存到本机'))}</button>
        <button id="teamClientDisconnect" class="danger">${esc(tr('断开连接'))}</button>
      </div>
    </section>`;
  }

  function renderLanTabHTML() {
    if (isHostSupported()) {
      const hostBlock = isHosting()
        ? (() => {
          const clients = Array.isArray(hostStatus.clients) ? hostStatus.clients : [];
          const urls = hostUrlOptions(hostStatus);
          const activeUrl = pickActiveHostUrl(hostStatus);
          const urlControl = urls.length > 1
            ? `<select id="teamHostUrlSelect" aria-label="${esc(tr('选择局域网地址'))}">${urls.map((o) => `<option value="${esc(o.url)}" ${o.url === activeUrl ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
            : `<code class="storage-path">${esc(activeUrl || tr('本机地址'))}</code>`;
          return `<section class="team-card">
            <div class="team-card-head">
              <h3>${esc(tr('排练房运行中'))} <span id="teamHostOnlinePill" class="storage-pill ok">${esc(ui`${clients.length} 人在线`)}</span></h3>
              <button id="teamStopHost" class="tiny danger">${esc(tr('关闭排练房'))}</button>
            </div>
            <div class="team-qr-layout">
              <div id="teamQrBox" class="team-qr-box">${renderQrMarkup(activeUrl)}</div>
              <div class="team-qr-meta">
                <div class="team-code-box">
                  <span class="team-code-label">${esc(tr('房间口令'))}</span>
                  <strong class="team-code-value">${esc(hostStatus.token || '----')}</strong>
                </div>
                <div class="team-url-row">
                  ${urlControl}
                  <button id="teamCopyUrl" class="tiny">${esc(tr('复制链接'))}</button>
                </div>
                <label class="smallcheck"><input type="checkbox" id="teamHostFollow" ${hostFollowEnabled ? 'checked' : ''}>${esc(tr('同步播放头与曲目'))}</label>
                <label class="smallcheck"><input type="checkbox" id="teamHostAutoPush" ${hostAutoPushOnSave ? 'checked' : ''}>${esc(tr('保存时自动同步给全员'))}</label>
                <button id="teamHostPush" class="gold full">${esc(tr('推送当前修改给全员'))}</button>
              </div>
            </div>
          </section>
          <section class="team-card">
            <div class="team-card-head"><h3 id="teamHostClientsHeading">${esc(ui`在线成员 · ${clients.length}`)}</h3></div>
            <div id="teamHostClients" class="team-clients">${renderClientListHTML(clients)}</div>
          </section>`;
        })()
        : `<section class="team-card">
            <div class="team-card-head"><h3>${esc(tr('排练厅局域网直连'))}</h3><span class="storage-pill">${esc(tr('未开启'))}</span></div>
            <p class="muted" style="margin:0">${esc(tr('在排练厅同一 Wi-Fi 下开启排练房，演员、音乐总监和灯光师扫码即可在手机或平板上同步查看走台、歌词与播放进度。'))}</p>
            <button id="teamStartHost" class="gold full">${esc(tr('开启局域网排练房'))}</button>
            <p class="footer-note" style="margin:0">${esc(tr('无需互联网或账号，数据仅在当前局域网内传输。'))}</p>
          </section>`;

      const joinBlock = isConnectedClient()
        ? connectedClientCardHTML()
        : `<details class="advanced-details"><summary>${esc(tr('加入其他导演的排练房'))}</summary><div style="margin-top:10px">${joinFormHTML(true)}</div></details>`;

      return hostBlock + joinBlock;
    }

    // Browser / Mobile client view
    if (isConnectedClient()) {
      return connectedClientCardHTML();
    }
    return `<section class="team-card">
      <div class="team-card-head"><h3>${esc(tr('加入局域网排练房'))}</h3></div>
      <p class="muted" style="margin:0">${esc(tr('让导演在桌面版 Stagebook 中开启「局域网排练房」，用手机相机扫描屏幕上的二维码即可直接加入；也可以在下方手动输入地址和 4 位口令。'))}</p>
      ${joinFormHTML(false)}
    </section>`;
  }

  function formatLastCommit(lc) {
    if (!lc) return '';
    if (typeof lc === 'string') return lc;
    const parts = [];
    if (lc.hash) parts.push(String(lc.hash).slice(0, 7));
    if (lc.subject) parts.push(String(lc.subject));
    if (lc.date) {
      try {
        const d = new Date(lc.date);
        if (!Number.isNaN(d.getTime())) parts.push(d.toLocaleString(typeof StageI18n !== 'undefined' ? StageI18n.language : undefined));
      } catch {}
    }
    return parts.join(' · ');
  }

  function renderGitTabHTML(gitStatus, gitError) {
    const hasGitBridge = Boolean(desktopHost()?.gitSyncStatus);
    let gitSection = '';

    if (!hasGitBridge) {
      gitSection = `<section class="team-card">
        <div class="team-card-head"><h3>${esc(tr('Git / GitHub 团队仓库'))}</h3><span class="storage-pill">${esc(tr('桌面版功能'))}</span></div>
        <p class="muted" style="margin:0">${esc(tr('桌面版 Stagebook 支持一键绑定 Git / GitHub 仓库进行团队版本协作；在浏览器中可使用文件夹同步或导出 ZIP 分享。'))}</p>
      </section>`;
    } else if (gitError) {
      gitSection = `<section class="team-card">
        <div class="team-card-head"><h3>${esc(tr('Git / GitHub 团队仓库'))}</h3><button id="teamGitRefresh" class="tiny">${esc(tr('刷新状态'))}</button></div>
        <p class="team-error">${esc(gitError)}</p>
      </section>`;
    } else if (!gitStatus) {
      gitSection = `<section class="team-card">
        <div class="team-card-head"><h3>${esc(tr('Git / GitHub 团队仓库'))}</h3></div>
        <p class="muted" style="margin:0">${esc(tr('正在检查 Git 仓库状态…'))}</p>
      </section>`;
    } else if (!gitStatus.gitAvailable) {
      gitSection = `<section class="team-card">
        <div class="team-card-head"><h3>${esc(tr('Git / GitHub 团队仓库'))}</h3><span class="storage-pill">${esc(tr('未安装 Git'))}</span></div>
        <p class="muted" style="margin:0">${esc(tr('未检测到系统 Git，请先安装 Xcode Command Line Tools 或 Git 后重试。'))}</p>
        ${gitStatus.error ? `<p class="team-error">${esc(gitStatus.error)}</p>` : ''}
        <button id="teamGitRefresh">${esc(tr('重新检测'))}</button>
      </section>`;
    } else if (!gitStatus.isRepo) {
      gitSection = `<section class="team-card">
        <div class="team-card-head"><h3>${esc(tr('Git / GitHub 团队仓库'))}</h3><span class="storage-pill">${esc(tr('未绑定'))}</span></div>
        <p class="muted" style="margin:0">${esc(tr('绑定后会在当前应用储存目录初始化 Git 仓库，方便导演、舞美与灯光团队同步文本走台数据。'))}</p>
        <form id="teamGitInitForm" class="stack">
          <label class="field"><span>${esc(tr('远程仓库地址'))}</span><input id="teamGitRemote" type="text" autocomplete="off" placeholder="https://github.com/your-troupe/show-blocking.git"></label>
          <label class="field"><span>${esc(tr('分支名称'))}</span><input id="teamGitBranch" type="text" autocomplete="off" value="main"></label>
          <button type="submit" id="teamGitInitBtn" class="gold full">${esc(tr('绑定 GitHub / Git 仓库'))}</button>
        </form>
      </section>`;
    } else {
      const dirtyCount = Number(gitStatus.dirtyCount) || 0;
      const ahead = Number(gitStatus.ahead) || 0;
      const behind = Number(gitStatus.behind) || 0;
      const lastCommitText = formatLastCommit(gitStatus.lastCommit);
      gitSection = `<section class="team-card">
        <div class="team-card-head">
          <h3>${esc(tr('Git / GitHub 团队仓库'))} <span class="storage-pill ok">${esc(gitStatus.branch || 'main')}</span></h3>
          <button id="teamGitRefresh" class="tiny">${esc(tr('刷新状态'))}</button>
        </div>
        <div class="team-git-meta">
          <div class="team-git-kv"><span>${esc(tr('远程仓库'))}</span><code>${esc(gitStatus.remoteUrl || tr('未设置远程仓库'))}</code></div>
          <div class="team-git-kv"><span>${esc(tr('工作区改动'))}</span><strong>${esc(ui`${dirtyCount} 处未提交改动`)}</strong></div>
          <div class="team-git-kv"><span>${esc(tr('同步进度'))}</span><span>${esc(ui`领先 ${ahead} · 落后 ${behind}`)}</span></div>
          ${lastCommitText ? `<div class="team-git-kv"><span>${esc(tr('最近提交'))}</span><span>${esc(lastCommitText)}</span></div>` : ''}
        </div>
        ${gitStatus.error ? `<p class="team-error">${esc(gitStatus.error)}</p>` : ''}
        <label class="field"><span>${esc(tr('提交说明（可选）'))}</span><input id="teamGitMessage" type="text" maxlength="200" placeholder="${esc(tr('例如：调整第二幕站位与歌词'))}"></label>
        <div class="row wrap">
          <button id="teamGitPull">${esc(tr('拉取团队更新 (Pull)'))}</button>
          <button id="teamGitPush" class="gold">${esc(tr('推送我的改动 (Push)'))}</button>
        </div>
      </section>`;
    }

    const shareSection = `<section class="team-card">
      <div class="team-card-head"><h3>${esc(tr('打包发给剧团成员'))}</h3></div>
      <p class="muted" style="margin:0">${esc(tr('导出最新版排练包（含走台、伴奏、歌词与排练视频），发到微信群或隔空投送，演员手机电脑点开即看。'))}</p>
      <button id="teamExportShare" class="gold">${esc(tr('发给演员（导出新版排练包）'))}</button>
    </section>`;

    const cloudSection = `<section class="team-card">
      <div class="team-card-head"><h3>${esc(tr('iCloud Drive / OneDrive / Dropbox 共享文件夹同步'))}</h3></div>
      <p class="muted" style="margin:0">${esc(tr('把 Stagebook 应用储存位置设置到团队共享的云盘文件夹，即可通过系统云盘自动在多台电脑间同步演出资料。'))}</p>
      <button id="teamOpenStorage">${esc(tr('去设置共享储存位置'))}</button>
    </section>`;

    const advancedGit = `<details class="advanced-details" id="teamGitAdvanced" ${gitStatus?.isRepo ? 'open' : ''}>
      <summary>${esc(tr('高级：Git / GitHub 仓库同步（适合懂代码的团队）'))}</summary>
      <div style="margin-top:10px">${gitSection}</div>
    </details>`;

    return shareSection + cloudSection + advancedGit;
  }

  function bindTeamModalEvents() {
    $$('[data-team-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextTab = btn.dataset.teamTab === 'git' ? 'git' : 'lan';
        if (nextTab === activeTeamTab) return;
        activeTeamTab = nextTab;
        void teamSyncDialog(activeTeamTab);
      });
    });

    // Host controls
    $('#teamStartHost')?.addEventListener('click', async () => {
      await startHosting();
    });
    $('#teamStopHost')?.addEventListener('click', async () => {
      const count = Array.isArray(hostStatus?.clients) ? hostStatus.clients.length : 0;
      if (count > 0 && !await confirmAction(ui`当前还有 ${count} 位成员在线，确定关闭排练房？`)) return;
      await stopHosting();
    });
    $('#teamHostPush')?.addEventListener('click', async () => {
      await pushUpdateToRoom();
    });
    $('#teamHostFollow')?.addEventListener('change', (ev) => {
      hostFollowEnabled = Boolean(ev.target.checked);
      broadcastHostStateIfNeeded(true);
    });
    $('#teamHostAutoPush')?.addEventListener('change', (ev) => {
      hostAutoPushOnSave = Boolean(ev.target.checked);
      saveBoolPref(AUTO_PUSH_KEY, hostAutoPushOnSave);
    });
    $('#teamHostUrlSelect')?.addEventListener('change', (ev) => {
      selectedHostUrl = ev.target.value;
      const qrBox = $('#teamQrBox');
      if (qrBox) qrBox.innerHTML = renderQrMarkup(selectedHostUrl);
    });
    $('#teamCopyUrl')?.addEventListener('click', async () => {
      const url = pickActiveHostUrl(hostStatus);
      const ok = await copyText(url);
      toast(ok ? tr('排练房链接已复制。') : tr('复制失败，请手动选择链接复制。'));
    });

    // Client controls
    $('#teamJoinForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const urlVal = $('#teamJoinUrl')?.value || '';
      const tokenVal = $('#teamJoinToken')?.value || '';
      const nameVal = $('#teamJoinName')?.value || '';
      saveClientName(nameVal);
      const ok = await joinRoom(urlVal, tokenVal, { auto: false });
      if (ok && isTeamModalOpen()) refreshTeamModalIfOpen();
    });
    $('#teamClientFollow')?.addEventListener('change', (ev) => {
      clientState.followDirector = Boolean(ev.target.checked);
      renderTeamBar();
      if (clientState.followDirector && clientState.lastDirectorState) {
        void applyDirectorPlaybackState(clientState.lastDirectorState);
      }
    });
    $('#teamClientSyncAudio')?.addEventListener('change', (ev) => {
      clientState.syncAudio = Boolean(ev.target.checked);
      clientState.autoplayBlocked = false;
      renderTeamBar();
      if (clientState.followDirector && clientState.lastDirectorState?.playing) {
        if (playing) pause();
        void applyDirectorPlaybackState(clientState.lastDirectorState);
      }
    });
    $('#teamClientStation')?.addEventListener('click', () => {
      showClientStationPicker();
    });
    $('#teamClientUnlockAudio')?.addEventListener('click', () => {
      void unlockClientAudio();
    });
    $('#teamClientSync')?.addEventListener('click', () => {
      void syncPendingLibraryUpdate();
    });
    $('#teamClientSaveOffline')?.addEventListener('click', () => {
      void saveConnectedRoomOffline();
    });
    $('#teamClientDisconnect')?.addEventListener('click', () => {
      disconnectClient();
    });

    // Git & Cloud controls
    $('#teamGitRefresh')?.addEventListener('click', () => {
      void teamSyncDialog('git');
    });
    $('#teamGitInitForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (gitBusy) return;
      const remoteUrl = ($('#teamGitRemote')?.value || '').trim();
      const branch = ($('#teamGitBranch')?.value || 'main').trim() || 'main';
      if (!remoteUrl) {
        toast(tr('请输入 Git 仓库地址。'));
        $('#teamGitRemote')?.focus();
        return;
      }
      gitBusy = true;
      try {
        const res = await desktopHost().gitSyncInit({ remoteUrl, branch });
        if (res?.ok === false) throw new Error(res.error || tr('绑定 Git 仓库失败。'));
        toast(tr('已绑定团队 Git 仓库。'));
        await teamSyncDialog('git');
      } catch (err) {
        toast(err?.message || tr('绑定 Git 仓库失败。'));
      } finally {
        gitBusy = false;
      }
    });
    $('#teamGitPull')?.addEventListener('click', async () => {
      if (gitBusy) return;
      if (dirty && !await confirmAction(tr('当前有未保存修改，拉取团队更新可能会覆盖未保存内容。继续？'))) return;
      gitBusy = true;
      toast(tr('正在拉取团队更新…'));
      try {
        const res = await desktopHost().gitSyncPull();
        if (res?.ok === false) throw new Error(res.error || tr('拉取团队更新失败。'));
        if (res?.updated === false) {
          toast(tr('本地已是团队最新版本。'));
        } else {
          if (typeof StagebookStorage !== 'undefined' && StagebookStorage.isDesktopManaged() && StagebookStorage.isConnectedToManagedStorage()) {
            await StagebookStorage.openManagedDesktopStorage({ silent: true });
          } else if (typeof rootDir !== 'undefined' && rootDir && typeof reloadFolder === 'function') {
            await reloadFolder();
          }
          toast(tr('已拉取团队最新更新并重新加载。'));
        }
        await teamSyncDialog('git');
      } catch (err) {
        toast(err?.message || tr('拉取团队更新失败。'));
      } finally {
        gitBusy = false;
      }
    });
    $('#teamGitPush')?.addEventListener('click', async () => {
      if (gitBusy) return;
      const message = ($('#teamGitMessage')?.value || '').trim();
      gitBusy = true;
      try {
        // Auto-save Stagebook before pushing to Git
        if (typeof rootDir !== 'undefined' && rootDir && typeof saveFolder === 'function') {
          await saveFolder();
        } else if (typeof StagebookStorage !== 'undefined' && StagebookStorage.isDesktopManaged()) {
          await StagebookStorage.saveToManagedStorage();
        }
        if (dirty) {
          toast(tr('请先完成保存后再推送到团队仓库。'));
          return;
        }
        toast(tr('正在推送改动到团队仓库…'));
        const res = await desktopHost().gitSyncPush({ message });
        if (res?.ok === false) throw new Error(res.error || tr('推送到团队仓库失败。'));
        const nothingNew = Boolean(res?.nothingToCommit || (res?.committed === false && res?.pushed === false));
        toast(nothingNew ? tr('当前没有需要提交的新改动。') : tr('已推送本地改动到团队仓库。'));
        await teamSyncDialog('git');
      } catch (err) {
        toast(err?.message || tr('推送到团队仓库失败。'));
      } finally {
        gitBusy = false;
      }
    });
    $('#teamExportShare')?.addEventListener('click', () => {
      if (typeof exportDialog === 'function') exportDialog();
    });
    $('#teamOpenStorage')?.addEventListener('click', async () => {
      if (typeof StagebookStorage !== 'undefined' && StagebookStorage.storageManagerDialog) {
        await StagebookStorage.storageManagerDialog();
      } else {
        toast(tr('储存管理不可用。'));
      }
    });
  }

  function refreshTeamModalIfOpen(options = {}) {
    if (!isTeamModalOpen()) return;
    if (options.clientsOnly && activeTeamTab === 'lan' && isHosting()) {
      updateLiveHostClientsInModal();
      return;
    }
    void teamSyncDialog(activeTeamTab);
  }

  async function teamSyncDialog(initialTab) {
    injectTeamStyles();
    if (initialTab === 'lan' || initialTab === 'git') activeTeamTab = initialTab;

    const host = desktopHost();
    if (activeTeamTab === 'lan' && host?.lanGetStatus && !hostBusy) {
      try {
        const fresh = await host.lanGetStatus();
        hostStatus = fresh && fresh.running ? fresh : null;
        if (hostStatus) {
          if (typeof hostStatus.followEnabled === 'boolean') hostFollowEnabled = hostStatus.followEnabled;
          if (!hostSyncTimer) startHostSyncLoop();
        } else {
          stopHostSyncLoop();
        }
      } catch {}
    }

    let gitStatus = null;
    let gitError = '';
    if (activeTeamTab === 'git' && host?.gitSyncStatus) {
      try {
        gitStatus = await host.gitSyncStatus();
      } catch (err) {
        gitError = err?.message || tr('读取 Git 状态失败。');
      }
    }

    const bodyHTML = `<div id="teamSyncModal" class="team-modal">
      <div class="team-tabs" role="tablist">
        <button type="button" role="tab" data-team-tab="lan" aria-selected="${activeTeamTab === 'lan'}" class="${activeTeamTab === 'lan' ? 'selected' : ''}">${esc(tr('局域网排练房'))}</button>
        <button type="button" role="tab" data-team-tab="git" aria-selected="${activeTeamTab === 'git'}" class="${activeTeamTab === 'git' ? 'selected' : ''}">${esc(tr('云盘与备份同步'))}</button>
      </div>
      ${activeTeamTab === 'lan' ? renderLanTabHTML() : renderGitTabHTML(gitStatus, gitError)}
    </div>`;

    modal(tr('团队同步与排练房'), bodyHTML);
    bindTeamModalEvents();
  }

  // Track actor role changes directly so client metadata stays fresh immediately
  if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('change', (ev) => {
      const id = ev?.target?.id;
      if ((id === 'focusActor' || id === 'stageRehearsalRole') && isConnectedClient()) {
        syncClientMeta(false);
      }
    });
  }

  globalThis.StagebookTeam = {
    isHostSupported,
    isHosting,
    isConnectedClient,
    getHostStatus: () => hostStatus,
    getClientState: () => ({
      ...clientState,
      es: undefined,
      remoteMediaKeys: [...clientState.remoteMediaKeys]
    }),
    buildShareLibraryPayload,
    stagePendingMedia,
    startHosting,
    pushUpdateToRoom,
    notifyLocalSaved,
    stopHosting,
    onHostStatusEvent,
    remoteAssetURL,
    remoteAssetHandle,
    joinRoom,
    applyClientStation,
    showClientStationPicker,
    updateTeamTopButton,
    pullLatestLibrary,
    saveConnectedRoomOffline,
    disconnectClient,
    unlockClientAudio,
    initOnBoot,
    teamSyncDialog,
    renderTeamBar
  };
})();
