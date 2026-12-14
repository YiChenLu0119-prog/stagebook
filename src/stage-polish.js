/* Stage Polish: Actor Poses (standing/seated/kneeling/lying), Move Pace Safety Alerts,
   Display-Only Offstage Wing Queueing, and Crowded Label De-cluttering.
   Pure Stagebook native architecture; zero mutation of production coordinates during layout. */

let wingAutoQueue = true;
let stageLightingPreview = false;

const STAGE_POSE_ITEMS = Object.freeze([
 { id: 'standing', label: '站立', short: '' },
 { id: 'seated', label: '坐姿', short: '坐' },
 { id: 'kneeling', label: '跪姿', short: '跪' },
 { id: 'lying', label: '卧姿', short: '卧' }
]);

function stagePoseMeta(pose) {
 return STAGE_POSE_ITEMS.find(item => item.id === pose) || STAGE_POSE_ITEMS[0];
}

function stagePoseEditTime() {
 if (typeof choreoViewTime === 'function') return choreoViewTime();
 return current;
}

function ensureActorStates(q = song()) {
 q.actorStates ||= [];
 return q.actorStates;
}

function setActorPoseAt(actorId, pose, at = stagePoseEditTime()) {
 const q = song();
 if (!q || !actorId || !C.ACTOR_POSES.includes(pose)) return false;
 if (!canEdit()) return false;
 const t = Math.max(0, Math.round((Number(at) || 0) * 100) / 100);
 mutate(() => {
  const list = ensureActorStates(q);
  const existing = list.find(item => item.actorId === actorId && Math.abs(item.at - t) < 0.25);
  if (existing) {
   existing.pose = pose;
   existing.at = t;
  } else {
   list.push({ id: C.id('pose'), actorId, at: t, pose });
  }
  list.sort((a, b) => a.at - b.at);
 });
 toast(ui`${displayName(entity(actorId))} · ${tr(stagePoseMeta(pose).label)}（${fmt(t)}）`);
 return true;
}

function deleteActorPose(poseId) {
 const q = song();
 if (!q || !Array.isArray(q.actorStates) || !canEdit()) return false;
 const idx = q.actorStates.findIndex(item => item.id === poseId);
 if (idx < 0) return false;
 mutate(() => {
  q.actorStates.splice(idx, 1);
  if (!q.actorStates.length) delete q.actorStates;
 });
 toast(tr('已移除姿态标记；⌘ / Ctrl + Z 可撤销。'));
 return true;
}

function stagePoseBadgeSVG(pose, r, visualScale) {
 if (!pose || pose === 'standing') return '';
 const meta = stagePoseMeta(pose);
 const badgeText = tr(meta.short);
 const bx = r * 0.78, by = r * 0.72;
 const br = Math.max(1.6, Math.min(r * 0.56, 5.4 / Math.max(0.2, visualScale)));
 const isMulti = badgeText.length > 1;
 const pillW = isMulti ? Math.max(br * 2.2, br * (0.95 + badgeText.length * 0.65)) : br * 2;
 const pillH = br * 1.9;
 const fs = isMulti ? br * 0.86 : br * 1.12;
 const sw = Math.max(0.24, 0.75 / visualScale).toFixed(2);
 const ringStyle = pose === 'lying'
  ? `stroke-dasharray="1.3 0.9" opacity="0.88"`
  : pose === 'kneeling'
   ? `stroke-dasharray="2.4 1.1" opacity="0.85"`
   : `opacity="0.72"`;
 const bgShape = isMulti
  ? `<rect x="${(bx - pillW / 2).toFixed(2)}" y="${(by - pillH / 2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="${(pillH / 2).toFixed(2)}" fill="#1d1815" stroke="#e4b967" stroke-width="${sw}"/>`
  : `<circle cx="${bx.toFixed(2)}" cy="${by.toFixed(2)}" r="${br.toFixed(2)}" fill="#1d1815" stroke="#e4b967" stroke-width="${sw}"/>`;
 return `<g class="actor-pose-badge" pointer-events="none" transform="rotate(${-rotation})">
  <circle r="${(r + 0.55).toFixed(2)}" fill="none" stroke="#f6e7c1" stroke-width="${Math.max(0.28, 0.9 / visualScale).toFixed(2)}" ${ringStyle}/>
  ${bgShape}
  <text x="${bx.toFixed(2)}" y="${(by + 0.08).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" fill="#f7e8c4" font-size="${fs.toFixed(2)}" font-weight="700">${esc(badgeText)}</text>
 </g>`;
}

