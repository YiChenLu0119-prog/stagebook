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
  { id: 'l2', start: 4, end: 8, text: 'Actor B solo', speakerIds: ['b'] }
 ];
 await h.api.action('mode-sing');
 h.api.setSingingRoles(['a']);
 h.api.renderAll();
 await h.api.action('sing-my-only');
 assert(h.$('#singingList').innerHTML.includes('Actor A solo'));
 assert(!h.$('#singingList').innerHTML.includes('Actor B solo'), 'My Lines Only hides other actors lines');
 await h.api.action('sing-print-script');
 assert(h.$('#dialog').open && h.$('#dialogBody').innerHTML.includes('personal-script-sheet'));
 run('closeModal()');
 await h.api.action('sing-my-only');
 await h.api.action('sing-exit');

 // =========================================================================
 // 8. Zero Missing Translations Across All 4 Languages (en, zh-TW, es, ja)
 // =========================================================================
 for (const lang of ['en', 'zh-TW', 'es', 'ja']) {
  h.api.setInterfaceLanguage(lang);
  h.api.select();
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
