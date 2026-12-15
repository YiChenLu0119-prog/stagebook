/* Universal Visual Lighting Desk: Show-wide reusable presets, structured lighting cues,
   boundary-clipped 6-zone & actor follow-spot SVG lighting simulation, Try-Light preview,
   and 5-second cue pre-roll preview. Works on ANY custom Stagebook stage shape. */

let reminderPreviewSceneId = null;

const LX_ACTION_LABELS = Object.freeze({
 up: '推起',
 fade: '缓切',
 snap: '硬切',
 down: '收光',
 blackout: '全黑',
 follow: '追光'
});

const LX_ZONE_LABELS = Object.freeze({
 BL: '后左',
 BC: '后中',
 BR: '后右',
 FL: '前左',
 FC: '前中',
 FR: '前右'
});

function lightingActionLabel(action) {
 return tr(LX_ACTION_LABELS[action] || '缓切');
}

function lightingZoneLabel(zone) {
 return tr(LX_ZONE_LABELS[zone] || zone);
}

function lightingZonesSummary(zones) {
 const list = Array.isArray(zones) ? zones : [];
 if (!list.length) return tr('无分区');
 if (list.length === C.LIGHTING_ZONES.length) return tr('全台');
 return list.map(lightingZoneLabel).join(' · ');
}

function lightingTargetLabel(desk, s = show()) {
 if (!desk || desk.spotTarget === 'off' || !desk.spot) return tr('关');
 if (desk.spotTarget === 'actor') {
  const actor = (s?.actors || []).find(a => a.id === desk.actorId);
  return actor ? ui`追 ${actor.name}` : tr('追演员');
 }
 return lightingZoneLabel(desk.spotTarget);
}

function activePreviewScene(s = show()) {
 if (!reminderPreviewSceneId || !s) return null;
 return C.lightingScenes(s).find(sc => sc.id === reminderPreviewSceneId) || null;
}

function clearLightingPreview() {
 reminderPreviewSceneId = null;
}

function stageAudienceOrigin(stage) {
 const b = C.stageBounds(stage);
 const aud = stage?.audience || 'south';
 if (aud === 'north') return { x: b.cx, y: b.minY - b.height * 0.35 };
 if (aud === 'east') return { x: b.maxX + b.width * 0.35, y: b.cy };
 if (aud === 'west') return { x: b.minX - b.width * 0.35, y: b.cy };
 return { x: b.cx, y: b.maxY + b.height * 0.35 };
}

