/* Continuous Show Run-Through / Calling Console:
   Whole-show segmented timeline, automatic seamless song-to-song advance,
   pre-show readiness check (steps, audio, lighting, rush paces, prop handovers),
   5-second transition rehearsal, whole-show lighting Calling prompter (GO / Ready / Pre-roll),
   live stage preview with universal lighting, and Live Performance Lock. */

let showModeOpen = false;
let showModeLocked = false;
let showReadinessExpanded = false;
let showStartAt = 0;
let showAdvancing = false;
let showPlayGen = 0;
let showRenderKey = '';
let showCacheKey = '';
let showLineupCache = null;
let showSheetCache = null;
let showLaterHTML = '';
let showPropHTML = '';

function cancelShowPendingPlayback() {
 showPlayGen++;
 showAdvancing = false;
}

function getShowLineupAndSheet(s = show()) {
 const stemDur = typeof StagebookMixer !== 'undefined' ? StagebookMixer.stemDuration() : 0;
 const key = JSON.stringify([s?.id, songId, editVersion, audioDuration, stemDur]);
 if (key !== showCacheKey || !showLineupCache || !showSheetCache) {
  showCacheKey = key;
  showLineupCache = buildShowLineup(s);
  showSheetCache = buildShowCueSheet(s, showLineupCache);
 }
 return { lineup: showLineupCache, sheet: showSheetCache };
}