function actorPoseInspectorHTML(en, e, initial) {
 const q = song();
 if (!q || !en) return '';
 const t = initial ? 0 : stagePoseEditTime();
 const activePose = C.poseAt(q, en.id, t);
 const list = C.actorStatesFor(q, en.id);
 const buttons = STAGE_POSE_ITEMS.map(item =>
  `<button type="button" class="pose-btn ${activePose === item.id ? 'selected' : ''}" data-action="pose-set:${esc(en.id)}:${item.id}" aria-pressed="${activePose === item.id}">${esc(tr(item.label))}</button>`
 ).join('');
 const historyRows = list.length ? `<div class="pose-history-list">${list.map(item =>
  `<span class="pose-chip"><button type="button" data-action="pose-jump:${item.at}">${fmt(item.at)} · ${esc(tr(stagePoseMeta(item.pose).label))}</button><button type="button" class="pose-chip-del" data-action="pose-del:${esc(item.id)}" aria-label="${esc(tr('删除姿态标记'))}" title="${esc(tr('删除'))}">×</button></span>`
 ).join('')}</div>` : '';
 return `<section class="inspector-pose-box">
  <div class="pose-box-head"><span>${esc(tr('演员姿态'))}</span><small>${initial ? esc(tr('开场')) : fmt(t)}</small></div>
  <div class="pose-segmented" role="group" aria-label="${esc(tr('演员姿态'))}">${buttons}</div>
  ${historyRows}
 </section>`;
}

function rehearsalActorPoseHTML(q, actorId, t) {
 if (!q || !actorId) return '';
 const curPose = C.poseAt(q, actorId, t);
 const upcoming = C.actorStatesFor(q, actorId).find(st => st.at > t + 0.02 && st.at - t <= 8);
 if (curPose === 'standing' && !upcoming) return '';
 const parts = [];
 if (curPose !== 'standing') {
  parts.push(`<span class="rehearsal-pose-now">${esc(tr('当前姿态'))}：<b>${esc(tr(stagePoseMeta(curPose).label))}</b></span>`);
 }
 if (upcoming) {
  parts.push(`<span class="rehearsal-pose-next">${(upcoming.at - t).toFixed(1)}${esc(tr(' 秒后'))} → <b>${esc(tr(stagePoseMeta(upcoming.pose).label))}</b></span>`);
 }
 return `<div class="rehearsal-pose-bar">${parts.join('')}</div>`;
}

// =========================================================================
// Move Pace / Speed Safety Alert
// =========================================================================

const PACE_LABELS = Object.freeze({
 still: { label: '静止', cls: 'pace-still', tip: '' },
 slow: { label: '缓步', cls: 'pace-slow', tip: '节奏舒缓，步速充裕' },
 normal: { label: '正常步速', cls: 'pace-normal', tip: '自然舞台步速（0.85–1.95 m/s）' },
 fast: { label: '快步', cls: 'pace-fast', tip: '较快走位，注意提示演员提前起步' },
 rush: { label: '急跑 ⚠', cls: 'pace-rush', tip: '速度超过 3.1 m/s，现实舞台可能来不及，建议拉长时间或缩短路线' }
});

function moveSpeedBadgeHTML(stage, move, event) {
 if (!move || !Array.isArray(move.points) || move.points.length < 2) return '';
 const info = C.moveSpeed(stage, move, event);
 if (info.level === 'still' && info.meters < 0.05) return '';
 const meta = PACE_LABELS[info.level] || PACE_LABELS.normal;
 const distText = info.meters.toFixed(1) + ' m';
 const durText = info.duration.toFixed(1) + ' s';
 const mpsText = info.mps >= 50 ? '>50 m/s' : info.mps.toFixed(1) + ' m/s';
 return `<div class="pace-badge ${meta.cls}" title="${esc(tr(meta.tip))}">
  <strong>${esc(tr(meta.label))}</strong>
  <span>${distText} / ${durText} · ${mpsText}</span>
 </div>`;
}

// =========================================================================
// Display-Only Offstage Wing Queueing & Smart Label De-cluttering
// =========================================================================