function stageLightingSVG(s, q, timeSec, previewScene = null, clipId = 'stageLightClip') {
 if (!s || !q) return '';
 const lx = C.lightingStateAt(s, q, timeSec, previewScene);
 if (!lx.isPreview && !lx.activeItem) return '';
 const stage = s.stage;
 const b = C.stageBounds(stage);
 const aud = stage?.audience || 'south';
 const gradCoords = aud === 'north'
  ? 'x1="0%" y1="0%" x2="0%" y2="100%"'
  : aud === 'east'
   ? 'x1="100%" y1="0%" x2="0%" y2="0%"'
   : aud === 'west'
    ? 'x1="0%" y1="0%" x2="100%" y2="0%"'
    : 'x1="0%" y1="100%" x2="0%" y2="0%"';
 const brightness = Math.max(lx.foh, lx.wash * 0.72, lx.spot * 0.78);
 const veilAlpha = lx.isBlackout ? 0.86 : Math.max(0.08, Math.min(0.76, 0.74 - brightness * 0.66));
 const poolId = clipId + '-pool';
 const fohId = clipId + '-foh';
 const spotId = clipId + '-spot';
 const beamId = clipId + '-beam';

 let defs = `<clipPath id="${clipId}"><path d="${C.path(stage.boundary, true)}"/></clipPath>`;
 defs += `<linearGradient id="${fohId}" ${gradCoords}><stop offset="0%" stop-color="#fff4db" stop-opacity="${(lx.foh * 0.42).toFixed(3)}"/><stop offset="100%" stop-color="#fff4db" stop-opacity="${(lx.foh * 0.12).toFixed(3)}"/></linearGradient>`;
 defs += `<radialGradient id="${poolId}"><stop offset="0%" stop-color="${lx.color}" stop-opacity="0.72"/><stop offset="60%" stop-color="${lx.color}" stop-opacity="0.34"/><stop offset="100%" stop-color="${lx.color}" stop-opacity="0"/></radialGradient>`;
 defs += `<radialGradient id="${spotId}"><stop offset="0%" stop-color="#fffaf0" stop-opacity="0.88"/><stop offset="48%" stop-color="${lx.color}" stop-opacity="0.48"/><stop offset="100%" stop-color="${lx.color}" stop-opacity="0"/></radialGradient>`;

 let layers = `<path d="${C.path(stage.boundary, true)}" fill="#0e0c12" opacity="${veilAlpha.toFixed(3)}"/>`;
 if (!lx.isBlackout) {
  if (lx.foh > 0.01) {
   layers += `<path d="${C.path(stage.boundary, true)}" fill="url(#${fohId})"/>`;
  }
  const rx = b.width * 0.28, ry = b.height * 0.36;
  for (const z of C.LIGHTING_ZONES) {
   const w = lx.zoneWeights[z] || 0;
   if (w <= 0.01) continue;
   const center = C.stageZoneCenter(stage, z);
   layers += `<ellipse cx="${center.x.toFixed(2)}" cy="${center.y.toFixed(2)}" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="url(#${poolId})" opacity="${(w * 0.92).toFixed(3)}" style="mix-blend-mode:screen"/>`;
  }
  if (lx.spot > 0.01 && lx.spotPos) {
   const origin = stageAudienceOrigin(stage);
   const spotR = Math.max(10, Math.min(b.width, b.height) * 0.2);
   const dx = lx.spotPos.x - origin.x, dy = lx.spotPos.y - origin.y;
   const len = Math.max(1, Math.hypot(dx, dy));
   const nx = -dy / len, ny = dx / len;
   const pL = { x: lx.spotPos.x + nx * spotR * 0.72, y: lx.spotPos.y + ny * spotR * 0.72 };
   const pR = { x: lx.spotPos.x - nx * spotR * 0.72, y: lx.spotPos.y - ny * spotR * 0.72 };
   defs += `<linearGradient id="${beamId}" x1="${origin.x.toFixed(1)}" y1="${origin.y.toFixed(1)}" x2="${lx.spotPos.x.toFixed(1)}" y2="${lx.spotPos.y.toFixed(1)}" gradientUnits="userSpaceOnUse"><stop offset="0%" stop-color="#fff8e7" stop-opacity="${(lx.spot * 0.22).toFixed(3)}"/><stop offset="100%" stop-color="${lx.color}" stop-opacity="${(lx.spot * 0.08).toFixed(3)}"/></linearGradient>`;
   layers += `<polygon points="${origin.x.toFixed(1)},${origin.y.toFixed(1)} ${pL.x.toFixed(1)},${pL.y.toFixed(1)} ${pR.x.toFixed(1)},${pR.y.toFixed(1)}" fill="url(#${beamId})" style="mix-blend-mode:screen"/>`;
   layers += `<circle cx="${lx.spotPos.x.toFixed(2)}" cy="${lx.spotPos.y.toFixed(2)}" r="${spotR.toFixed(2)}" fill="url(#${spotId})" opacity="${(lx.spot * 0.95).toFixed(3)}" style="mix-blend-mode:screen"/>`;
  }
 }
 return `<defs>${defs}</defs><g class="stage-lighting-layer" clip-path="url(#${clipId})" pointer-events="none">${layers}</g>`;
}

let reminderLightingBarHTML = '';