function showClock(sec) {
 const s = Math.max(0, Math.round(Number(sec) || 0));
 const m = Math.floor(s / 60);
 const r = s % 60;
 if (m >= 60) {
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
 }
 return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function buildShowLineup(s = show()) {
 if (!s || !Array.isArray(s.songs)) return { entries: [], total: 0 };
 let cursor = 0;
 const entries = s.songs.map((q, index) => {
  const dur = q.id === songId ? time() : C.total(q);
  const events = C.events(q);
  let rushCount = 0;
  for (const e of events) {
   for (const m of e.cue.moves || []) {
    if (C.moveSpeed(s.stage, m, e).level === 'rush') rushCount++;
   }
  }
  const hasStems = typeof StagebookMixer !== 'undefined' && StagebookMixer.attachedStemKinds(q).length > 0;
  const entry = {
   index,
   id: q.id,
   title: q.title,
   song: q,
   start: cursor,
   duration: dur,
   cueCount: (q.cues || []).length,
   lightCount: (q.lightingCues || []).length,
   propCount: (q.propIds || []).length,
   hasAudio: Boolean(q.audio) || hasStems,
   hasStems,
   rushCount
  };
  cursor += dur;
  return entry;
 });
 return { entries, total: cursor };
}

function locateShowTime(lineup, tSec) {
 const { entries } = lineup;
 if (!entries.length) return { index: 0, time: 0 };
 const clamped = Math.max(0, Math.min(lineup.total, Number(tSec) || 0));
 const nextIdx = entries.findIndex(row => row.start > clamped + 1e-6);
 const index = nextIdx < 0 ? entries.length - 1 : Math.max(0, nextIdx - 1);
 const row = entries[index];
 return { index, time: Math.min(row.duration, Math.max(0, clamped - row.start)) };
}

function buildShowCueSheet(s, lineup) {
 const cues = [];
 for (const entry of lineup.entries) {
  const tl = C.lightingTimeline(entry.song);
  for (const item of tl) {
   cues.push({
    songIndex: entry.index,
    songId: entry.id,
    songTitle: entry.title,
    songStart: entry.start,
    at: item.at,
    showAt: entry.start + item.at,
    cue: item.cue,
    desk: item.resolved,
    lyric: item.cue.lyricId ? (entry.song.lyrics || []).find(l => l.id === item.cue.lyricId) : null
   });
  }
 }
 return { cues, starts: lineup.entries.map(e => e.start) };
}

function computeShowLightCall(sheet, songIndex, songTime, isLive, playbackRate = 1, startAt = 0) {
 const { cues, starts } = sheet;
 const n = cues.findIndex(c => c.songIndex > songIndex || (c.songIndex === songIndex && c.at > songTime + 1e-4));
 const next = n >= 0 ? cues[n] : null;
 const prior = cues[n < 0 ? cues.length - 1 : n - 1] || null;
 const currentCue = prior && prior.songIndex === songIndex ? prior : null;
 const go = Boolean(isLive && currentCue && currentCue.at >= startAt - 0.05 && songTime - currentCue.at < 1.2 * playbackRate);
 const opening = Boolean(!isLive && currentCue && songTime === 0 && currentCue.at === 0);
 const target = go || opening ? currentCue : next;
 if (!target) return { current: currentCue, target: null, phase: 'idle', remaining: null };
 const curShowAt = (starts[songIndex] || 0) + songTime;
 const remaining = Math.max(0, target.showAt - curShowAt) / Math.max(0.25, playbackRate);
 const phase = go ? 'go' : isLive && remaining <= 5 ? 'ready' : 'next';
 return { current: currentCue, target, phase, remaining };
}

function showReadinessSummary(s, lineup) {
 const issues = [];
 for (const entry of lineup.entries) {
  const tags = [];
  if (!entry.cueCount) tags.push(tr('缺走位'));
  if (!entry.hasAudio) tags.push(tr('缺音源'));
  if (!entry.lightCount) tags.push(tr('未编灯光'));
  if (entry.rushCount) tags.push(ui`${entry.rushCount} 处急跑`);
  if (tags.length) issues.push({ entry, tags });
 }
 return issues;
}

function openShowMode() {
 if (showModeOpen) return;
 if (singing) exitSinging();
 if (songVideoOpen) leaveSongVideo();
 if (reminderOpen) leaveReminder();
 pause();
 showModeOpen = true;
 showCacheKey = '';
 showRenderKey = '';
 showStartAt = current;
 renderAll();
}

function leaveShowMode() {
 if (!showModeOpen) return;
 showModeOpen = false;
 cancelShowPendingPlayback();
 pause();
 void exitShowFullscreen();
}

const showPresentation = typeof createViewportPresentation === 'function'
 ? createViewportPresentation($('#showPanel'), 'show-viewport', () => $('#showFullscreen'), () => updateShowFullscreen())
 : { active: () => false, toggle: async () => {}, exit: async () => {} };

function updateShowFullscreen() {
 const btn = $('#showFullscreen');
 if (!btn) return;
 const active = showPresentation.active();
 btn.textContent = tr(active ? '退出全屏（Esc）' : '全屏');
 btn.setAttribute('aria-pressed', String(active));
}
function exitShowFullscreen() { return showPresentation.exit(); }
function toggleShowFullscreen() { return showPresentation.toggle(); }

function renderShowStageSVG(s, q) {
 const svg = $('#showStage');
 if (!svg || !s || !q) return;
 const { width, height } = stageViewBounds(s.stage);
 const turned = rotation % 180 !== 0;
 const vw = turned ? height : width, vh = turned ? width : height;
 svg.setAttribute('viewBox', `${-vw / 2} ${-vh / 2} ${vw} ${vh}`);
 const visualScale = Math.max(0.2, Math.min((svg.clientWidth || 560) / vw, (svg.clientHeight || 320) / vh));
 let html = `<defs><filter id="showShadow"><feDropShadow dx="0" dy=".6" stdDeviation=".5" flood-opacity=".19"/></filter></defs><g transform="rotate(${rotation})">`;
 html += stageBackdrop(s.stage, visualScale, false);
 if (typeof stageLightingSVG === 'function') {
  html += stageLightingSVG(s, q, current, null, 'showLightClip');
 }
 if (typeof propStageSetLayerHTML === 'function') {
  html += propStageSetLayerHTML(q, visualScale);
 }
 const propIds = new Set((s.props || []).map(p => p.id));
 const actorList = activeEntities().filter(en => !propIds.has(en.id));
 const rawItems = actorList.map(ent => ({ ent, pos: C.visualPosition(q, ent.id, current) })).filter(item => item.pos);
 const laidOut = typeof computeActorDisplayLayout === 'function'
  ? computeActorDisplayLayout(s.stage, rawItems, { visualScale })
  : rawItems.map(item => ({ ...item, queued: false, crowded: false }));
 const r = Math.max(3.2, 10 / visualScale);
 for (const item of laidOut) {
  const { ent, pos } = item;
  const label = String(ent.label || ent.name || '?');
  const pose = C.poseAt(q, ent.id, current);
  html += `<g transform="translate(${pos.x} ${pos.y})">
   <circle r="${r}" fill="${safeColor(ent.color)}" stroke="#fffaf0" stroke-width=".45"/>
   <text transform="rotate(${-rotation})" y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${Math.min(r * 0.96, r * 3.2 / (label.length || 1))}" font-weight="600">${esc(label)}</text>
   ${typeof stagePoseBadgeSVG === 'function' ? stagePoseBadgeSVG(pose, r, visualScale) : ''}
  </g>`;
 }
 if (typeof propStageHandheldLayerHTML === 'function') {
  html += propStageHandheldLayerHTML(q, visualScale, null);
 }
 html += stageAudience(s.stage, width, height, visualScale) + '</g>';
 // Prop symbols reference the shadow in their own SVG, even when the editor is hidden.
 svg.innerHTML = html.replaceAll('filter="url(#shadow)"', 'filter="url(#showShadow)"');
}

function renderShowMode() {
 const ws = $('#workspace');
 const panel = $('#showPanel');
 const tab = $('#showMode');
 ws?.classList.toggle('show-mode', showModeOpen);
 document.body.classList.toggle('show-mode-active', showModeOpen);
 document.body.classList.toggle('show-live-locked', showModeOpen && showModeLocked);
 panel?.classList.toggle('hidden', !showModeOpen);
 if (tab) {
  tab.classList.toggle('selected', showModeOpen);
  tab.setAttribute('aria-pressed', String(showModeOpen));
 }
 if (!showModeOpen || !panel) return;
 const s = show(), q = song();
 if (!s || !q) return;
 const { lineup, sheet } = getShowLineupAndSheet(s);
 const readiness = showReadinessSummary(s, lineup);
 const idx = Math.max(0, lineup.entries.findIndex(e => e.id === q.id));
 const entry = lineup.entries[idx] || lineup.entries[0];
 const nextEntry = lineup.entries[idx + 1] || null;

 const structKey = JSON.stringify([s.id, q.id, editVersion, s.songs.length, showModeLocked, showReadinessExpanded, StageI18n.language, lineup.entries.map(e => [e.id, e.duration, e.cueCount, e.lightCount, e.hasAudio, e.rushCount])]);
 if (structKey !== showRenderKey) {
  showRenderKey = structKey;
  showLaterHTML = '';
  showPropHTML = '';
  const listHTML = lineup.entries.map((row, i) => {
   const isCurrent = i === idx;
   const isPast = i < idx;
   const badges = [
    row.cueCount ? ui`${row.cueCount} 步` : tr('缺走位'),
    row.lightCount ? ui`${row.lightCount} 灯` : tr('无灯光'),
    row.hasAudio ? (row.hasStems ? tr('分轨') : '♫') : tr('静音')
   ].join(' · ');
   const warn = !row.cueCount || !row.hasAudio || row.rushCount > 0;
   return `<button type="button" class="show-song-row ${isCurrent ? 'active' : ''} ${isPast ? 'past' : ''} ${warn ? 'has-warn' : ''}" data-action="show-song:${esc(row.id)}" ${showModeLocked ? 'disabled' : ''}>
    <span class="show-song-num">${String(i + 1).padStart(2, '0')}</span>
    <span class="show-song-meta"><b>${esc(row.title)}</b><small>${esc(badges)}${row.rushCount ? ' · ' + esc(ui`${row.rushCount} 处急跑`) : ''}</small></span>
    <span class="show-song-dur">${showClock(row.duration)}</span>
   </button>`;
  }).join('');
  const readinessPanel = showReadinessExpanded ? `<div class="show-readiness-box">
   ${readiness.length ? readiness.map(({ entry: row, tags }) => `<div class="show-ready-item">
    <button type="button" data-action="show-song:${esc(row.id)}" ${showModeLocked ? 'disabled' : ''}><b>${String(row.index + 1).padStart(2, '0')} · ${esc(row.title)}</b><small>${esc(tags.join(' · '))}</small></button>
   </div>`).join('') : `<p class="muted">${esc(tr('✓ 全剧各曲目均已就绪！'))}</p>`}
  </div>` : '';
  const segsHTML = lineup.entries.map((row, i) =>
   `<span class="show-rail-seg ${i < idx ? 'past' : i === idx ? 'current' : ''}" style="flex-grow:${Math.max(1, row.duration)}" title="${esc(row.title)}"><i data-show-seg="${i}" style="width:${i < idx ? 100 : 0}%"></i><b>${String(i + 1).padStart(2, '0')}</b></span>`
  ).join('');
  panel.innerHTML = `<div class="show-topbar">
   <div class="show-now-title">
    <span id="showStatusPill" class="show-status-pill">${esc(tr('待场'))}</span>
    <span class="show-index-badge">${String(idx + 1).padStart(2, '0')} / ${String(lineup.entries.length).padStart(2, '0')}</span>
    <h2>${esc(entry?.title || '')}</h2>
   </div>
   <div class="show-top-actions">
    <button type="button" id="showPlayBtn" class="gold" data-action="show-play">${esc(tr(playing ? '暂停' : '开演'))}</button>
    <button type="button" data-action="mixer">${esc(tr('混音台'))}</button>
    <button type="button" id="showLockBtn" data-action="show-lock" aria-pressed="${showModeLocked}">${esc(tr(showModeLocked ? '解锁演出' : '演出锁定'))}</button>
    <button type="button" id="showFullscreen" data-action="show-fullscreen">${esc(tr('全屏'))}</button>
    <button type="button" class="show-exit-btn" data-action="show-exit">${esc(tr('返回工作区'))}</button>
   </div>
  </div>
  <div class="show-rail-wrap">
   <div class="show-rail-bars" aria-hidden="true">${segsHTML}</div>
   <input type="range" id="showScrubber" min="0" max="${Math.max(1, lineup.total)}" step="0.1" value="${(entry?.start || 0) + current}" aria-label="${esc(tr('全场时间轴'))}" ${showModeLocked ? 'disabled' : ''}>
   <div class="show-rail-clocks">
    <span>${esc(tr('全场进度'))} <strong id="showElapsed">${showClock((entry?.start || 0) + current)}</strong> / ${showClock(lineup.total)}</span>
    <span><span id="showScrubTarget">${esc(tr('本曲'))}</span> <strong id="showSongClock">${fmt(current)}</strong> / <span id="showSongDuration">${fmt(entry?.duration || 0)}</span></span>
   </div>
  </div>
  <div class="show-grid">
   <aside class="show-col-list">
    <div class="show-col-head">
     <h3>${esc(tr('演出顺序'))} <small>${lineup.entries.length}</small></h3>
     <button type="button" class="tiny ${readiness.length ? 'warn-btn' : ''}" data-action="show-readiness" aria-expanded="${showReadinessExpanded}">${readiness.length ? esc(ui`${readiness.length} 首待确认`) : esc(tr('✓ 体检通过'))}</button>
    </div>
    ${readinessPanel}
    <div class="show-song-list">${listHTML}</div>
   </aside>
   <section class="show-col-stage">
    <div id="showLightHero" class="show-light-hero is-idle">
     <div class="show-light-signal"><span id="showLxPhase">${esc(tr('灯光提示'))}</span><strong id="showLxTimer">—</strong></div>
     <div class="show-light-detail">
      <div class="show-light-line1"><i id="showLxColor"></i><strong id="showLxTitle"></strong><span id="showLxAction"></span></div>
      <div id="showLxSpec" class="show-light-spec"></div>
      <div id="showLxLyric" class="show-light-lyric"></div>
     </div>
     <button type="button" id="showPrerollBtn" class="tiny show-lx-preroll hidden" data-action="show-preroll" ${showModeLocked ? 'disabled' : ''}>${esc(tr('预演 -5s'))}</button>
    </div>
    <div class="show-stage-box"><svg id="showStage" aria-label="${esc(tr('全场联排舞台预览'))}"></svg></div>
   </section>
   <aside class="show-col-cards">
    <div class="show-card">
     <div class="show-card-head"><span>${esc(tr(nextEntry ? '下一首接入' : '压轴曲目'))}</span><small id="showSongRemain">—</small></div>
     <strong>${esc(nextEntry ? nextEntry.title : tr('本曲为全场最后一首'))}</strong>
     ${nextEntry ? `<button type="button" id="showJoinBtn" class="full" data-action="show-join" ${showModeLocked ? 'disabled' : ''}>${esc(tr('试听转场 (-5s)'))}</button>` : ''}
    </div>
    <div class="show-card">
     <div class="show-card-head"><span>${esc(tr('当前走位'))}</span><small id="showStepIdx"></small></div>
     <strong id="showStepName">—</strong>
     <small id="showStepNext" class="muted"></small>
    </div>
    <div id="showLaterCard" class="show-card hidden">
     <div class="show-card-head"><span>${esc(tr('后续灯光预告'))}</span><small>${sheet.cues.length ? esc(ui`全场 ${sheet.cues.length} 条`) : ''}</small></div>
     <div id="showLaterLights" class="show-later-list"></div>
    </div>
    <div id="showPropCard" class="show-card hidden">
     <div class="show-card-head"><span>${esc(tr('当前随身道具'))}</span></div>
     <div id="showPropSummary" class="show-prop-list"></div>
    </div>
   </aside>
  </div>`;
  const scrubber = $('#showScrubber');
  if (scrubber) {
   // Keep the native thumb captured until release, even across song boundaries.
   let resume = false, scrubbing = false;
   scrubber.oninput = () => {
    if (showModeLocked) return;
    const value = Number(scrubber.value);
    if (!scrubbing) {
     resume = playing;
     scrubbing = true;
     pause();
    }
    const target = locateShowTime(lineup, value);
    const row = lineup.entries[target.index];
    if (row.id === songId) seek(target.time, { preview: true });
    scrubber.value = String(value);
    setText($('#showElapsed'), showClock(value));
    setText($('#showSongClock'), fmt(target.time));
    setText($('#showScrubTarget'), row.title);
    setText($('#showSongDuration'), fmt(row.duration));
   };
   scrubber.onchange = async () => {
    if (!scrubbing || showModeLocked) return;
    scrubbing = false;
    const target = locateShowTime(lineup, Number(scrubber.value));
    const restoreFocus = document.activeElement === scrubber;
    await jumpShowToSong(lineup.entries[target.index].id, target.time, resume);
    if (restoreFocus && showModeOpen && document.activeElement === document.body) {
     $('#showScrubber')?.focus({preventScroll:true});
    }
   };
   scrubber.onpointercancel = () => {
    scrubbing = false;
    setText($('#showScrubTarget'), tr('本曲'));
    setText($('#showSongDuration'), fmt(entry.duration));
    updateShowModeLive();
   };
  }
 }
 updateShowModeLive();
 updateShowFullscreen();
}

function updateShowModeLive() {
 if (!showModeOpen) return;
 const s = show(), q = song();
 if (!s || !q || !$('#showLightHero')) return;
 const { lineup, sheet } = getShowLineupAndSheet(s);
 const idx = Math.max(0, lineup.entries.findIndex(e => e.id === q.id));
 const entry = lineup.entries[idx];
 if (!entry) return;
 const elapsed = entry.start + Math.min(current, entry.duration);
 const remain = Math.max(0, entry.duration - current) / Math.max(0.25, rate);
 const pct = Math.min(100, (current / Math.max(0.1, entry.duration)) * 100);
 const segFill = $(`[data-show-seg="${idx}"]`);
 if (segFill) segFill.style.width = pct.toFixed(2) + '%';
 const scrub = $('#showScrubber');
 if (scrub && !scrub.matches?.(':active')) scrub.value = String(elapsed);
 const activePlay = playing || playStarting || !!countdownTimer || showAdvancing;
 setText($('#showElapsed'), showClock(elapsed));
 setText($('#showSongClock'), fmt(current));
 setText($('#showSongRemain'), showClock(remain));
 if ($('#showStatusPill')) {
  setText($('#showStatusPill'), tr(activePlay ? '演出中' : current > 0 ? '暂停' : '待场'));
  $('#showStatusPill').classList.toggle('is-live', activePlay);
 }
 setText($('#showPlayBtn'), tr(activePlay ? '暂停' : current > 0 ? '继续' : '开演'));

 // Lighting Calling prompter
 const call = computeShowLightCall(sheet, idx, current, playing, rate, showStartAt);
 const hero = $('#showLightHero');
 hero.dataset.phase = call.phase;
 const tCue = call.target;
 hero.classList.toggle('is-idle', !tCue);
 $('#showPrerollBtn')?.classList.toggle('hidden', !tCue || showModeLocked);
 const phaseText = call.phase === 'go' ? tr('立即执行') : call.phase === 'ready' ? tr('准备切灯') : tCue ? tr('下一灯光') : tr('灯光待命');
 setText($('#showLxPhase'), phaseText);
 setText($('#showLxTimer'), call.phase === 'go'
  ? 'GO'
  : !tCue
   ? '—'
   : call.remaining >= 60 ? showClock(call.remaining) : (Math.ceil(call.remaining * 10) / 10).toFixed(1) + 's');
 if ($('#showLxColor')) {
  $('#showLxColor').style.background = !tCue ? 'transparent' : tCue.desk.action === 'blackout' ? '#141318' : tCue.desk.color;
  $('#showLxColor').classList.toggle('hidden', !tCue);
 }
 setText($('#showLxTitle'), tCue
  ? (tCue.songIndex === idx ? tCue.cue.text : `${String(tCue.songIndex + 1).padStart(2, '0')} · ${tCue.songTitle} — ${tCue.cue.text}`)
  : tr('本场暂无后续灯光提示'));
 setText($('#showLxAction'), tCue
  ? [lightingActionLabel(tCue.desk.action), tCue.desk.fadeMs && tCue.desk.action !== 'snap' ? (tCue.desk.fadeMs / 1000).toFixed(1) + 's' : ''].filter(Boolean).join(' ')
  : '');
 setText($('#showLxSpec'), tCue
  ? `${tr('面光')} ${tCue.desk.foh}% · ${tr('染色')} ${tCue.desk.wash}%（${lightingZonesSummary(tCue.desk.zones)}）· ${tr('追光')} ${lightingTargetLabel(tCue.desk, s)}${tCue.desk.fader ? ' · ' + tr('推杆') + ' ' + tCue.desk.fader : ''}`
  : '');
 setText($('#showLxLyric'), tCue?.lyric ? `♪ “${tCue.lyric.text}”` : (tCue?.desk.note || ''));
 // Later cues list
 if ($('#showLaterLights')) {
  const startIdx = tCue ? sheet.cues.indexOf(tCue) + 1 : 0;
  const upcoming = tCue ? sheet.cues.slice(startIdx, startIdx + 3) : [];
  $('#showLaterCard')?.classList.toggle('hidden', !upcoming.length);
  const nextLater = upcoming.length
   ? upcoming.map(c => `<div class="show-later-row"><i style="background:${c.desk.action === 'blackout' ? '#141318' : esc(c.desk.color)}"></i><span><b>${esc(c.cue.text)}</b><small>${c.songIndex === idx ? '' : String(c.songIndex + 1).padStart(2, '0') + ' · '}${fmt(c.at)}</small></span></div>`).join('')
   : '';
  if (nextLater !== showLaterHTML) {
   $('#showLaterLights').innerHTML = nextLater;
   showLaterHTML = nextLater;
  }
 }

 // Blocking step summary
 const events = C.events(q);
 const curStepIdx = events.findLastIndex(e => e.start <= current + 1e-4);
 const curStep = curStepIdx >= 0 ? events[curStepIdx] : null;
 const nextStep = events[curStepIdx + 1] || null;
 setText($('#showStepIdx'), curStep ? `${curStepIdx + 1} / ${events.length}` : '');
 setText($('#showStepName'), curStep ? curStep.cue.title : tr('起始站位'));
 setText($('#showStepNext'), nextStep
  ? ui`${Math.max(0, (nextStep.start - current) / Math.max(0.25, rate)).toFixed(1)} 秒后 · ${nextStep.cue.title}`
  : events.length ? tr('本曲最后一步') : tr('本曲暂未编排走位'));

 // Handheld props summary
 if ($('#showPropSummary')) {
  const handProps = (q.propIds || []).map(id => entity(id)).filter(p => p && C.propKind(p) === 'hand');
  $('#showPropCard')?.classList.toggle('hidden', !handProps.length);
  const nextProps = handProps.length
   ? handProps.map(p => `<div class="show-prop-row"><b>${esc(p.icon || '✦')} ${esc(p.name)}</b><span>${typeof propStatusSummary === 'function' ? esc(propStatusSummary(q, p, current)) : ''}</span></div>`).join('')
   : '';
  if (nextProps !== showPropHTML) {
   $('#showPropSummary').innerHTML = nextProps;
   showPropHTML = nextProps;
  }
 }

 renderShowStageSVG(s, q);
}

async function jumpShowToSong(targetSongId, targetTime = 0, autoPlay = false) {
 if (!showModeOpen) return;
 if (targetSongId === songId && (playing || playStarting || countdownTimer)) pause();
 showAdvancing = false;
 const gen = ++showPlayGen;
 showStartAt = targetTime;
 if (targetSongId !== songId) {
  await switchSong(targetSongId, { continueShow: true });
  if (!showModeOpen || gen !== showPlayGen) return;
 }
 seek(targetTime);
 showRenderKey = '';
 renderShowMode();
 if (autoPlay) {
  const stemsReady = typeof StagebookMixer !== 'undefined' && StagebookMixer.isStemsActive();
  const silent = !stemsReady && (!song()?.audio || !audioPlayable());
  await play(true, silent);
 }
}

async function advanceShowToNextSong() {
 if (!showModeOpen || showAdvancing) return false;
 const s = show();
 if (!s) return false;
 const idx = s.songs.findIndex(q => q.id === songId);
 if (idx < 0 || idx >= s.songs.length - 1) {
  pause();
  toast(tr('全场演出播放完毕。'));
  updateShowModeLive();
  return false;
 }
 const gen = ++showPlayGen;
 showAdvancing = true;
 try {
  const nextSong = s.songs[idx + 1];
  showStartAt = 0;
  await switchSong(nextSong.id, { continueShow: true });
  if (!showModeOpen || gen !== showPlayGen) return false;
  seek(0);
  showRenderKey = '';
  renderShowMode();
  const stemsReady = typeof StagebookMixer !== 'undefined' && StagebookMixer.isStemsActive();
  const silent = !stemsReady && !audioPlayable();
  await play(true, silent);
  return true;
 } finally {
  if (gen === showPlayGen) showAdvancing = false;
 }
}

function handleShowKey(event, typing, cmd) {
 if (!showModeOpen) return false;
 if (event.key === 'Escape') {
  event.preventDefault();
  if (showPresentation.active()) void exitShowFullscreen();
  else { leaveShowMode(); renderAll(); $('#showMode')?.focus(); }
  return true;
 }
 if (event.code === 'Space' && !typing && !event.target?.closest?.('button,select,input')) {
  event.preventDefault();
  if (!event.repeat) void showAction('show-play');
  return true;
 }
 return false;
}

async function showAction(a) {
 if (a === 'mode-show') { openShowMode(); return true; }
 if (!showModeOpen) return false;
 if (a === 'show-exit') { leaveShowMode(); renderAll(); $('#showMode')?.focus(); return true; }
 if (a === 'show-fullscreen') { await toggleShowFullscreen(); return true; }
 if (a === 'show-lock') {
  showModeLocked = !showModeLocked;
  showRenderKey = '';
  renderShowMode();
  toast(tr(showModeLocked ? '已锁定演出控制，防止误触切歌。' : '已解锁演出控制。'));
  return true;
 }
 if (a === 'show-readiness') {
  showReadinessExpanded = !showReadinessExpanded;
  showRenderKey = '';
  renderShowMode();
  return true;
 }
 if (a === 'show-play') {
  if (playing || playStarting || countdownTimer || showAdvancing) { pause(); updateShowModeLive(); return true; }
  showStartAt = current;
  const stemsReady = typeof StagebookMixer !== 'undefined' && StagebookMixer.isStemsActive();
  const silent = !stemsReady && (!song()?.audio || !audioPlayable());
  await play(true, silent);
  updateShowModeLive();
  return true;
 }
 if (a === 'show-join') {
  if (showModeLocked) return true;
  const dur = time();
  const startAt = Math.max(0, dur - 5);
  showStartAt = startAt;
  pause();
  seek(startAt);
  blurActiveButton();
  const stemsReady = typeof StagebookMixer !== 'undefined' && StagebookMixer.isStemsActive();
  const silent = !stemsReady && (!song()?.audio || !audioPlayable());
  await play(true, silent);
  toast(tr('正在从末尾 5 秒试听转场并自动衔接下一首…'));
  return true;
 }
 if (a === 'show-preroll') {
  if (showModeLocked) return true;
  const s = show(), q = song();
  const { lineup, sheet } = getShowLineupAndSheet(s);
  const idx = Math.max(0, lineup.entries.findIndex(e => e.id === q.id));
  const call = computeShowLightCall(sheet, idx, current, false, rate, 0);
  if (!call.target) { toast(tr('本场还没有可预演的灯光提示。')); return true; }
  blurActiveButton();
  const loc = locateShowTime(lineup, Math.max(0, call.target.showAt - 5));
  const targetSong = s.songs[loc.index];
  if (targetSong) await jumpShowToSong(targetSong.id, loc.time, true);
  return true;
 }
 if (a.startsWith('show-song:')) {
  if (showModeLocked) return true;
  const targetId = a.slice('show-song:'.length);
  await jumpShowToSong(targetId, 0, false);
  return true;
 }
 return false;
}
