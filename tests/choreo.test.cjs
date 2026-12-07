'use strict';
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createApp } = require('./app-harness.cjs');

const run = (h, code) => vm.runInContext(code, h.ctx);
const song = (h) => h.api.state().lib.shows[0].songs[0];

(async () => {
  // 1. Strict optional facing: ZERO arrows when unset, clean opt-in & clear!
  let h = createApp();
  let q = song(h);
  assert.equal(h.C.facing(q, 'a', 0), null, 'Unset facing returns null');
  assert.equal(h.C.facing(q, 'a', 5), null, 'Unset facing stays null during playback');
  assert(!h.$('#stage').innerHTML.includes('data-facing-handle'), 'Stage shows zero facing handles when unused');
  assert(!h.$('#stage').innerHTML.includes('<polygon'), 'Stage shows zero facing arrows when unused');
  assert(!h.$('#bottomContent').innerHTML.includes('choreo-lane'), 'Timeline hides detail lane when unused');

  // Set facing on Actor A -> arrow & handle appear
  await h.api.action('choreo-face:90');
  assert.equal(h.C.facing(song(h), 'a', 10), 90, 'Facing set to 90 (audience/south)');
  assert(h.$('#stage').innerHTML.includes('<polygon'), 'Facing arrow renders once explicitly set');
  assert(h.$('#stage').innerHTML.includes('data-facing-handle="a"'), 'Facing drag handle renders when single actor has facing');

  // Clear facing -> returns to clean unadorned dot!
  await h.api.action('choreo-face-clear');
  assert.equal(h.C.facing(song(h), 'a', 10), null, 'Clearing facing restores null');
  assert(!h.$('#stage').innerHTML.includes('data-facing-handle'), 'Facing handle disappears after clearing');

  // 2. Smooth 360° turn animation
  await h.api.action('choreo-spin-self:1');
  const midTurn = h.C.facingState(song(h), 'a', 0.4);
  assert(midTurn.angle !== null, 'Self-spin gives facing angle');
  assert(midTurn.turning && midTurn.turning.dir === 1, 'Self-spin exposes clockwise turning state');

  // 3. Partner Hold + Synced Walking Drag + Alt single-actor override + Release!
  h = createApp();
  q = song(h);
  q.initial.a = { x: -10, y: 0 };
  q.initial.b = { x: 10, y: 0 };
  q.cues[0].moves = [
    { id: 'ma', entityId: 'a', points: [{ x: -10, y: 0 }, { x: -10, y: 0 }] },
    { id: 'mb', entityId: 'b', points: [{ x: 10, y: 0 }, { x: 10, y: 0 }] }
  ];
  run(h, "selected=['a','b'];inspect={type:'group',id:'a'};selectedCue='c1';stagePhase='end';renderAll();");
  assert(h.$('#stageFormationBar').innerHTML.includes('data-action="choreo-hold"'), '2-actor selection shows Hold hands button');
  assert(h.$('#stageFormationBar').innerHTML.includes('data-action="choreo-hug"'), '2-actor selection shows Hug button');
  assert(h.$('#stageFormationBar').innerHTML.includes('data-action="choreo-spin-dialog"'), '2-actor selection shows Spin button');

  await h.api.action('choreo-hold');
  assert.equal(song(h).partnerLinks.length, 1);
  assert.equal(song(h).partnerLinks[0].type, 'hold');
  assert.equal(song(h).partnerLinks[0].end, null);
  assert(h.$('#stageFormationBar').innerHTML.includes('data-action="choreo-release"'), 'Active hold flips button to Release');
  assert(h.$('#stage').innerHTML.includes('data-choreo-inspect="link:'), 'Hand-holding bridge renders on stage');
  assert(!h.$('#bottomContent').innerHTML.includes('choreo-lane'), 'No separate detail lane: partner hold binds directly inside actor rows');
  assert(h.$('#bottomContent').innerHTML.includes('choreo-hold') && h.$('#bottomContent').innerHTML.includes('data-choreo-actor="a"') && h.$('#bottomContent').innerHTML.includes('data-choreo-actor="b"'), 'Hold clip renders inside both Actor A and Actor B rows');

  // Drag Actor A alone while holding hands -> Actor B moves in lockstep!
  function dragActor(app, id, from, to, altKey = false) {
    const actor = new app.Node();
    actor.dataset.entity = id;
    actor.closest = (s) => (s === '[data-entity]' ? actor : null);
    let pt = from;
    run(app, `svgPoint=()=>({x:${from.x},y:${from.y}});`);
    for (const fn of app.$('#stage').listeners.pointerdown || []) fn({ button: 0, target: actor, clientX: from.x, clientY: from.y, pointerId: 1, altKey });
    run(app, `svgPoint=()=>({x:${to.x},y:${to.y}});`);
    for (const fn of app.$('#stage').listeners.pointermove || []) fn({ clientX: to.x, clientY: to.y, altKey });
    for (const fn of app.$('#stage').listeners.pointerup || []) fn({});
  }
  run(h, "selected=['a'];inspect={type:'entity',id:'a'};renderAll();");
  dragActor(h, 'a', { x: -10, y: 0 }, { x: 0, y: 5 }, false);
  assert.equal(h.C.cuePosition(song(h), 'c1', 'a').x, 0);
  assert.equal(h.C.cuePosition(song(h), 'c1', 'b').x, 20, 'Held partner B moved synchronously by +10 X!');
  assert.equal(h.C.cuePosition(song(h), 'c1', 'b').y, 5, 'Held partner B moved synchronously by +5 Y!');

  // Drag Actor A with Alt held -> ONLY Actor A moves!
  dragActor(h, 'a', { x: 0, y: 5 }, { x: -4, y: 5 }, true);
  assert.equal(h.C.cuePosition(song(h), 'c1', 'a').x, -4);
  assert.equal(h.C.cuePosition(song(h), 'c1', 'b').x, 20, 'Alt-drag adjusts only Actor A without moving partner');

  // Release hold at cue 2 (t = 10) -> dragging at cue 2 moves only A
  h.api.selectStep('c2');
  run(h, "selected=['a','b'];inspect={type:'group',id:'a'};renderAll();");
  await h.api.action('choreo-release');
  assert.equal(song(h).partnerLinks[0].end, 10, 'Hold ended cleanly at t=10');

  // 4. Partner Hug visual pull-in & embrace halo
  h = createApp();
  q = song(h);
  q.initial.a = { x: -12, y: 0 };
  q.initial.b = { x: 12, y: 0 };
  q.cues = [];
  run(h, "selected=['a','b'];inspect={type:'group',id:'a'};current=2;stagePhase='live';renderAll();");
  await h.api.action('choreo-hug');
  const hugLink = song(h).partnerLinks[0];
  assert.equal(hugLink.type, 'hug');
  const pA_base = h.C.position(song(h), 'a', 3.2);
  const pA_hug = h.C.visualPosition(song(h), 'a', 3.2);
  const pB_hug = h.C.visualPosition(song(h), 'b', 3.2);
  assert.equal(pA_base.x, -12, 'Hug never corrupts base route coordinates');
  assert(pA_hug.x > -12 && pB_hug.x < 12, 'Visual hug gently pulls partners together');
  h.api.seek(3.2);
  assert(h.$('#stage').innerHTML.includes('<ellipse'), 'Hug renders embrace halo on stage');

  // 5. Partner Spins: pivot A vs pivot Midpoint + Half-turn persistence!
  h = createApp();
  q = song(h);
  q.initial.a = { x: -10, y: 0 };
  q.initial.b = { x: 10, y: 0 };
  q.cues = [];
  run(h, "addPartnerSpin('a','b',{pivot:'a',turns:1,duration:4,keepHold:true});");
  const spinMid = h.C.position(song(h), 'b', 2); // halfway through 1 full turn -> 180 deg around A(-10,0) -> (-30,0)
  const spinAnchor = h.C.position(song(h), 'a', 2);
  assert(Math.abs(spinAnchor.x - (-10)) < 0.05 && Math.abs(spinAnchor.y) < 0.05, 'Pivot actor A stays stationary');
  assert(Math.abs(spinMid.x - (-30)) < 0.2 && Math.abs(spinMid.y) < 0.2, 'Partner B orbits smoothly 180° around A at midpoint');

  // Midpoint half-turn (0.5): A(-10,0) & B(10,0) swap cleanly and stay swapped!
  h = createApp();
  q = song(h);
  q.initial.a = { x: -10, y: 0 };
  q.initial.b = { x: 10, y: 0 };
  q.cues = [];
  run(h, "current=0;addPartnerSpin('a','b',{pivot:'mid',turns:0.5,duration:4,keepHold:true});");
  const aAfter = h.C.position(song(h), 'a', 6);
  const bAfter = h.C.position(song(h), 'b', 6);
  assert(Math.abs(aAfter.x - 10) < 0.2, 'Half-turn midpoint spin swaps A to +10 and holds');
  assert(Math.abs(bAfter.x - (-10)) < 0.2, 'Half-turn midpoint spin swaps B to -10 and holds');

  // 6. Live Music Tap-to-Edit (🎹 听歌快编): Unified Dance (小涟漪) + Embedded Big Beat Ripples (大涟漪)!
  h = createApp();
  // When tapEditMode is OFF, pressing B does nothing
  h.api.handleEditingKey({ key: 'b', code: 'KeyB', target: h.document.body, preventDefault() {} });
  assert.equal(song(h).stageEffects, undefined, 'B key does nothing when Tap-to-Edit is OFF');

  await h.api.action('choreo-tap-toggle');
  assert(!h.$('#tapEditBar').classList.contains('hidden'), 'Tap-to-edit bar appears when toggled ON');
  h.api.preparePlayback();
  await h.api.play();
  assert.equal(h.api.state().playing, true);

  // Press D to start dancing (small ripples) -> advance -> press B twice (big ripples INSIDE same dance!) -> press D to stop!
  h.api.advance(1.0);
  h.api.handleEditingKey({ key: 'd', code: 'KeyD', target: h.document.body, preventDefault() {} });
  h.api.advance(1.5); // t = 2.5
  h.api.handleEditingKey({ key: 'b', code: 'KeyB', target: h.document.body, preventDefault() {} });
  assert.equal(h.api.state().playing, true, 'Tapping B during dance keeps music playing!');
  assert(h.$('#stage').innerHTML.includes('stroke-dasharray="1.8 1.2"'), 'Small dance ripples render during dancing state');
  assert(h.$('#stage').innerHTML.includes('#d89216'), 'Big golden beat-hit ripple bursts on top of dance state');
  h.api.advance(1.5); // t = 4.0
  h.api.handleEditingKey({ key: 'b', code: 'KeyB', target: h.document.body, preventDefault() {} });
  h.api.advance(1.0); // t = 5.0
  h.api.handleEditingKey({ key: 'd', code: 'KeyD', target: h.document.body, preventDefault() {} });

  assert.equal(song(h).stageEffects.length, 1, 'Dance state and its big beat hits live in ONE unified dance block!');
  const danceFx = song(h).stageEffects[0];
  assert.equal(danceFx.kind, 'dance');
  assert.equal(danceFx.beats.length, 2, 'Both B taps stored directly inside dance.beats');
  assert(Math.abs(danceFx.beats[0] - 2.5) < 0.2 && Math.abs(danceFx.beats[1] - 4.0) < 0.2);
  const timelineHtml = h.$('#bottomContent').innerHTML;
  assert(!timelineHtml.includes('choreo-lane'), 'No separate 细节与卡点 lane: actions live directly inside each actor row');
  assert(timelineHtml.includes('data-choreo-actor="a"') && timelineHtml.includes('data-choreo-beat="' + danceFx.id + ':0"'), 'Actor A row renders its dance bar and golden beat diamonds inline');

  // Consecutive B taps without pressing D first also auto-group into ONE unified dance+beats block!
  h.api.advance(5.0); // t = 10.0
  h.api.handleEditingKey({ key: 'b', code: 'KeyB', target: h.document.body, preventDefault() {} });
  h.api.advance(1.2); // t = 11.2
  h.api.handleEditingKey({ key: 'b', code: 'KeyB', target: h.document.body, preventDefault() {} });
  const autoDances = song(h).stageEffects.filter((f) => f.kind === 'dance');
  assert.equal(autoDances.length, 2, 'Consecutive standalone B taps fuse cleanly into one dance+beat block');
  assert.equal(autoDances[1].beats.length, 2);

  // Tap T for turn, M for live cue without pausing
  const cuesBefore = song(h).cues.length;
  h.api.handleEditingKey({ key: 't', code: 'KeyT', target: h.document.body, preventDefault() {} });
  h.api.handleEditingKey({ key: 'm', code: 'KeyM', target: h.document.body, preventDefault() {} });
  assert.equal(h.api.state().playing, true, 'Tapping T and M keeps playback running');
  assert.equal(song(h).cues.length, cuesBefore + 1, 'Tapping M drops a new cue at live playhead');

  // Timeline polish + Unified Dance Inspector beat add/delete & 1-step Undo
  const danceId = danceFx.id;
  run(h, `inspect={type:'choreo-fx',id:${JSON.stringify(danceId)}};renderInspector();`);
  assert(h.$('#inspector').innerHTML.includes('data-choreo-beat-input="0"'), 'Unified dance inspector shows inline beat timestamps');
  await h.api.action('choreo-beat-del:0');
  assert.equal(song(h).stageEffects.find((f) => f.id === danceId).beats.length, 1, 'Deleting single beat removes only that beat');
  h.api.undo();
  assert.equal(song(h).stageEffects.find((f) => f.id === danceId).beats.length, 2, '1-step Undo restores deleted beat');
  await h.api.action('choreo-delete-item');
  assert(!song(h).stageEffects.some((f) => f.id === danceId), 'Delete removes unified dance+beats block');
  h.api.undo();
  assert(song(h).stageEffects.some((f) => f.id === danceId), '1-step Undo restores unified dance+beats block');

  // 7. Rhythm-game advance beat cue in Walkthrough rehearsal view
  run(h, 'pause();');
  const hR = createApp();
  run(hR, "selected=['a'];");
  song(hR).stageEffects = [{ id: 'fx_rg', kind: 'dance', start: 1.0, end: 8.0, entityIds: ['a'], beats: [3.0, 4.2] }];
  // 7a. Edit mode stays clean: NO approach rings drawn before beats
  hR.api.seek(2.4);
  assert(!hR.$('#stage').innerHTML.includes('class="approach-ring"'), 'Edit mode does not draw rehearsal approach rings');
  // 7b. Walkthrough mode: 0.6s before beat -> approach circle on actor A + runway HUD with approaching diamond
  run(hR, "rehearsal=true;focusActor='a';renderAll();");
  assert(hR.$('#stage').innerHTML.includes('data-approach-actor="a"'), 'Walkthrough draws shrinking osu-style approach ring before beat');
  assert(hR.$('#inspector').innerHTML.includes('id="rehearsalBeatCard"'), 'Walkthrough displays rhythm-game beat runway card');
  assert(hR.$('#inspector').innerHTML.includes('class="beat-note'), 'Beat runway renders approaching golden beat diamond');
  assert(hR.$('#inspector').innerHTML.includes('准备卡点'), 'Countdown switches to approaching status within 1.4s');
  // 7c. Right at beat timestamp (t = 3.0) -> HUD flashes hit-now and stage bursts big golden ripple
  hR.api.seek(3.0);
  assert(hR.$('#inspector').innerHTML.includes('hit-now'), 'Beat card flashes hit-now right on the beat');
  assert(hR.$('#inspector').innerHTML.includes('💥 卡点！'), 'Beat card shows hit confirmation right on the beat');
  assert(hR.$('#stage').innerHTML.includes('#d89216'), 'Stage bursts big golden hit ripple at beat time');
  // 7d. Preview scrub smoothly updates beat HUD live via updateRehearsalBeatHUD
  hR.api.seek(3.6, { preview: true });
  assert.equal(hR.$('#rehearsalBeatStatus').textContent, '准备卡点', 'Preview scrub updates beat runway status smoothly');
  assert(hR.$('#rehearsalBeatNotes').innerHTML.includes('class="beat-note'), 'Preview scrub updates sliding beat notes smoothly');
  // 7e. Actor with zero beats -> zero HUD noise; leaving Walkthrough hides compact stage strip too
  assert(!hR.$('#stageBeatStrip').classList.contains('hidden'), 'Compact stage beat strip activates for mobile/fullscreen Walkthrough');
  run(hR, "focusActor='b';renderAll();");
  assert(!hR.$('#inspector').innerHTML.includes('rehearsalBeatCard'), 'Zero-beat actor gets zero beat HUD clutter');
  assert(hR.$('#stageBeatStrip').classList.contains('hidden'), 'Compact stage beat strip hides when actor has zero beats');
  run(hR, "focusActor='a';rehearsal=false;renderAll();");
  assert(hR.$('#stageBeatStrip').classList.contains('hidden'), 'Leaving Walkthrough hides compact stage beat strip');

  // 8. Actor-bound timeline packing: non-overlapping actions sit inline on Row 0, overlapping partner hold stacks inside BOTH actors' rows
  const hPack = createApp();
  song(hPack).stageEffects = [{ id: 'fx_inline', kind: 'dance', start: 6.0, end: 9.0, entityIds: ['a'], beats: [7.5] }];
  song(hPack).partnerLinks = [{ id: 'lnk_both', type: 'hold', a: 'a', b: 'b', start: 1.0, end: 4.0 }];
  hPack.api.renderTimeline();
  const packHtml = hPack.$('#bottomContent').innerHTML;
  assert(!packHtml.includes('choreo-lane'), 'Zero separate detail lane even with mixed dance + partner hold');
  assert(packHtml.includes('data-choreo-id="fx_inline" data-choreo-actor="a"'), 'Dance binds directly inside Actor A row');
  assert(!packHtml.includes('data-choreo-id="fx_inline" data-choreo-actor="b"'), 'Actor A dance does not clutter Actor B row');
  assert(packHtml.includes('data-choreo-id="lnk_both" data-choreo-actor="a"') && packHtml.includes('data-choreo-id="lnk_both" data-choreo-actor="b"'), 'Partner hold binds inside both Actor A and Actor B rows');
  const fxInlineStyle = packHtml.match(/data-choreo-id="fx_inline"[^>]*style="([^"]+)"/)?.[1] || '';
  const lnkAStyle = packHtml.match(/data-choreo-id="lnk_both" data-choreo-actor="a"[^>]*style="([^"]+)"/)?.[1] || '';
  assert(fxInlineStyle.includes('top:4px'), 'Non-overlapping dance sits inline on Row 0 beside Actor A walks');
  assert(lnkAStyle.includes('top:34px'), 'Overlapping hold stacks neatly onto Row 1 inside Actor A row');

  // 9. Structure validation accepts valid choreo & rejects bad data
  assert.equal(h.C.checkStructure(h.api.state().lib), h.api.state().lib);
  const bad = h.C.clone(h.api.state().lib);
  bad.shows[0].songs[0].partnerLinks = [{ id: 'bad', type: 'spin', a: 'a', b: 'a', start: 0 }];
  assert.throws(() => h.C.checkStructure(bad), 'Rejects self-partner link');

  // 9. Zero missing translations across en, zh-TW, es, ja on all choreo & rehearsal rhythm surfaces
  for (const lang of ['en', 'zh-TW', 'es', 'ja']) {
    const hl = createApp();
    hl.api.setInterfaceLanguage(lang);
    run(hl, "selected=['a','b'];inspect={type:'group',id:'a'};renderAll();");
    await hl.api.action('choreo-hold');
    await hl.api.action('choreo-hug');
    await hl.api.action('choreo-spin-dialog');
    hl.$('#dialog').close();
    await hl.api.action('choreo-tap-toggle');
    await hl.api.action('choreo-tap-hit');
    await hl.api.action('choreo-tap-dance');
    await hl.api.action('choreo-tap-dance');
    await hl.api.action('choreo-tap-turn');
    run(hl, "selected=['a'];inspect={type:'entity',id:'a'};renderAll();");
    await hl.api.action('choreo-face:90');
    const fxId = song(hl).stageEffects[0].id;
    const linkId = song(hl).partnerLinks[0].id;
    run(hl, `inspect={type:'choreo-fx',id:${JSON.stringify(fxId)}};renderInspector();`);
    run(hl, `inspect={type:'choreo-link',id:${JSON.stringify(linkId)}};renderInspector();`);
    // Exercise every Walkthrough rhythm-game HUD state (next beat, dancing, near, hit-now, done)
    song(hl).stageEffects.push({ id: 'fx_i18n_rg', kind: 'dance', start: 5.0, end: 12.0, entityIds: ['a'], beats: [9.0] });
    run(hl, "rehearsal=true;focusActor='a';");
    for (const ts of [2.0, 6.0, 8.3, 9.0, 15.0]) {
      hl.api.seek(ts);
    }
    assert.deepEqual(Array.from(run(hl, 'StageI18n.missing')), [], `Zero missing choreo translations in ${lang}`);
  }

  console.log('PASS: optional facing/clear/360° turn, partner hold+synced walk+Alt override+release, hug pull-in/halo, pivot-A & midpoint spins, live music tap-to-edit (B/D/T/M), rhythm-game rehearsal beat cue, timeline polish & Undo, validation, and 5-language completeness');
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