function renderReminderLightingControls() {
 const bar = $('#reminderLightingBar');
 if (!bar) return;
 const s = show(), q = song();
 if (!s || !q || !reminderOpen) {
  if (reminderLightingBarHTML !== '') { bar.innerHTML = ''; reminderLightingBarHTML = ''; }
  return;
 }
 const scenes = C.lightingScenes(s);
 const preview = activePreviewScene(s);
 const lx = C.lightingStateAt(s, q, current, preview);
 const targetForPreroll = selectedReminder() || lx.nextItem || lx.activeItem;
 const statusText = preview
  ? ui`试灯中 · ${preview.name}`
  : lx.activeItem
   ? ui`跟随播放 · ${lx.activeItem.cue.text}`
   : tr('跟随播放 · 待命');
 const desk = lx.desk;
 const readout = lx.isPreview || lx.activeItem ? `<div class="lx-readout">
  <span class="lx-swatch" style="background:${lx.isBlackout ? '#141318' : esc(lx.color)}"></span>
  <strong>${esc(lx.isBlackout ? tr('全场全黑') : (desk.colorName || lx.color))}</strong>
  <span>${esc(tr('面光'))} ${Math.round(lx.foh * 100)}%</span>
  <span>${esc(tr('染色'))} ${Math.round(lx.wash * 100)}%（${esc(lightingZonesSummary(desk.zones))}）</span>
  <span>${esc(tr('追光'))} ${esc(lightingTargetLabel(desk, s))}${lx.spot > 0.01 ? ' ' + Math.round(lx.spot * 100) + '%' : ''}</span>
  <span>${esc(lightingActionLabel(desk.action))}${desk.fadeMs && desk.action !== 'snap' ? ' · ' + (desk.fadeMs / 1000).toFixed(1) + 's' : ''}</span>
  ${desk.fader ? `<span>${esc(tr('推杆'))} ${esc(desk.fader)}</span>` : ''}
 </div>` : '';
 const presetChips = scenes.map(sc =>
  `<button type="button" class="lx-preset-chip ${reminderPreviewSceneId === sc.id ? 'selected' : ''}" data-action="reminder-trylight:${esc(sc.id)}" title="${esc(tr('点击在舞台试灯预览'))}">
   <i class="lx-chip-dot" style="background:${sc.action === 'blackout' ? '#141318' : esc(sc.color)}"></i>
   <span>${esc(tr(sc.name))}</span>
  </button>`
 ).join('');
 const nextHTML = `<div class="lx-desk-strip">
  <div class="lx-strip-main">
   <span class="lx-status-pill ${preview ? 'is-preview' : ''}">${esc(statusText)}</span>
   <div class="lx-preset-row" role="group" aria-label="${esc(tr('试灯预设'))}">${presetChips}</div>
   <div class="lx-strip-actions">
    ${preview ? `<button type="button" class="tiny gold" data-action="reminder-trylight-clear">${esc(tr('恢复跟随'))}</button>` : ''}
    ${!reminderLocked && targetForPreroll ? `<button type="button" class="tiny" data-action="reminder-preroll" title="${esc(tr('从灯光触发前 5 秒开始预演'))}">${esc(tr('预演 -5s'))}</button>` : ''}
    ${!reminderLocked ? `<button type="button" class="tiny" data-action="reminder-scenes">${esc(tr('预设库'))}</button>` : ''}
   </div>
  </div>
  ${readout}
 </div>`;
 if (nextHTML !== reminderLightingBarHTML) {
  // Fade values change during playback. Keep keyboard focus and the preset scroll position.
  const strip = bar.querySelector?.('.lx-preset-row');
  const scroll = strip?.scrollLeft || 0;
  const focus = bar.contains?.(document.activeElement) && document.activeElement?.dataset?.action;
  bar.innerHTML = nextHTML;
  const row = bar.querySelector?.('.lx-preset-row');
  if (row) row.scrollLeft = scroll;
  if (focus) [...bar.querySelectorAll('[data-action]')].find(b => b.dataset.action === focus)?.focus({preventScroll:true});
  reminderLightingBarHTML = nextHTML;
 }
}

function updateReminderLightingVisual() {
 const layer = $('#reminderLighting');
 const s = show(), q = song();
 if (!layer || !s || !q) return;
 const preview = activePreviewScene(s);
 layer.innerHTML = stageLightingSVG(s, q, current, preview, 'reminderLightClip');
 renderReminderLightingControls();
}

