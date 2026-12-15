const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./app-harness.cjs');

(async () => {
 const h = createApp();
 const run = expr => vm.runInContext(expr, h.ctx);
 h.$('#reminderClips').querySelectorAll = () => [];
 h.$('#reminderLyrics').querySelectorAll = () => [];
 const C = h.C;
 const s = () => h.api.state().lib.shows[0];
 const q = () => s().songs[0];

 // =========================================================================
 // 1. Actor Poses (standing / seated / kneeling / lying) + SVG badge + Undo
 // =========================================================================
 assert.equal(C.poseAt(q(), 'a', 0), 'standing');
 await h.api.action('pose-set:a:seated');
 assert.equal(q().actorStates.length, 1);
 assert.equal(q().actorStates[0].pose, 'seated');
 const tPose = q().actorStates[0].at;
 assert.equal(C.poseAt(q(), 'a', tPose), 'seated');
 assert(h.$('#stage').innerHTML.includes('actor-pose-badge'), 'Stage renders pose badge for non-standing actor');
 assert(h.$('#inspector').innerHTML.includes('pose-segmented'), 'Actor inspector renders pose selector');

 // Updating pose near same timestamp updates existing state rather than duplicating
 await h.api.action('pose-set:a:kneeling');
 assert.equal(q().actorStates.length, 1);
 assert.equal(q().actorStates[0].pose, 'kneeling');

 // Undo restores seated pose; deleting removes array cleanly
 h.api.undo();
 assert.equal(q().actorStates[0].pose, 'seated');
 await h.api.action('pose-del:' + q().actorStates[0].id);
 assert.equal(q().actorStates, undefined);
 assert.equal(C.checkStructure(h.api.state().lib), h.api.state().lib);

 // =========================================================================
 // 2. Move Pace / Speed Safety Alerts + Custom Stage Physical Width
 // =========================================================================
 const ev1 = C.events(q())[0];
 const m1 = q().cues[0].moves[0]; // {0,0} -> {10,0} in 3s; default width 12m/120u = 0.1m/u -> 1m / 3s = 0.33 m/s (slow)
 const spSlow = C.moveSpeed(s().stage, m1, ev1);
 assert.equal(spSlow.level, 'slow');
 assert(h.$('#inspector').innerHTML.includes('pace-slow'), 'Inspector displays pace badge');

 // Fast rush move: 80 units (8m) in 1.5s = 5.33 m/s -> rush!
 m1.points = [{ x: -40, y: 0 }, { x: 40, y: 0 }];
 m1.duration = 1.5;
 const spRush = C.moveSpeed(s().stage, m1, ev1);
 assert.equal(spRush.level, 'rush');
 assert(spRush.mps > 3.1);
 h.api.renderAll();
 assert(h.$('#inspector').innerHTML.includes('pace-rush'), 'Inspector highlights unsafe rush speed');

 // Custom real physical width (24m doubles real distance)
 s().stage.physicalWidthM = 24;
 const spWide = C.moveSpeed(s().stage, m1, ev1);
 assert(Math.abs(spWide.meters - spRush.meters * 2) < 0.05);
 assert.equal(C.checkStructure(h.api.state().lib), h.api.state().lib);
 s().stage.physicalWidthM = 12;
 m1.points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
 m1.duration = 3;

 // =========================================================================
 // 3. Display-Only Offstage Wing Queueing & Smart Name Pills (Zero Data Mutation!)
 // =========================================================================
 const beforeCoords = JSON.stringify(q().initial);
 const wingItems = [
  { ent: { id: 'a', name: 'Actor a', label: 'a', color: '#376f7b' }, pos: { x: -72, y: -4 } },
  { ent: { id: 'b', name: 'Actor b', label: 'b', color: '#a96c52' }, pos: { x: -72, y: -3 } }
 ];
 const laidOut = run(`computeActorDisplayLayout(show().stage, ${JSON.stringify(wingItems)}, { selectedIds: ['a'], visualScale: 4, autoQueue: true })`);
 assert.equal(laidOut.length, 2);
 assert(laidOut.some(x => x.queued), 'Clustered wing actors visually stagger when stacked');
 assert(Math.hypot(laidOut[0].pos.x - laidOut[1].pos.x, laidOut[0].pos.y - laidOut[1].pos.y) > 4, 'Queued wing actors separate cleanly');
 assert.equal(JSON.stringify(q().initial), beforeCoords, 'Wing queueing NEVER mutates real song coordinates');
 assert.equal(laidOut[0].showNamePill, true, 'Selected actor receives floating name pill');

 // =========================================================================
 // 4. Universal Visual Lighting Desk, Actor Follow-Spot, Presets & Try-Light
 // =========================================================================
 const defaultScenes = C.lightingScenes(s());
 assert(defaultScenes.length >= 8, 'Show includes built-in universal lighting presets');
 q().lightingCues = [
  {
   id: 'lx1', at: 0, text: 'Warm Wash',
   desk: C.normalizeLightingDesk({ action: 'up', fadeMs: 1000, color: '#ffe3b3', zones: [...C.LIGHTING_ZONES], foh: 80, wash: 30, spot: 0, spotTarget: 'off' })
  },
  {
   id: 'lx2', at: 5, text: 'Track Actor A',
   desk: C.normalizeLightingDesk({ action: 'follow', fadeMs: 1000, color: '#dc2626', zones: ['FC'], foh: 20, wash: 80, spot: 95, spotTarget: 'actor', actorId: 'a', fader: 'CH 04' })
  }
 ];
 assert.equal(C.checkStructure(h.api.state().lib), h.api.state().lib);

 // Mid-fade interpolation at t=5.5 (halfway through 1s crossfade)
 const lxMid = C.lightingStateAt(s(), q(), 5.5, null);
 assert(lxMid.foh > 0.25 && lxMid.foh < 0.75, 'FOH crossfades smoothly between cues');
 assert(lxMid.spot > 0.3 && lxMid.spot < 0.9, 'Follow-spot fades smoothly');
 // At t=6.5 follow-spot tracks Actor A's live stage position
 const lxTrack = C.lightingStateAt(s(), q(), 6.5, null);
 const actorAPos = C.visualPosition(q(), 'a', 6.5);
 assert(Math.abs(lxTrack.spotPos.x - actorAPos.x) < 0.01 && Math.abs(lxTrack.spotPos.y - actorAPos.y) < 0.01, 'Follow-spot tracks assigned actor live');

 // Universal stage SVG clips strictly to stage boundary
 const lightSVG = run('stageLightingSVG(show(), song(), 6.5, null, "testClip")');
 assert(lightSVG.includes('clipPath id="testClip"'));
 assert(lightSVG.includes('stage-lighting-layer'));

 // Reminder mode Try-Light preview & restore follow
 await h.api.action('mode-reminder');
 assert(h.$('#reminderLightingBar').innerHTML.includes('lx-desk-strip'));
 await h.api.action('reminder-trylight:L08');
 assert.equal(run('reminderPreviewSceneId'), 'L08');
 assert(h.$('#reminderLightingBar').innerHTML.includes('L08') || h.$('#reminderLightingBar').innerHTML.includes('试灯中'));
 await h.api.action('reminder-trylight-clear');
 assert.equal(run('reminderPreviewSceneId'), null);

 // Custom Lighting Scene Preset CRUD
 await h.api.action('reminder-scenes');
 assert(h.$('#dialog').open);
 run('closeModal()');
 await h.api.action('reminder-exit');

 // =========================================================================
 // 5. Offline Multi-Track Stem Mixer (Mute > Solo, Headroom, Gated RMS Scanner)
 // =========================================================================
 const mixTest = C.defaultStemMix();
 mixTest.tracks.harmony.solo = true;
 mixTest.tracks.harmony.muted = true; // Mute MUST override Solo!
 const gainsMutedSolo = C.effectiveStemGains(mixTest, ['lead', 'harmony', 'instrumental']);
 assert.equal(gainsMutedSolo.harmony, 0, 'Mute overrides Solo on the same stem');
 assert.equal(gainsMutedSolo.lead, 0, 'Non-solo track stays silent when another track is soloed');

 const mixAll = C.defaultStemMix();
 const gainsAll = C.effectiveStemGains(mixAll, ['lead', 'harmony', 'instrumental']);
 assert(gainsAll.headroomGain < 0.65 && gainsAll.headroomGain > 0.5, 'Headroom gain compensates 3 simultaneous active stems');

 // Pure PCM gated RMS scanner test with synthetic -12 dBFS sine wave buffer
 const sampleRate = 8000, len = 8000;
 const sine = new Float32Array(len);
 const amp = Math.pow(10, -12 / 20);
 for (let i = 0; i < len; i++) sine[i] = amp * Math.sin(2 * Math.PI * 440 * i / sampleRate);
 const fakeBuf = { sampleRate, length: len, numberOfChannels: 1, getChannelData: () => sine };
 const scanRes = h.ctx.StagebookMixer.analyzeBuffers([[fakeBuf, 1]], 1);
 assert(scanRes && Math.abs(scanRes.peak - (-12)) < 0.25, 'Peak dBFS measured accurately');
 assert(Math.abs(scanRes.rms - (-15)) < 0.35, 'Gated RMS dBFS measured accurately');
 assert(scanRes.gain <= 6 && scanRes.gain >= -12, 'Safe automatic makeup gain computed');

 // Mixer modal opens cleanly
 await h.api.action('mixer');
 assert(h.$('#dialog').open && h.$('#dialogBody').innerHTML.includes('mixerDialogRoot'));
 run('closeModal()');

 // Stem schema validation passes
 q().stems = { instrumental: { file: 'assets/stem-inst.mp3', originalName: 'inst.mp3' } };
 q().stemMix = C.defaultStemMix();
 assert.equal(C.checkStructure(h.api.state().lib), h.api.state().lib);
 delete q().stems;
 delete q().stemMix;

 // =========================================================================
 // 6. Continuous Show Run-Through Console (Lineup, Calling GO/Ready, Auto-Advance, Lock)
 // =========================================================================
 const song2 = C.newSong('Act I Finale');
 song2.id = 'q2';
 song2.mode = 'timed';
 song2.duration = 15;
 song2.castIds = ['a'];
 song2.initial = { a: { x: 0, y: 0 } };
 song2.lightingCues = [{ id: 'lx-q2', at: 2, text: 'Finale Blackout', desk: C.normalizeLightingDesk({ action: 'blackout', fadeMs: 0 }) }];
 s().songs.push(song2);

 const lineup = run('buildShowLineup(show())');
 assert.equal(lineup.entries.length, 2);
 assert.equal(lineup.total, 35);
 assert.deepEqual({ ...run('locateShowTime(buildShowLineup(show()), 23)') }, { index: 1, time: 3 });

 const sheet = run('buildShowCueSheet(show(), buildShowLineup(show()))');
 assert.equal(sheet.cues.length, 3);
 // 3s before lx2 (at 5s) -> ready phase!
 const callReady = run('computeShowLightCall(buildShowCueSheet(show(), buildShowLineup(show())), 0, 2.0, true, 1, 0)');
 assert.equal(callReady.phase, 'ready');
 assert.equal(callReady.target.cue.id, 'lx2');
 // 0.4s after lx2 (at 5s) -> GO phase held for 1.2s!
 const callGo = run('computeShowLightCall(buildShowCueSheet(show(), buildShowLineup(show())), 0, 5.4, true, 1, 0)');
 assert.equal(callGo.phase, 'go');
 assert.equal(callGo.target.cue.id, 'lx2');

 // Open Show Mode, test Lock, Readiness Check, and seamless auto-advance
 await h.api.action('mode-show');
 assert(h.$('#workspace').classList.contains('show-mode'));
 assert(h.$('#showPanel').innerHTML.includes('Act I Finale'));
 await h.api.action('show-readiness');
 assert(h.$('#showPanel').innerHTML.includes('show-readiness-box'));
 await h.api.action('show-lock');
 assert.equal(run('showModeLocked'), true);
 await h.api.action('show-song:q2');
 assert.equal(run('songId'), 'q', 'Live Lock prevents accidental song switching');
 await h.api.action('show-lock');
 await h.api.action('show-join');
 assert(h.api.state().current >= 14.9 && h.api.state().playing, 'Transition rehearsal jumps to last 5 seconds and plays');
 // Advancing past end of song 1 seamlessly switches to song 2!
 h.api.advance(6);
 await new Promise(r => setImmediate(r));
 assert.equal(run('songId'), 'q2', 'Show Run-Through seamlessly advances to next song');
 assert(h.api.state().playing, 'Internal song load must not cancel continuous playback');
 assert(!h.$('#showStage').innerHTML.includes('id="shadow"'), 'Run and editor must not share a filter ID');
 await run("jumpShowToSong('q', 2, true)");
 assert(h.api.state().playing && h.api.state().current === 2, 'Cross-song pre-roll resumes at requested time');
 await h.api.action('show-exit');
 await h.api.switchSong('q');

 // =========================================================================
 // 7. Tier-2 Extras: Universal 2.5D Round-Trip, Floating PiP, Singing Filter, Center Align
 // =========================================================================
 // 2.5D projection & exact unproject25D floor round-trip
 const origPt = { x: 18.5, y: -12.3 };
 const proj = run(`project25D(${origPt.x}, ${origPt.y}, 0, show().stage)`);
 const back = run(`unproject25D(${proj.x}, ${proj.y}, show().stage)`);
 assert(Math.abs(back.x - origPt.x) < 0.15 && Math.abs(back.y - origPt.y) < 0.15, '2.5D unproject round-trips floor coordinates accurately');

 await h.api.action('stage-25d');
 assert.equal(run('stageView25D'), true);
 run("inspectObject('move', song().cues[0].moves[0].id)");
 assert(h.$('#stage').innerHTML.includes('data-handle="0:point"'), 'Projected paths retain editable handles');
 await h.api.action('zoom-in');
 assert.equal(run('zoom'), 1.2);
 await h.api.action('zoom-reset');
 assert.equal(run('zoom'), 1);
 assert(h.$('#stage').innerHTML.includes('id="scene25d"'), '2.5D view renders perspective stage');
 await h.api.action('stage-25d');
 assert.equal(run('stageView25D'), false);

 // Center-align formation tool
 run('selected=["a","b"];inspect={type:"group"};tool="initial";');
 q().initial.a = { x: 10, y: 0 };
 q().initial.b = { x: 30, y: 0 };
 await h.api.action('human-center-horizontal');
 assert.equal(q().initial.a.x, -10);
 assert.equal(q().initial.b.x, 10);

 // Singing "My Lines Only" + Print Personal Script modal
 q().lyrics = [
  { id: 'l1', start: 0, end: 4, text: 'Actor A solo', speakerIds: ['a'] },
  { id: 'l2', start: 4, end: 8, text: '[合唱] Ensemble line' }
 ];
 await h.api.action('mode-sing');
 h.api.setSingingRoles(['a', 'tag:合唱']);
 h.api.renderAll();
 for (const action of ['sing-my-only', 'sing-print-script', 'sing-record']) {
  assert(h.$('#singingTools').innerHTML.includes('data-action="' + action + '"'), action + ' is reachable from the toolbar');
 }
 await h.api.action('sing-my-only');
 assert(h.$('#singingList').innerHTML.includes('Actor A solo'));
 run("singingNotes.set('l1', {mine:true,text:'Breathe here'})");
 await h.api.action('sing-print-script');
 assert(h.$('#dialog').open && h.$('#dialogBody').innerHTML.includes('personal-script-sheet'));
 assert(h.$('#dialogBody').innerHTML.includes('Breathe here'), 'Script includes personal notes');
 assert(h.$('#dialogBody').innerHTML.includes('is-mine'), 'Script applies the same role matching as the lyrics');
 assert(h.$('#dialogBody').innerHTML.includes('合唱'), 'Personal script resolves tag: roles cleanly');
 assert(!h.$('#dialogBody').innerHTML.includes('未知对象'), 'Personal script never prints unknown object for tag roles');
 run('closeModal()');
 await h.api.action('sing-my-only');
 let grantMic, stopped = 0;
 const previousNavigator = h.ctx.navigator;
 h.ctx.navigator = {mediaDevices:{getUserMedia:()=>new Promise(resolve=>{grantMic=resolve;})}};
 h.ctx.MediaRecorder = class {};
 const pendingRecord = run('toggleSingRecorder()');
 await h.api.action('sing-exit');
 grantMic({getTracks:()=>[{stop:()=>stopped++}]});
 await pendingRecord;
 assert.equal(stopped,1,'A late microphone permission grant is released after leaving practice');
 h.ctx.navigator=previousNavigator;
 delete h.ctx.MediaRecorder;

 // =========================================================================
 // 7b. Regression Suite: Single-Click Pause Races, Dual-Origin PiP Sync, 2.5D Audience & Undo
 // =========================================================================
 // (1) Pause during pending audio load cancels play in ONE click (no double-click needed)
 q().audio = { file: 'assets/pending.mp3', originalName: 'pending.mp3' };
 run('audioState = "loading"; audioReady = new Promise(r => { globalThis._resolvePendingAudio = r; });');
 const pendingPlay = h.api.action('play');
 assert.equal(run('playStarting'), true, 'playStarting is active while waiting for audio');
 assert.equal(h.$('#playButton').textContent, 'Ⅱ', 'Play button switches to pause icon immediately');
 await h.api.action('play'); // single click to pause!
 assert.equal(run('playStarting'), false);
 assert.equal(run('playing'), false);
 assert.equal(h.$('#playButton').textContent, '▶');
 run('audioState = "none"; q = song(); q.audio = null; globalThis._resolvePendingAudio(false);');
 await pendingPlay;
 assert.equal(run('playing'), false, 'Stale audioReady resolution cannot resume after single-click pause');

 // (2) Pause during StagebookMixer suspended AudioContext.resume() cancels cleanly in ONE click
 run(`
  (() => {
   const fakeCtx = {
    state: 'suspended',
    currentTime: 0,
    resume: () => new Promise(r => { globalThis._resolveCtxResume = () => { fakeCtx.state = 'running'; r(); }; }),
    createGain: () => ({ gain: { value: 1, setTargetAtTime() {} }, connect(x) { return x; }, disconnect() {} }),
    createWaveShaper: () => ({ curve: null, connect(x) { return x; } }),
    createAnalyser: () => ({ fftSize: 1024, connect(x) { return x; }, getFloatTimeDomainData() {} }),
    createBufferSource: () => ({ buffer: null, playbackRate: { value: 1 }, connect() {}, start() { globalThis._mixerStarted = (globalThis._mixerStarted || 0) + 1; }, stop() {}, disconnect() {} }),
    decodeAudioData: async () => globalThis._fakeBuf,
    destination: {}
   };
   globalThis.AudioContext = function() { return fakeCtx; };
   globalThis._fakeBuf = { duration: 15, sampleRate: 44100, numberOfChannels: 1, length: 4410, getChannelData: () => new Float32Array(4410) };
   globalThis._mixerStarted = 0;
  })();
 `);
 {
  const sObj = s(), qObj = q();
  const assetKey = `shows/${sObj.id}/songs/${qObj.id}/assets/stem-race.mp3`;
  qObj.stems = { lead: { file: 'assets/stem-race.mp3', originalName: 'race.mp3' } };
  qObj.stemMix = C.defaultStemMix();
  h.ctx._raceAssetKey = assetKey;
  run('resources.set(globalThis._raceAssetKey, { size: 16, lastModified: 1, arrayBuffer: async () => new Uint8Array(16).buffer });');
  await h.ctx.StagebookMixer.loadStemsForCurrentSong();
  assert.equal(h.ctx.StagebookMixer.isStemsActive(), true, 'Stems loaded for ctx.resume race test');
  const startPromise = h.ctx.StagebookMixer.startPlayback(0, 1);
  h.ctx.StagebookMixer.stopPlayback(); // Pause before ctx.resume() resolves!
  run('globalThis._resolveCtxResume && globalThis._resolveCtxResume()');
  const started = await startPromise;
  assert.equal(started, false, 'Cancelled startPlayback returns false after stale ctx.resume');
  assert.equal(run('globalThis._mixerStarted'), 0, 'No AudioBufferSourceNode starts after single-click pause during ctx.resume');
  delete qObj.stems;
  delete qObj.stemMix;
  run('resources.delete(globalThis._raceAssetKey);');
  await h.ctx.StagebookMixer.loadStemsForCurrentSong();
 }

 // (3) Pause clears singleStepEnd leaked from human-preview
 h.api.selectStep('c1');
 await h.api.action('human-preview');
 assert.equal(h.api.state().playing, true);
 await h.api.action('play');
 assert.equal(h.api.state().playing, false);
 assert.equal(run('singleStepEnd'), null, 'Pausing clears singleStepEnd cleanly');

 // (4) Reminder lighting bar does NOT thrash DOM innerHTML on unchanged 30Hz ticks
 await h.api.action('mode-reminder');
 const barNode = h.$('#reminderLightingBar');
 let barWrites = 0;
 const origHtml = barNode.innerHTML;
 const desc = Object.getOwnPropertyDescriptor(h.Node.prototype, 'innerHTML');
 Object.defineProperty(barNode, 'innerHTML', {
  get() { return desc.get.call(this); },
  set(v) { barWrites++; desc.set.call(this, v); }
 });
 run('updateReminder(); updateReminder(); updateReminder();');
 assert.equal(barWrites, 0, 'Unchanged reminder lighting bar never rewrites innerHTML during 30Hz playback ticks');
 delete barNode.innerHTML;
 barNode.innerHTML = origHtml;
 await h.api.action('reminder-exit');

 // (5) Show Mode single-click pause cancels in-flight advanceShowToNextSong
 await h.api.action('mode-show');
 run('showAdvancing = true;');
 await h.api.action('show-play');
 assert.equal(run('showAdvancing'), false, 'Single click on show-play cancels pending song advance');
 await h.api.action('show-exit');

 // (6) lightingScenes deep-cloned for Undo isolation
 run('mutate(() => { show().lightingScenes = [{ id: "C99", name: "Custom", action: "fade", fadeMs: 500, color: "#ff00aa", zones: ["FC"], foh: 50, wash: 50, spot: 0, spotTarget: "off", actorId: null, fader: "", note: "" }]; });');
 run('mutate(() => { show().lightingScenes[0].name = "Mutated"; });');
 h.api.undo();
 assert.equal(s().lightingScenes[0].name, 'Custom', 'Undo restores lightingScenes cleanly without shared-reference corruption');
 h.api.undo();

 // (7) 2.5D non-south audience projection places audience downstage (+depth)
 for (const dir of ['north', 'south', 'east', 'west']) {
  s().stage.audience = dir;
  const b = C.stageBounds(s().stage);
  const audWorld = run(`stage25DAudiencePoint(show().stage, StageCore.stageBounds(show().stage))`);
  const audProj = run(`project25D(${audWorld.x}, ${audWorld.y}, 0, show().stage, 1)`);
  assert(audProj.depth > 0, `2.5D audience direction "${dir}" projects to downstage (+depth), got ${audProj.depth}`);
 }
 s().stage.audience = 'south';

 // (8) Simultaneous Video PiP with Free Dual-Origin Alignment (Video Origin + Stagebook Origin)
 q().rehearsalVideo = { name: 'rehearsal.mp4', file: 'assets/rehearsal.mp4', mimeType: 'video/mp4', width: 1280, height: 720, bytes: 1024, duration: 120 };
 h.api.seek(5);
 await h.api.action('pip-toggle');
 assert.equal(run('refPipOpen'), true);
 assert(h.$('#refVideoPip').innerHTML.includes('refPipVideoSlider'), 'PiP mounts Video Origin slider');
 assert(h.$('#refVideoPip').innerHTML.includes('refPipStageSlider'), 'PiP mounts Stagebook Origin slider');

 // Drag Video Origin slider to 48.5s while Stagebook stays at 5.0s -> offset = +43.5s (beyond old ±30s limit!)
 const vSlider = h.$('#refPipVideoSlider');
 const sSlider = h.$('#refPipStageSlider');
 const pipPlayer = h.$('#refPipPlayer');
 pipPlayer.duration = 120;
 pipPlayer.currentTime = 5;
 pipPlayer.paused = true;
 pipPlayer.pause = () => { pipPlayer.paused = true; pipPlayer._pauses = (pipPlayer._pauses || 0) + 1; };
 pipPlayer.play = async () => { pipPlayer.paused = false; };
 vSlider.onpointerdown();
 vSlider.value = '48.5';
 vSlider.oninput();
 vSlider.onpointerup();
 assert.equal(h.api.state().current, 5, 'Dragging video origin does not move Stagebook clock');
 assert.equal(run('getRefPipOffset()'), 43.5, 'Offset supports values well beyond ±30s');
 assert.equal(pipPlayer.currentTime, 48.5);

 // Now drag Stagebook Origin slider to 12.0s while Video stays locked on 48.5s -> offset = 36.5s!
 sSlider.onpointerdown();
 sSlider.value = '12';
 sSlider.oninput();
 sSlider.onpointerup();
 assert.equal(h.api.state().current, 12, 'Dragging Stagebook origin moves Stagebook clock');
 assert.equal(pipPlayer.currentTime, 48.5, 'Video stays locked on chosen frame while scrubbing Stagebook origin');
 assert.equal(run('getRefPipOffset()'), 36.5, 'Offset recomputes as anchorVideoTime - stageTime');

 // Negative offset (video starts 10s later than Stagebook) shows wait badge when current < 10s
 run('setRefPipOffset(-10)');
 h.api.seek(3);
 run('syncRefPipVideo(true)');
 assert.equal(pipPlayer.currentTime, 0, 'Video holds at 00:00 while waiting for negative offset start');
 assert(!h.$('#refPipWaitBadge').classList.contains('hidden'), 'Wait badge shows countdown when video starts later');
 // Unconditional pause even if paused flag transiently true
 const priorPauses = pipPlayer._pauses || 0;
 pipPlayer.paused = true;
 h.api.seek(15);
 run('syncRefPipVideo(true)');
 assert(pipPlayer._pauses > priorPauses, 'syncRefPipVideo unconditionally calls pause() when Stagebook is paused');

 // Fixed per-song calibration setting & collapsible sliders
 assert.equal(run('refPipCalibrating'), true, 'Uncalibrated video starts with calibration sliders open');
 assert.equal(q().rehearsalVideo.syncOffset, -10, 'Calibration offset persists as a fixed per-song setting');
 assert.equal(C.checkStructure(h.api.state().lib), h.api.state().lib, 'Schema validates persisted rehearsalVideo.syncOffset');
 const badOffLib = C.clone(h.api.state().lib);
 badOffLib.shows[0].songs[0].rehearsalVideo.syncOffset = 9999;
 assert.throws(() => C.checkStructure(badOffLib), 'Out-of-range syncOffset rejected by schema');
 await h.api.action('pip-calibrate-done');
 assert.equal(run('refPipCalibrating'), false, 'Finishing calibration collapses the two sliders');
 assert(h.$('#refPipCalibration').classList.contains('hidden'), 'Calibration drawer stays hidden after finishing');
 assert(h.$('#refPipCalBtn').textContent.includes('-10.0s'), 'Header badge shows fixed sync point when collapsed');
 // Closing and re-opening a calibrated video keeps sliders collapsed
 await h.api.action('pip-close');
 run('refPipCalSongKey = "";');
 await h.api.action('pip-toggle');
 assert.equal(run('refPipCalibrating'), false, 'Re-opening calibrated video keeps sliders collapsed');
 // Re-open calibration anytime via header button
 await h.api.action('pip-calibrate');
 assert.equal(run('refPipCalibrating'), true, 'Clicking sync badge re-opens calibration sliders on demand');
 await h.api.action('pip-calibrate-done');

 // Smooth playback sync: small/medium drift uses playbackRate glide instead of hard-seeking every tick!
 run('setRefPipOffset(0)');
 h.api.seek(10);
 pipPlayer.readyState = 4;
 pipPlayer.seeking = false;
 pipPlayer.playbackRate = 1;
 pipPlayer.currentTime = 10.35; // 0.35s ahead -> should gently slow rate to 0.94 WITHOUT hard seeking!
 run('playing = true; refPipLastHardSeekAt = performance.now(); syncRefPipVideo(false);');
 assert.equal(pipPlayer.currentTime, 10.35, 'Moderate drift uses smooth rate glide without hard seek stutter');
 assert(pipPlayer.playbackRate < 1, 'Ahead video gently slows playbackRate to glide back in sync');
 // Active seeking blocks redundant seek storms even on larger drift
 pipPlayer.seeking = true;
 pipPlayer.currentTime = 15.0;
 run('refPipLastHardSeekAt = 0; syncRefPipVideo(false);');
 assert.equal(pipPlayer.currentTime, 15.0, 'In-flight seeking is never interrupted by redundant sync seeks');
 pipPlayer.seeking = false;
 run('playing = false; syncRefPipVideo(false);');

 vSlider.onpointerdown();
 vSlider.onpointercancel();
 assert.equal(run('refPipDragging'),null,'Cancelled video slider releases sync');
 await h.api.action('mode-sing');
 run('playing=true;syncRefPipVideo();playing=false;');
 assert.equal(pipPlayer.paused,true,'Reference audio stays paused when the stage is hidden');
 await h.api.action('sing-exit');
 await h.api.action('pip-close');
 delete q().rehearsalVideo;

 // =========================================================================
 // 8. Zero Missing Translations Across All 4 Languages (en, zh-TW, es, ja)
 // =========================================================================
 for (const lang of ['en', 'zh-TW', 'es', 'ja']) {
  h.api.setInterfaceLanguage(lang);
  h.api.select();
  q().rehearsalVideo = { name: 'demo.mp4', file: 'assets/demo.mp4', mimeType: 'video/mp4', width: 1280, height: 720, bytes: 1024, duration: 90 };
  run('refPipOpen = true; refPipCalibrating = true; setRefPipOffset(12.5); setRefPipOffset(-8.5); setRefPipOffset(0);');
  await h.api.action('pip-calibrate-done');
  h.api.renderAll();
  run('refPipOpen = false; delete song().rehearsalVideo;');
  h.api.renderAll();
  await h.api.action('mode-reminder');
  await h.api.action('reminder-exit');
  await h.api.action('mode-show');
  await h.api.action('show-readiness');
  await h.api.action('show-exit');
  await h.api.action('mixer');
  run('closeModal()');
  await h.api.action('mode-sing');
  await h.api.action('sing-print-script');
  run('closeModal()');
  await h.api.action('sing-exit');
  assert.deepEqual([...h.ctx.StageI18n.missing], [], `Zero missing Stage Suite translations in ${lang}`);
 }

 console.log('PASS: Tier-1 & Tier-2 Stage Suite (poses, pace safety alerts, wing queueing, visual lighting desk + follow-spot + presets, offline stem mixer + RMS scanner, continuous show run-through + Calling GO + auto-advance + lock, universal 2.5D projection, PiP video, singing script/filter, center-align, and 4-language i18n)');
})().catch(error => { console.error(error); process.exitCode = 1; });