function computeActorDisplayLayout(stage, actorItems, opts = {}) {
 const { selectedIds = [], focusId = '', draggingIds = [], visualScale = 4, autoQueue = wingAutoQueue } = opts;
 const dragSet = new Set(draggingIds || []);
 const selSet = new Set(selectedIds || []);
 const boundaryPoly = C.flatten(stage?.boundary || [], true);
 const bounds = C.stageBounds(stage);
 const entries = actorItems.map(item => ({
  ent: item.ent,
  realPos: item.pos,
  pos: { x: item.pos.x, y: item.pos.y },
  isOffstage: boundaryPoly.length >= 3 ? !C.inside(item.pos, boundaryPoly) : false,
  queued: false,
  crowded: false
 }));

 // 1. Display-only wing queueing for clustered offstage actors (never mutates real data)
 if (autoQueue && entries.length >= 2) {
  const buckets = new Map();
  for (const item of entries) {
   if (!item.isOffstage || dragSet.has(item.ent.id)) continue;
   const p = item.realPos;
   let side = 'L';
   if (p.x > bounds.maxX - 1) side = 'R';
   else if (p.x < bounds.minX + 1) side = 'L';
   else side = p.y < bounds.cy ? 'T' : 'B';
   const band = (side === 'L' || side === 'R') ? (p.y < bounds.cy ? 'U' : 'D') : (p.x < bounds.cx ? 'L' : 'R');
   const key = side + '-' + band;
   if (!buckets.has(key)) buckets.set(key, []);
   buckets.get(key).push(item);
  }
  for (const [key, group] of buckets.entries()) {
   if (group.length < 2) continue;
   let overlap = false;
   for (let i = 0; i < group.length && !overlap; i++) {
    for (let j = i + 1; j < group.length; j++) {
     if (Math.hypot(group[i].realPos.x - group[j].realPos.x, group[i].realPos.y - group[j].realPos.y) < 7.8) {
      overlap = true;
      break;
     }
    }
   }
   if (!overlap) continue;
   const [side, band] = key.split('-');
   const spacing = Math.min(7.2, Math.max(5.4, 34 / Math.max(1, group.length - 1)));
   if (side === 'L' || side === 'R') {
    group.sort((a, b) => a.realPos.y - b.realPos.y || a.ent.id.localeCompare(b.ent.id));
    const avgX = group.reduce((sum, g) => sum + g.realPos.x, 0) / group.length;
    const baseEdge = side === 'L' ? Math.min(avgX, bounds.minX - 6.5) : Math.max(avgX, bounds.maxX + 6.5);
    const dir = side === 'L' ? -1 : 1;
    const startY = band === 'U'
     ? Math.max(bounds.minY + 2, bounds.cy - spacing * group.length - 2)
     : Math.min(bounds.maxY - 2 - spacing * (group.length - 1), bounds.cy + 4);
    group.forEach((g, idx) => {
     g.pos = { x: baseEdge + dir * (idx % 2) * 3.4, y: startY + idx * spacing };
     g.queued = Math.hypot(g.pos.x - g.realPos.x, g.pos.y - g.realPos.y) > 0.6;
    });
   } else {
    group.sort((a, b) => a.realPos.x - b.realPos.x || a.ent.id.localeCompare(b.ent.id));
    const avgY = group.reduce((sum, g) => sum + g.realPos.y, 0) / group.length;
    const baseEdge = side === 'T' ? Math.min(avgY, bounds.minY - 6.5) : Math.max(avgY, bounds.maxY + 6.5);
    const dir = side === 'T' ? -1 : 1;
    const startX = bounds.cx - ((group.length - 1) * spacing) / 2;
    group.forEach((g, idx) => {
     g.pos = { x: startX + idx * spacing, y: baseEdge + dir * (idx % 2) * 3.0 };
     g.queued = Math.hypot(g.pos.x - g.realPos.x, g.pos.y - g.realPos.y) > 0.6;
    });
   }
  }
 }

 // 2. Screen-space crowding detection for smart name pill de-cluttering
 const crowdThresholdPx = 38;
 for (let i = 0; i < entries.length; i++) {
  for (let j = i + 1; j < entries.length; j++) {
   const dPx = Math.hypot(entries[i].pos.x - entries[j].pos.x, entries[i].pos.y - entries[j].pos.y) * visualScale;
   if (dPx < crowdThresholdPx) {
    entries[i].crowded = true;
    entries[j].crowded = true;
   }
  }
 }
 for (const item of entries) {
  item.showNamePill = selSet.has(item.ent.id) || item.ent.id === focusId;
 }
 return entries;
}

function actorNamePillSVG(ent, pos, r, visualScale, dim = false) {
 const name = String(ent?.name || '');
 if (!name || name === ent?.label) return '';
 const fontSize = Math.max(1.9, Math.min(3.1, 8.8 / Math.max(0.2, visualScale)));
 const padX = fontSize * 0.72;
 const padY = fontSize * 0.42;
 const estW = Math.max(fontSize * 2.4, [...name].reduce((w, ch) => w + (/[\u3000-\u9fff\uff00-\uffef]/.test(ch) ? 1.02 : 0.6), 0) * fontSize);
 const boxW = estW + padX * 2;
 const boxH = fontSize + padY * 2;
 const offsetY = -(r + boxH * 0.65 + 0.8);
 return `<g class="actor-name-pill" pointer-events="none" transform="translate(${pos.x} ${pos.y}) rotate(${-rotation})" opacity="${dim ? '0.42' : '0.96'}">
  <rect x="${(-boxW / 2).toFixed(2)}" y="${(offsetY - boxH / 2).toFixed(2)}" width="${boxW.toFixed(2)}" height="${boxH.toFixed(2)}" rx="${(boxH / 2).toFixed(2)}" fill="#191614d8" stroke="#e4c27a88" stroke-width="${Math.max(0.22, 0.7 / visualScale).toFixed(2)}"/>
  <text x="0" y="${(offsetY + fontSize * 0.06).toFixed(2)}" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-size="${fontSize.toFixed(2)}" font-weight="600">${esc(name)}</text>
 </g>`;
}

function stagePolishAction(a) {
 if (a.startsWith('pose-set:')) {
  const parts = a.split(':');
  const actorId = parts[1], pose = parts[2];
  return setActorPoseAt(actorId, pose);
 }
 if (a.startsWith('pose-del:')) {
  return deleteActorPose(a.slice('pose-del:'.length));
 }
 if (a.startsWith('pose-jump:')) {
  const at = Number(a.slice('pose-jump:'.length));
  if (C.finite(at)) { pause(); seek(at); renderAll(); return true; }
 }
 return false;
}