function previewReminderCuePreroll() {
 const s = show(), q = song();
 if (!s || !q || reminderLocked) return;
 const lx = C.lightingStateAt(s, q, current, null);
 const target = selectedReminder() || lx.nextItem || lx.activeItem;
 if (!target) { toast(tr('本曲目还没有灯光提醒。')); return; }
 clearLightingPreview();
 clearReminderSelection();
 const startAt = Math.max(0, target.at - 5);
 pause();
 seek(startAt);
 blurActiveButton();
 const stemsReady = typeof StagebookMixer !== 'undefined' && StagebookMixer.isStemsActive();
 void play(true, !stemsReady && (!q.audio || (!audioPlayable() && audioState !== 'loading')));
 toast(ui`从 ${fmt(startAt)} 预演「${target.cue.text}」`);
}

function reminderDeskFormHTML(existingDesk, s = show(), q = song()) {
 const scenes = C.lightingScenes(s);
 const d = existingDesk ? C.normalizeLightingDesk(existingDesk) : C.normalizeLightingDesk(scenes[0]);
 const openAttr = existingDesk ? ' open' : '';
 const presetOpts = `<option value="">${esc(tr('从灯光预设套用…'))}</option>` + scenes.map(sc =>
  `<option value="${esc(sc.id)}" ${d.sceneId === sc.id ? 'selected' : ''}>${esc(sc.id)} · ${esc(tr(sc.name))}</option>`
 ).join('');
 const actionOpts = C.LIGHTING_ACTIONS.map(a => `<option value="${a}" ${d.action === a ? 'selected' : ''}>${esc(lightingActionLabel(a))}</option>`).join('');
 const targetOpts = `<option value="off" ${d.spotTarget === 'off' ? 'selected' : ''}>${esc(tr('关闭追光'))}</option>` +
  C.LIGHTING_ZONES.map(z => `<option value="${z}" ${d.spotTarget === z ? 'selected' : ''}>${esc(tr('区域'))} · ${esc(lightingZoneLabel(z))}</option>`).join('') +
  `<option value="actor" ${d.spotTarget === 'actor' ? 'selected' : ''}>${esc(tr('追随演员（自动跟踪）'))}</option>`;
 const actorOpts = `<option value="">${esc(tr('选择追光演员…'))}</option>` + (q?.castIds || []).map(id => {
  const actor = (s?.actors || []).find(a => a.id === id);
  return actor ? `<option value="${esc(id)}" ${d.actorId === id ? 'selected' : ''}>${esc(actor.name)}</option>` : '';
 }).join('');
 const swatches = C.LIGHTING_COLORS.map(c =>
  `<button type="button" class="lx-color-chip ${d.color === c.hex ? 'selected' : ''}" data-lx-color="${c.hex}" title="${esc(tr(c.name))}"><i style="background:${c.hex}"></i></button>`
 ).join('');
 const zoneBtns = C.LIGHTING_ZONES.map(z =>
  `<button type="button" class="lx-zone-btn ${d.zones.includes(z) ? 'selected' : ''}" data-lx-zone="${z}" aria-pressed="${d.zones.includes(z)}">${esc(lightingZoneLabel(z))}</button>`
 ).join('');
 return `<details id="reminderDeskDetails" class="lx-form-details"${openAttr}>
  <summary>${esc(tr('可视化灯光参数（灯色 / 分区 / 追光 / 渐暗）'))}</summary>
  <div class="lx-form-grid">
   <label class="field"><span>${esc(tr('套用场景预设'))}</span><select id="lxFormPreset">${presetOpts}</select></label>
   <div class="two">
    <label class="field"><span>${esc(tr('切换方式'))}</span><select id="lxFormAction">${actionOpts}</select></label>
    <label class="field"><span>${esc(tr('过渡秒数'))}</span><input id="lxFormFade" type="number" min="0" max="60" step="0.1" value="${(d.fadeMs / 1000).toFixed(1)}"></label>
   </div>
   <div class="lx-form-color-row">
    <label class="field"><span>${esc(tr('灯色'))}</span><input id="lxFormColor" type="color" value="${esc(d.color)}"></label>
    <div class="lx-swatch-list">${swatches}</div>
   </div>
   <div class="three-col">
    <label class="field"><span>${esc(tr('面光'))} <output id="lxOutFoh">${d.foh}%</output></span><input id="lxFormFoh" type="range" min="0" max="100" value="${d.foh}"></label>
    <label class="field"><span>${esc(tr('染色光'))} <output id="lxOutWash">${d.wash}%</output></span><input id="lxFormWash" type="range" min="0" max="100" value="${d.wash}"></label>
    <label class="field"><span>${esc(tr('追光'))} <output id="lxOutSpot">${d.spot}%</output></span><input id="lxFormSpot" type="range" min="0" max="100" value="${d.spot}"></label>
   </div>
   <div class="lx-zones-field">
    <div class="lx-zones-head"><span>${esc(tr('染色分区'))}</span><button type="button" class="tiny" id="lxZonesAll">${esc(tr('全台'))}</button></div>
    <div class="lx-zone-grid">${zoneBtns}</div>
   </div>
   <div class="two">
    <label class="field"><span>${esc(tr('追光目标'))}</span><select id="lxFormTarget">${targetOpts}</select></label>
    <label class="field ${d.spotTarget === 'actor' ? '' : 'hidden'}" id="lxFormActorWrap"><span>${esc(tr('追光演员'))}</span><select id="lxFormActor">${actorOpts}</select></label>
   </div>
   <div class="two">
    <label class="field"><span>${esc(tr('控制台推杆 / 通道'))}</span><input id="lxFormFader" type="text" maxlength="48" value="${esc(d.fader)}" placeholder="${esc(tr('例如：推杆 04 / DMX 12'))}"></label>
    <label class="field"><span>${esc(tr('操作备注'))}</span><input id="lxFormNote" type="text" maxlength="240" value="${esc(d.note)}" placeholder="${esc(tr('可选'))}"></label>
   </div>
  </div>
 </details>`;
}

