'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./app-harness.cjs');

const run = (h, code) => vm.runInContext(code, h.ctx);
const song = (h) => h.api.state().lib.shows[0].songs[0];

(async () => {
  // 1. 3-role top switcher + Cast sub-bar state tracking
  let h = createApp();
  assert(!h.document.body.classList.contains('cast-mode-active'));
  assert(h.$('#castSubBar').classList.contains('hidden'));
  assert.equal(h.$('#editMode').getAttribute('aria-pressed'), 'true');
  assert.equal(h.$('#castModeTab').getAttribute('aria-pressed'), 'false');

  await h.api.action('mode-cast');
  assert(h.document.body.classList.contains('cast-mode-active'));
  assert(!h.$('#castSubBar').classList.contains('hidden'));
  assert.equal(h.$('#castModeTab').getAttribute('aria-pressed'), 'true');
  assert.equal(h.$('#rehearseMode').getAttribute('aria-pressed'), 'true');

  await h.api.action('mode-sing');
  assert(h.document.body.classList.contains('cast-mode-active'));
  assert.equal(h.$('#singMode').getAttribute('aria-pressed'), 'true');

  await h.api.action('mode-edit');
  assert(!h.document.body.classList.contains('cast-mode-active'));
  assert(h.$('#castSubBar').classList.contains('hidden'));
  assert.equal(h.$('#editMode').getAttribute('aria-pressed'), 'true');

  // Re-entering Cast mode remembers lastCastMode ('sing')
  await h.api.action('mode-cast');
  assert.equal(h.$('#singMode').getAttribute('aria-pressed'), 'true');
  await h.api.action('mode-rehearse');
  assert.equal(h.$('#rehearseMode').getAttribute('aria-pressed'), 'true');

  // 2. Walkthrough trigger lyric + My Moves navigation + unified cast role sync to Sing
  h = createApp();
  const q = song(h);
  q.lyrics = [
    { id: 'l1', start: 1.5, end: 4.5, text: '[Actor a] Step into the light', notes: '' },
    { id: 'l2', start: 9.5, end: 13.0, text: '[Actor b] Hold the center', notes: '' }
  ];
  q.cues[1].moves.push({
    id: 'm2a',
    entityId: 'a',
    startOffset: 1,
    duration: 2,
    notes: 'Second cross',
    points: [{ x: 10, y: 0 }, { x: -10, y: 0 }]
  });
  h.api.seek(0);
  await h.api.action('mode-rehearse');
  run(h, "focusActor='a';if(typeof syncCastRoleToSinging==='function')syncCastRoleToSinging('a');renderAll();");
  const rehHTML = h.$('#inspector').innerHTML;
  assert(rehHTML.includes('rehearsal-trigger-lyric'), 'Next-move card displays trigger lyric');
  assert(rehHTML.includes('Step into the light'), 'Trigger lyric matches upcoming move time');
  assert(rehHTML.includes('data-action="rehearsal-next-move"'), 'My Moves next button rendered');
  assert(rehHTML.includes('data-action="rehearsal-prev-move"'), 'My Moves prev button rendered');

  await h.api.action('rehearsal-next-move');
  assert.equal(h.api.state().current, 2, 'Jump to actor first move start');
  await h.api.action('rehearsal-next-move');
  assert.equal(h.api.state().current, 11, 'Jump to actor second move start');
  await h.api.action('rehearsal-prev-move');
  assert.equal(h.api.state().current, 2, 'Jump back to actor first move start');

  // Switch role via dropdown -> auto-syncs into Sing mode
  const roleSel = h.$('#stageRehearsalRole');
  roleSel.id = 'stageRehearsalRole';
  roleSel.value = 'b';
  for (const fn of h.document.listeners.change || []) await fn({ target: roleSel });
  await h.api.action('mode-sing');
  assert.deepEqual(Array.from(h.api.singingState().roles), ['b'], 'Switching actor role in Walkthrough syncs to Sing mode');
  await h.api.action('mode-edit');

  // 3. 1-click Lyric -> Blocking step creation (+ 走台)
  h = createApp();
  const q3 = song(h);
  q3.lyrics = [{ id: 'ly1', start: 6.4, end: 9.0, text: '[Actor a] Turn and face front', notes: '' }];
  h.api.renderAll();
  assert(h.$('#lyricsList').innerHTML.includes('data-action="lyrics-add-cue:ly1"'), 'Edit lyrics dock exposes 1-click + Step button');
  const cuesBefore = q3.cues.length;
  await h.api.action('lyrics-add-cue:ly1');
  assert.equal(q3.cues.length, cuesBefore + 1);
  const createdCue = q3.cues.find((c) => Math.abs(c.at - 6.4) < 1e-6);
  assert(createdCue, 'Created cue at lyric start time');
  assert.equal(createdCue.title, 'Turn and face front', 'Strips [Role] prefix for clean cue title');
  h.api.undo();
  assert.equal(song(h).cues.length, cuesBefore, 'One undo removes lyric-created cue');

  // Rehearsal mode protects against lyrics-add-cue
  h.api.setRehearsal(true);
  await h.api.action('lyrics-add-cue:ly1');
  assert.equal(song(h).cues.length, cuesBefore, 'Rehearsal mode blocks lyric-add-cue');
  h.api.setRehearsal(false);

  // 4. Floating multi-select formation bar + Arc alignment + Mirror L/R
  h = createApp();
  const s4 = h.api.state().lib.shows[0];
  const q4 = s4.songs[0];
  s4.actors.push({ id: 'c', name: 'Actor c', label: 'c', color: '#9c524b', notes: '' });
  q4.castIds.push('c');
  q4.initial.a = { x: -20, y: 0 };
  q4.initial.b = { x: 0, y: 0 };
  q4.initial.c = { x: 20, y: 0 };
  q4.cues[0].moves = [
    { id: 'ma', entityId: 'a', points: [{ x: -20, y: 0 }, { x: -20, y: 5 }] },
    { id: 'mb', entityId: 'b', points: [{ x: 0, y: 0 }, { x: 0, y: 5 }] },
    { id: 'mc', entityId: 'c', points: [{ x: 20, y: 0 }, { x: 20, y: 5 }] }
  ];
  run(h, "selected=['a','b','c'];inspect={type:'group',id:'a'};selectedCue='c1';stagePhase='end';renderAll();");
  assert(!h.$('#stageFormationBar').classList.contains('hidden'), 'Formation bar appears when 2+ actors selected');
  assert(h.$('#stageFormationBar').innerHTML.includes('human-align-arc'));
  assert(h.$('#stageFormationBar').innerHTML.includes('human-mirror-horizontal'));

  await h.api.action('human-align-arc');
  const pa = h.C.cuePosition(song(h), 'c1', 'a');
  const pb = h.C.cuePosition(song(h), 'c1', 'b');
  const pc = h.C.cuePosition(song(h), 'c1', 'c');
  assert(pb.y < pa.y && pb.y < pc.y, 'Arc bows upstage (away from south audience) for clear sightlines');
  assert(Math.abs(pa.y - pc.y) < 0.2, 'Arc ends are symmetric in depth');
  h.api.undo();
  assert.equal(h.C.cuePosition(song(h), 'c1', 'b').y, 5, 'Arc alignment is single-step undoable');

  // Mirror L/R
  run(h, "selected=['a'];inspect={type:'entity',id:'a'};renderAll();");
  assert(h.$('#stageFormationBar').classList.contains('hidden'), 'Formation bar hides when <2 actors selected');
  run(h, "selected=['a','b'];inspect={type:'group',id:'a'};renderAll();");
  await h.api.action('human-mirror-horizontal');
  assert.equal(h.C.cuePosition(song(h), 'c1', 'a').x, 20, 'Mirror L/R flips X across stage center');
  h.api.undo();
  assert.equal(h.C.cuePosition(song(h), 'c1', 'a').x, -20);

  // 5. Blank-song 3-step coach overlay (shows only on 0 cues, dismissible, auto-hides after step created)
  h = createApp();
  const q5 = song(h);
  q5.cues = [];
  run(h, "selected=[];selectedCue=null;inspect={type:'song',id:songId};renderAll();");
  assert(!h.$('#emptySongCoach').classList.contains('hidden'), 'Blank-song coach appears when song has 0 cues');
  assert(h.$('#emptySongCoach').innerHTML.includes('human-next-step'));
  await h.api.action('human-dismiss-coach');
  assert(h.$('#emptySongCoach').classList.contains('hidden'), 'Blank-song coach can be dismissed');

  // Fresh blank song: adding first step automatically hides coach
  run(h, "emptyCoachDismissed.clear();renderAll();");
  assert(!h.$('#emptySongCoach').classList.contains('hidden'));
  await h.api.action('human-next-step');
  assert(h.$('#emptySongCoach').classList.contains('hidden'), 'Coach auto-hides once a cue exists');

  // 6. Rehearsal Video synced lyric bar & lyric jump
  h = createApp();
  const q6 = song(h);
  q6.lyrics = [
    { id: 'vl1', start: 2, end: 5, text: 'Video line one', notes: '' },
    { id: 'vl2', start: 10, end: 14, text: 'Video line two', notes: '' }
  ];
  const player = h.$('#songVideoPlayer');
  Object.assign(player, { duration: 30, currentTime: 3, paused: true, seeking: false, pause() { this.paused = true; }, load() {}, removeAttribute() {} });
  q6.rehearsalVideo = { file: 'assets/v.mp4', name: 'rehearsal.mp4', mimeType: 'video/mp4', width: 1280, height: 720, duration: 30, bytes: 1024 };
  await h.api.action('mode-song-video');
  run(h, "songVideoSource.ready=true;updateSongVideoTransport();");
  assert(!h.$('#songVideoLyricBar').classList.contains('hidden'), 'Video lyric bar shows when song has lyrics');
  assert(h.$('#songVideoLyricText').textContent.includes('Video line one'));
  assert(h.$('#songVideoLyricJump').innerHTML.includes('vl2'));
  const jumpEl = h.$('#songVideoLyricJump');
  jumpEl.value = 'vl2';
  for (const fn of jumpEl.listeners.change || []) fn({ target: jumpEl });
  assert.equal(player.currentTime, 10, 'Selecting lyric jumps rehearsal video timestamp');
  assert(h.$('#songVideoLyricText').textContent.includes('Video line two'));

  // 7. Zero missing translations across all 4 non-default languages on all new UI surfaces
  for (const lang of ['en', 'zh-TW', 'es', 'ja']) {
    const hLang = createApp();
    hLang.api.setInterfaceLanguage(lang);
    const qL = song(hLang);
    qL.lyrics = [{ id: 'lx', start: 1.5, end: 4, text: 'Lyric text', notes: '' }];
    run(hLang, "selected=['a','b'];inspect={type:'group',id:'a'};renderAll();");
    await hLang.api.action('mode-rehearse');
    await hLang.api.action('mode-edit');
    qL.cues = [];
    run(hLang, "selected=[];selectedCue=null;inspect={type:'song',id:songId};renderAll();");
    assert.deepEqual(Array.from(run(hLang, 'StageI18n.missing')), [], `Zero missing translations in ${lang}`);
  }

  console.log('PASS: 3-role switcher + cast sub-bar, rehearsal trigger lyrics & My Moves nav, unified actor->sing role sync, 1-click lyric-to-blocking, floating arc/mirror formation bar, blank-song coach, rehearsal video synced lyrics & 5-language completeness');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