function bindReminderDeskForm(existingDesk, s = show()) {
 const details = $('#reminderDeskDetails');
 if (!details) return { read: () => existingDesk || undefined };
 const scenes = C.lightingScenes(s);
 let touched = Boolean(existingDesk);
 const markTouched = () => { touched = true; };
 const syncSliders = () => {
  if ($('#lxOutFoh')) $('#lxOutFoh').textContent = ($('#lxFormFoh')?.value || 0) + '%';
  if ($('#lxOutWash')) $('#lxOutWash').textContent = ($('#lxFormWash')?.value || 0) + '%';
  if ($('#lxOutSpot')) $('#lxOutSpot').textContent = ($('#lxFormSpot')?.value || 0) + '%';
 };
 const syncTarget = () => {
  const isActor = $('#lxFormTarget')?.value === 'actor';
  $('#lxFormActorWrap')?.classList.toggle('hidden', !isActor);
 };
 const applySceneToForm = sc => {
  if (!sc) return;
  markTouched();
  if ($('#lxFormAction')) $('#lxFormAction').value = sc.action;
  if ($('#lxFormFade')) $('#lxFormFade').value = (sc.fadeMs / 1000).toFixed(1);
  if ($('#lxFormColor')) $('#lxFormColor').value = sc.color;
  if ($('#lxFormFoh')) $('#lxFormFoh').value = sc.foh;
  if ($('#lxFormWash')) $('#lxFormWash').value = sc.wash;
  if ($('#lxFormSpot')) $('#lxFormSpot').value = sc.spot;
  if ($('#lxFormTarget')) $('#lxFormTarget').value = sc.spotTarget || 'off';
  if ($('#lxFormFader')) $('#lxFormFader').value = sc.fader || '';
  if ($('#lxFormNote')) $('#lxFormNote').value = sc.note || '';
  $$('#reminderDeskDetails [data-lx-zone]').forEach(btn => {
   const on = sc.zones.includes(btn.dataset.lxZone);
   btn.classList.toggle('selected', on);
   btn.setAttribute('aria-pressed', String(on));
  });
  $$('#reminderDeskDetails [data-lx-color]').forEach(btn => btn.classList.toggle('selected', btn.dataset.lxColor === sc.color));
  syncSliders();
  syncTarget();
 };
 details.addEventListener('input', () => { markTouched(); syncSliders(); syncTarget(); });
 details.addEventListener('change', e => {
  markTouched();
  if (e.target?.id === 'lxFormPreset') {
   const sc = scenes.find(x => x.id === e.target.value);
   if (sc) {
    applySceneToForm(sc);
    const textInput = $('#reminderText');
    if (textInput && !textInput.value.trim()) textInput.value = tr(sc.name);
   }
  }
  if (e.target?.id === 'lxFormAction') {
   if (e.target.value === 'snap' && $('#lxFormFade')) $('#lxFormFade').value = '0';
   if (e.target.value === 'follow' && $('#lxFormTarget') && $('#lxFormTarget').value === 'off') {
    $('#lxFormTarget').value = 'actor';
    if ($('#lxFormSpot') && Number($('#lxFormSpot').value) < 50) $('#lxFormSpot').value = '90';
   }
  }
  syncSliders();
  syncTarget();
 });
 details.addEventListener('click', e => {
  const btn = e.target.closest?.('button');
  if (!btn) return;
  if (btn.dataset.lxColor) {
   markTouched();
   if ($('#lxFormColor')) $('#lxFormColor').value = btn.dataset.lxColor;
   $$('#reminderDeskDetails [data-lx-color]').forEach(b => b.classList.toggle('selected', b === btn));
  } else if (btn.dataset.lxZone) {
   markTouched();
   const next = !btn.classList.contains('selected');
   btn.classList.toggle('selected', next);
   btn.setAttribute('aria-pressed', String(next));
  } else if (btn.id === 'lxZonesAll') {
   markTouched();
   $$('#reminderDeskDetails [data-lx-zone]').forEach(b => { b.classList.add('selected'); b.setAttribute('aria-pressed', 'true'); });
  }
 });
 return {
  read(titleText) {
   if (!touched) return existingDesk || undefined;
   const zones = $$('#reminderDeskDetails [data-lx-zone].selected').map(b => b.dataset.lxZone);
   const color = $('#lxFormColor')?.value || '#ffe3b3';
   const matchColor = C.LIGHTING_COLORS.find(c => c.hex === color.toLowerCase());
   const action = $('#lxFormAction')?.value || 'fade';
   const spotTarget = $('#lxFormTarget')?.value || 'off';
   return C.normalizeLightingDesk({
    sceneId: $('#lxFormPreset')?.value || undefined,
    name: titleText,
    action,
    fadeMs: action === 'snap' ? 0 : Math.round(Math.max(0, Math.min(60, Number($('#lxFormFade')?.value) || 0)) * 1000),
    color,
    colorName: matchColor ? tr(matchColor.name) : color,
    zones,
    foh: Number($('#lxFormFoh')?.value) || 0,
    wash: Number($('#lxFormWash')?.value) || 0,
    spot: Number($('#lxFormSpot')?.value) || 0,
    spotTarget,
    actorId: spotTarget === 'actor' ? ($('#lxFormActor')?.value || null) : null,
    fader: ($('#lxFormFader')?.value || '').trim(),
    note: ($('#lxFormNote')?.value || '').trim()
   }, titleText);
  }
 };
}

function lightingScenesDialog() {
 const s = show();
 if (!s || reminderLocked) return;
 const scenes = C.lightingScenes(s);
 const customIds = new Set((s.lightingScenes || []).map(x => x.id));
 const rows = scenes.map(sc => {
  const canDelete = customIds.has(sc.id);
  const labelAction = sc.builtin ? tr('恢复默认') : tr('删除');
  return `<div class="lx-scene-row">
   <span class="lx-swatch" style="background:${sc.action === 'blackout' ? '#141318' : esc(sc.color)}"></span>
   <div class="lx-scene-copy"><strong>${esc(sc.id)} · ${esc(tr(sc.name))}</strong><small>${esc(lightingActionLabel(sc.action))} · ${esc(tr('面光'))} ${sc.foh}% · ${esc(tr('染色'))} ${sc.wash}% · ${esc(lightingZonesSummary(sc.zones))}</small></div>
   <button type="button" class="tiny" data-lx-scene-try="${esc(sc.id)}">${esc(tr('试灯'))}</button>
   <button type="button" class="tiny" data-lx-scene-edit="${esc(sc.id)}">${esc(tr('编辑'))}</button>
   ${canDelete ? `<button type="button" class="tiny danger" data-lx-scene-del="${esc(sc.id)}">${esc(labelAction)}</button>` : ''}
  </div>`;
 }).join('');
 modal(tr('全剧灯光预设库'), `<div class="stack lx-scenes-modal">
  <p class="muted">${esc(tr('预设由整场演出共用；修改预设不会破坏已排好的历史提示。'))}</p>
  <div class="row"><button type="button" class="gold" id="lxNewSceneBtn">${esc(tr('＋ 新建预设'))}</button></div>
  <div class="lx-scenes-list">${rows}</div>
 </div>`);
 $('#lxNewSceneBtn').onclick = () => editLightingSceneDialog(null);
 $$('[data-lx-scene-try]').forEach(btn => {
  btn.onclick = () => {
   reminderPreviewSceneId = btn.dataset.lxSceneTry;
   closeModal();
   updateReminderLightingVisual();
   toast(tr('正在舞台试灯，点「恢复跟随」回到时间轴。'));
  };
 });
 $$('[data-lx-scene-edit]').forEach(btn => {
  btn.onclick = () => editLightingSceneDialog(btn.dataset.lxSceneEdit);
 });
 $$('[data-lx-scene-del]').forEach(btn => {
  btn.onclick = () => {
   const id = btn.dataset.lxSceneDel;
   mutate(() => {
    s.lightingScenes = (s.lightingScenes || []).filter(x => x.id !== id);
    if (!s.lightingScenes.length) delete s.lightingScenes;
   });
   if (reminderPreviewSceneId === id) reminderPreviewSceneId = null;
   lightingScenesDialog();
  };
 });
}

function editLightingSceneDialog(sceneId) {
 const s = show();
 if (!s) return;
 const scenes = C.lightingScenes(s);
 const existing = sceneId ? scenes.find(sc => sc.id === sceneId) : null;
 let nextId = existing?.id;
 if (!nextId) {
  let n = 1;
  while (scenes.some(sc => sc.id === 'C' + String(n).padStart(2, '0'))) n++;
  nextId = 'C' + String(n).padStart(2, '0');
 }
 const seed = existing || C.normalizeLightingDesk({ id: nextId, name: tr('新预设'), action: 'fade', fadeMs: 1000, color: '#ffe3b3', zones: [...C.LIGHTING_ZONES], foh: 70, wash: 40, spot: 0 });
 modal(tr(existing ? '编辑灯光预设' : '新建灯光预设'), `<form id="lxSceneForm" class="stack">
  <label class="field"><span>${esc(tr('预设名称'))}</span><input id="lxSceneName" required maxlength="48" value="${esc(tr(seed.name))}"></label>
  ${reminderDeskFormHTML(seed, s, song())}
  <div class="dialogactions"><button type="button" id="lxSceneBack">${esc(tr('返回预设库'))}</button><button type="submit" class="gold">${esc(tr('保存预设'))}</button></div>
 </form>`);
 const deskCtl = bindReminderDeskForm(seed, s);
 $('#lxSceneBack').onclick = () => lightingScenesDialog();
 $('#lxSceneForm').onsubmit = e => {
  e.preventDefault();
  const name = ($('#lxSceneName')?.value || '').trim();
  if (!name) return;
  const desk = deskCtl.read(name);
  const record = { ...desk, id: nextId, name };
  delete record.sceneId;
  mutate(() => {
   s.lightingScenes ||= [];
   const idx = s.lightingScenes.findIndex(x => x.id === nextId);
   if (idx >= 0) s.lightingScenes[idx] = record;
   else if (s.lightingScenes.length < 32) s.lightingScenes.push(record);
  });
  reminderPreviewSceneId = nextId;
  lightingScenesDialog();
  toast(ui`已保存灯光预设「${name}」`);
 };
}

function lightingDeskAction(a) {
 if (a === 'reminder-trylight-clear') {
  clearLightingPreview();
  updateReminderLightingVisual();
  return true;
 }
 if (a.startsWith('reminder-trylight:')) {
  const id = a.slice('reminder-trylight:'.length);
  reminderPreviewSceneId = reminderPreviewSceneId === id ? null : id;
  updateReminderLightingVisual();
  return true;
 }
 if (a === 'reminder-preroll') {
  previewReminderCuePreroll();
  return true;
 }
 if (a === 'reminder-scenes') {
  lightingScenesDialog();
  return true;
 }
 return false;
}
