/* Stagebook Extras:
   1. High-FPS Universal 2D <-> 2.5D Perspective Stage Renderer (precomputed projection params + zero-DOM-churn rAF animation + no feDropShadow stall)
   2. Workspace View-Switching Animations (sliding gold tab-pill highlight + subtle directional entrance)
   3. Side-Docked Simultaneous-Playback Reference Video with Dual-Origin Sliders (never covers the stage canvas)
   4. Singing Practice Local Self-Recorder (offline MediaRecorder) & "My Lines Only" Printable Script */

let stageView25D = false;
let stage25DProgress = 0;
let stage25DAnimFrame = 0;
let stage25DAnimInternal = false;

function easeOutCubic(t) {
 return 1 - Math.pow(1 - t, 3);
}

function canAnimateUI() {
 return typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function cancelStage25DAnim() {
 if (stage25DAnimFrame) {
  cancelAnimationFrame(stage25DAnimFrame);
  stage25DAnimFrame = 0;
  stage25DProgress = stageView25D ? 1 : 0;
 }
}

// =========================================================================
// 1. High-FPS Universal 2.5D Pinhole Projection & SVG Renderer
// =========================================================================

// The SVG viewBox is in camera coordinates. Production coordinates stay untouched.
let stagePan = { x: 0, y: 0 };
let stagePanGesture = null;
function stageCamera(stage, {width, height} = stageViewBounds(stage)) {
 const w = rotation % 180 ? height : width, h = rotation % 180 ? width : height;
 const b = C.stageBounds(stage);
 const floor = [...C.flatten(stage.boundary), ...stage.backstage.flatMap(z => z.points)];
 const walls = stage.walls.flatMap(wall => wall.points);
 const aud = stage25DAudiencePoint(stage, b);
 return progress => {
  let width = w, height = h;
  if (progress > 0) {
   const pr = stage25DParams(stage, progress, b);
   // Rotate and fit the wings as well as the floor, wall tops and apron.
   width = height = 0;
   function include(pos, z, pad) {
    const p = project25DWith(pos.x, pos.y, z, pr);
    width = Math.max(width, 2 * (Math.abs(p.x) + pad));
    height = Math.max(height, 2 * (Math.abs(p.y) + pad));
   }
   for (const pos of floor) include(pos, 0, 10);
   for (const pos of walls) include(pos, 22 * progress, 6);
   include(aud, -6.5 * progress, 10);
   width = w + (width - w) * progress;
   height = h + (height - h) * progress;
  }
  return [width / zoom, height / zoom];
 };
}

function setStageViewport(svg, vw, vh, progress) {
 const limit = (v, span) => Math.sign(v) * Math.min(Math.abs(v), Math.max(0, zoom - 1) * span / 2);
 const x = limit(stagePan.x, vw), y = limit(stagePan.y, vh);
 svg.setAttribute('viewBox', `${x - vw / 2} ${y - vh / 2} ${vw} ${vh}`);
 // Cover the letterbox area too, even in a wide window or while panning.
 svg.style.backgroundColor = progress ? `rgba(20,17,16,${progress * .96})` : '';
}

function zoomStage(factor, clientX, clientY) {
 if (drag || stagePanGesture) return;
 const svg = $('#stage'), old = zoom;
 zoom = factor === 0 ? 1 : Math.max(.5, Math.min(3, old * factor));
 if (zoom <= 1) stagePan = { x: 0, y: 0 };
 else if (Number.isFinite(clientX) && svg.getScreenCTM?.()) {
  const cursor = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
  stagePan.x += (cursor.x - stagePan.x) * (1 - old / zoom);
  stagePan.y += (cursor.y - stagePan.y) * (1 - old / zoom);
 }
 renderStage();
}

function beginStagePan(event) {
 const svg = $('#stage');
 const [x,y,w,h] = svg.getAttribute('viewBox').split(' ').map(Number);
 stagePanGesture = {id:event.pointerId, x:x+w/2, y:y+h/2, w, h, startX:event.clientX, startY:event.clientY, scale:svg.getScreenCTM().a};
 svg.setPointerCapture(event.pointerId);
 svg.classList.add('panning');
 event.preventDefault();
}

function moveStagePan(event) {
 const g = stagePanGesture;
 if (!g || g.id !== event.pointerId) return;
 stagePan.x = g.x - (event.clientX - g.startX) / g.scale;
 stagePan.y = g.y - (event.clientY - g.startY) / g.scale;
 setStageViewport($('#stage'), g.w, g.h, stage25DProgress);
}

function endStagePan(event) {
 if (!stagePanGesture || stagePanGesture.id !== event.pointerId) return;
 stagePanGesture = null;
 $('#stage').classList.remove('panning');
}

$('#stage').addEventListener('lostpointercapture', endStagePan);
$('#stage').addEventListener('wheel', event => {
 if (!event.metaKey && !event.ctrlKey) return;
 event.preventDefault();
 zoomStage(Math.exp(Math.max(-.5, Math.min(.5, -event.deltaY * .01))), event.clientX, event.clientY);
}, {passive:false});

function stage25DParams(stage, progress = 1, cachedBounds = null) {
 const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
 const b = cachedBounds || C.stageBounds(stage);
 const span = Math.max(b.width, b.height, 80);
 const tilt = (37 * Math.PI / 180) * p;
 const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
 const camDist = span * 2.15;
 const aud = stage?.audience || 'south';
 // Rotate into viewer-space where +Y is toward audience (downstage), -Y is upstage
 const baseRot = aud === 'north' ? Math.PI : aud === 'east' ? Math.PI / 2 : aud === 'west' ? -Math.PI / 2 : 0;
 const totalRot = baseRot * p + (rotation * Math.PI / 180);
 const cosR = Math.cos(totalRot), sinR = Math.sin(totalRot);
 return { b, span, p, cx: b.cx * p, cy: b.cy * p, yOff: 4 * p, cosT, sinT, camDist, cosR, sinR, aud };
}

function project25DWith(x, y, z, pr) {
 const dx = x - pr.cx, dy = y - pr.cy;
 const lx = dx * pr.cosR - dy * pr.sinR;
 const ly = dx * pr.sinR + dy * pr.cosR;
 const yView = ly * pr.cosT - z * pr.sinT;
 const zCam = Math.max(20, pr.camDist - ly * pr.sinT - z * pr.cosT);
 const persp = pr.camDist / zCam;
 return { x: lx * persp, y: yView * persp + pr.yOff, s: persp, depth: ly };
}

function project25D(x, y, z, stage, progress = 1) {
 return project25DWith(x, y, z, stage25DParams(stage, progress));
}

function unproject25D(sx, sy, stage, progress = 1) {
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = stage25DParams(stage, progress);
 const py = sy - yOff;
 const denom = camDist * cosT + py * sinT;
 if (Math.abs(denom) < 1e-4) return { x: cx, y: cy };
 const ly = (py * camDist) / denom;
 const zCam = Math.max(20, camDist - ly * sinT);
 const lx = (sx * zCam) / camDist;
 const dx = lx * cosR + ly * sinR;
 const dy = -lx * sinR + ly * cosR;
 return { x: Math.round((cx + dx) * 10) / 10, y: Math.round((cy + dy) * 10) / 10 };
}

function poly25DFlatWith(pts, z, pr) {
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = pr;
 let out = '';
 for (let i = 0; i < pts.length; i++) {
  const pt = pts[i];
  const dx = pt.x - cx, dy = pt.y - cy;
  const lx = dx * cosR - dy * sinR;
  const ly = dx * sinR + dy * cosR;
  const zCam = Math.max(20, camDist - ly * sinT - z * cosT);
  const persp = camDist / zCam;
  const px = lx * persp;
  const py = (ly * cosT - z * sinT) * persp + yOff;
  out += (i === 0 ? 'M' : 'L') + px.toFixed(1) + ' ' + py.toFixed(1);
 }
 return out + 'Z';
}

function quad25DWith(ax, ay, cx0, cy0, z0, z1, pr) {
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = pr;
 const d1x = ax - cx, d1y = ay - cy, d2x = cx0 - cx, d2y = cy0 - cy;
 const l1x = d1x * cosR - d1y * sinR, l1y = d1x * sinR + d1y * cosR;
 const l2x = d2x * cosR - d2y * sinR, l2y = d2x * sinR + d2y * cosR;
 const s10 = camDist / Math.max(20, camDist - l1y * sinT - z0 * cosT);
 const s20 = camDist / Math.max(20, camDist - l2y * sinT - z0 * cosT);
 const s21 = camDist / Math.max(20, camDist - l2y * sinT - z1 * cosT);
 const s11 = camDist / Math.max(20, camDist - l1y * sinT - z1 * cosT);
 return `M${(l1x * s10).toFixed(1)} ${((l1y * cosT - z0 * sinT) * s10 + yOff).toFixed(1)}L${(l2x * s20).toFixed(1)} ${((l2y * cosT - z0 * sinT) * s20 + yOff).toFixed(1)}L${(l2x * s21).toFixed(1)} ${((l2y * cosT - z1 * sinT) * s21 + yOff).toFixed(1)}L${(l1x * s11).toFixed(1)} ${((l1y * cosT - z1 * sinT) * s11 + yOff).toFixed(1)}Z`;
}

function path25DFlatWith(pts, z, pr) {
 if (!pts.length) return '';
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = pr;
 let out = '';
 for (let i = 0; i < pts.length; i++) {
  const pt = pts[i];
  const dx = pt.x - cx, dy = pt.y - cy;
  const lx = dx * cosR - dy * sinR;
  const ly = dx * sinR + dy * cosR;
  const zCam = Math.max(20, camDist - ly * sinT - z * cosT);
  const persp = camDist / zCam;
  out += (i === 0 ? 'M' : 'L') + (lx * persp).toFixed(1) + ' ' + ((ly * cosT - z * sinT) * persp + yOff).toFixed(1);
 }
 return out;
}

function poly25D(pts3, stage, progress = 1) {
 const pr = stage25DParams(stage, progress);
 return pts3.map(([x, y, z = 0], i) => {
  const p = project25DWith(x, y, z, pr);
  return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
 }).join(' ') + ' Z';
}

function path25D(pts, stage, z = 0, progress = 1) {
 return path25DFlatWith(C.flatten(pts), z, stage25DParams(stage, progress));
}

function stage25DAudiencePoint(stage, b) {
 const aud = stage?.audience || 'south';
 if (aud === 'north') return { x: b.cx, y: b.minY - 12 };
 if (aud === 'east') return { x: b.maxX + 12, y: b.cy };
 if (aud === 'west') return { x: b.minX - 12, y: b.cy };
 return { x: b.cx, y: b.maxY + 12 };
}

function stage25DRigPoint(stage, b, spotPos) {
 const aud = stage?.audience || 'south';
 if (aud === 'north') return { x: spotPos.x * 0.45, y: b.minY - b.height * 0.2 };
 if (aud === 'east') return { x: b.maxX + b.width * 0.2, y: spotPos.y * 0.45 };
 if (aud === 'west') return { x: b.minX - b.width * 0.2, y: spotPos.y * 0.45 };
 return { x: spotPos.x * 0.45, y: b.maxY + b.height * 0.2 };
}

// Decimate dense flattened curves to ~48 vertices for crisp 60/120fps 2.5D polygon rendering
function simplifyFlatPoly(pts, maxPts = 52) {
 if (!pts || pts.length <= maxPts) return pts || [];
 const step = pts.length / maxPts;
 const res = [];
 for (let i = 0; i < maxPts; i++) res.push(pts[Math.floor(i * step)]);
 if (pts.length > 1) res.push(pts[pts.length - 1]);
 return res;
}

// Build static scene snapshot once before an animated 2D <-> 2.5D transition so rAF updates SVG attributes in-place (zero innerHTML churn!)
function buildStage25DAnimSession(s, q, visualScale) {
 const svg = $('#stage');
 const stage = s.stage;
 const b = C.stageBounds(stage);
 const flatBound = simplifyFlatPoly(C.flatten(stage.boundary, true), 52);
 const viewTime = typeof choreoViewTime === 'function' ? choreoViewTime() : current;
 const lx = stageLightingPreview ? C.lightingStateAt(s, q, viewTime, null) : null;
 const hasLx = Boolean(lx && (lx.isPreview || lx.activeItem));
 const showGrid = Boolean($('#showGrid')?.checked);
 const prEnd = stage25DParams(stage, 1, b);

 // Pre-collect backstage wings
 const wings = [];
 for (const z of stage.backstage || []) {
  const pts = simplifyFlatPoly(C.flatten(z.points, true), 28);
  if (pts.length >= 3) wings.push(pts);
 }

 // Pre-collect front-facing apron segments (using target 2.5D depth)
 const lips = [];
 for (let i = 1; i < flatBound.length; i++) {
  const a = flatBound[i - 1], c = flatBound[i];
  if (project25DWith(a.x, a.y, 0, prEnd).depth > 0 || project25DWith(c.x, c.y, 0, prEnd).depth > 0) {
   lips.push([a.x, a.y, c.x, c.y]);
  }
 }

 // Pre-collect optional grid coordinates
 const gridXs = [], gridYs = [];
 if (showGrid) {
  const stepX = Math.max(8, Math.round(b.width / 10));
  const stepY = Math.max(8, Math.round(b.height / 7));
  for (let x = Math.ceil(b.minX / stepX) * stepX; x < b.maxX; x += stepX) gridXs.push(x);
  for (let y = Math.ceil(b.minY / stepY) * stepY; y < b.maxY; y += stepY) gridYs.push(y);
 }

 // Pre-collect anchors & walls
 const anchors = (stage.anchors || []).filter(a => C.point(a));
 const wallSegs = [];
 for (const w of stage.walls || []) {
  const pts = C.flatten(w.points);
  for (let i = 1; i < pts.length; i++) wallSegs.push([pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y]);
 }

 // Pre-collect routes
 const routes = [];
 const eventList = C.events(q);
 const chosen = !rehearsal && !playing && stagePhase !== 'live' && tool !== 'initial' && eventList.find(e => e.cue.id === selectedCue);
 if ($('#showRoutes')?.checked) {
  const routeEvents = chosen ? [chosen] : eventList.filter(e => e.cue.moves.some(m => {
   const t = C.moveEvent(e, m);
   return (current >= t.start && current <= t.end) || (rehearsal && t.start > current && m.entityId === focusActor);
  })).slice(0, 2);
  for (const e of routeEvents) {
   for (const m of e.cue.moves) {
    if (!rehearsal && !$('#allRoutes')?.checked && !selected.includes(m.entityId)) continue;
    const ent = entity(m.entityId);
    if (!ent) continue;
    const dim = rehearsal ? m.entityId !== focusActor : selected.length > 0 && !selected.includes(m.entityId);
    routes.push({ pts: C.flatten(m.points), col: safeColor(ent.color), dim });
   }
  }
 }

 // Pre-collect depth-sorted set props, actors, handheld props (sorted by 2.5D depth once)
 const drawItems = [];
 const propIdSet = new Set((s.props || []).map(pr => pr.id));
 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'set') continue;
  const pos = viewPosition(pid);
  if (!pos) continue;
  const dims = typeof setPropDimensions === 'function' ? setPropDimensions(en, visualScale) : { w: 10, h: 8 };
  const ang = C.propAngle(q, en, viewTime) * Math.PI / 180;
  const cosA = Math.cos(ang), sinA = Math.sin(ang), hw = dims.w / 2, hh = dims.h / 2;
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx0, ly0]) => ({
   x: pos.x + lx0 * cosA - ly0 * sinA,
   y: pos.y + lx0 * sinA + ly0 * cosA
  }));
  const maxH = en.shape === 'platform' ? 4.5 : en.shape === 'chair' ? 5.5 : 7.5;
  drawItems.push({
   kind: 'set', depth: project25DWith(pos.x, pos.y, 0, prEnd).depth,
   en, pos, corners, maxH, col: safeColor(en.color), sel: selected.includes(en.id)
  });
 }

 const rawActorItems = activeEntities().filter(en => !propIdSet.has(en.id)).map(ent => ({ ent, pos: viewPosition(ent.id) })).filter(it => it.pos);
 const actorLayouts = typeof computeActorDisplayLayout === 'function'
  ? computeActorDisplayLayout(stage, rawActorItems, { selectedIds: selected, focusId: rehearsal ? focusActor : '', draggingIds: drag?.kind === 'entities' ? drag.ids : [], visualScale })
  : rawActorItems.map(it => ({ ...it, realPos: it.pos, isOffstage: false, queued: false, crowded: false, showNamePill: selected.includes(it.ent.id) }));
 const poseHeights = { standing: 16, kneeling: 10.8, seated: 9.8, lying: 4.2 };
 for (const item of actorLayouts) {
  const { ent, pos, showNamePill } = item;
  const pose = C.poseAt(q, ent.id, viewTime);
  const poseMeta = typeof stagePoseMeta === 'function' ? stagePoseMeta(pose) : { short: '' };
  const label = String(ent.label || ent.name || '?');
  const headGlyph = pose !== 'standing' && poseMeta.short ? tr(poseMeta.short) : label;
  drawItems.push({
   kind: 'actor', depth: project25DWith(pos.x, pos.y, 0, prEnd).depth + 0.05,
   ent, pos, maxZ: poseHeights[pose] || 16, col: safeColor(ent.color),
   chosen: selected.includes(ent.id), highlight: rehearsal && focusActor === ent.id,
   dim: rehearsal && focusActor !== ent.id, headGlyph, showName: showNamePill || pose !== 'standing', showNamePill
  });
 }

 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'hand') continue;
  const st = C.propState(s, q, pid, viewTime);
  if (st.state === 'hidden' || !st.pos) continue;
  const maxZ = st.state === 'carried' || st.state === 'passing' ? 11.5 : st.onPropId ? 8.2 : 1.5;
  drawItems.push({
   kind: 'hand', depth: project25DWith(st.pos.x, st.pos.y, 0, prEnd).depth + 0.12,
   en, pos: st.pos, maxZ, carried: st.state === 'carried', col: safeColor(en.color)
  });
 }
 drawItems.sort((a, c) => a.depth - c.depth);

 // Mount lightweight SVG DOM skeleton ONCE (no feDropShadow filter!)
 const lineCol = hasLx ? '#ffffff1a' : '#8c7a5534';
 let html = `<defs><clipPath id="stage25DFloorClip"><path id="a25Clip" d=""/></clipPath></defs><g id="scene25d">`;
 wings.forEach((_, i) => { html += `<path id="a25Wing${i}" fill="#26201b" stroke="#665848" stroke-width=".45" stroke-dasharray="1.4 1.2"/>`; });
 lips.forEach((_, i) => { html += `<path id="a25Lip${i}" fill="#1c1512" stroke="#5b4938" stroke-width=".35"/>`; });
 html += `<path id="a25Floor" fill="${hasLx ? '#241b17' : '#e6ddc9'}" stroke="#9b8359" stroke-width=".75" data-obj="stage"/>`;
 html += `<g clip-path="url(#stage25DFloorClip)" pointer-events="none">`;
 gridXs.forEach((_, i) => { html += `<line id="a25Gx${i}" stroke="${lineCol}" stroke-width=".32"/>`; });
 gridYs.forEach((_, i) => { html += `<line id="a25Gy${i}" stroke="${lineCol}" stroke-width=".32"/>`; });
 html += `<line id="a25Cl" stroke="${hasLx ? '#f0d8a835' : '#9a825455'}" stroke-width=".45" stroke-dasharray="1.8 1.6"/>`;
 if (hasLx) {
  const bright = Math.max(lx.foh, lx.wash * 0.72, lx.spot * 0.8);
  const veil = lx.isBlackout ? 0.86 : Math.max(0.05, 0.72 - bright * 0.65);
  html += `<path id="a25LxVeil" fill="#0a080d" opacity="${veil.toFixed(3)}"/>`;
  if (!lx.isBlackout && lx.foh > 0.01) html += `<path id="a25LxFoh" fill="#fff3d6" opacity="${(lx.foh * 0.24).toFixed(3)}"/>`;
  if (!lx.isBlackout && lx.spot > 0.01 && lx.spotPos) html += `<ellipse id="a25LxSpot" fill="#fffaf0" opacity="${(lx.spot * 0.44).toFixed(3)}"/>`;
 }
 html += `</g>`;
 anchors.forEach((a, i) => {
  html += `<g pointer-events="none"><path id="a25AnP${i}" stroke="#c9a562" stroke-width=".45"/><text id="a25AnT${i}" text-anchor="middle" fill="${hasLx ? '#e8dcc4' : '#5e5038'}" font-weight="500">${esc(a.name)}</text></g>`;
 });
 wallSegs.forEach((_, i) => { html += `<path id="a25Wall${i}" fill="#3d3128cc" stroke="#9e825a88" stroke-width=".4"/>`; });
 routes.forEach((r, i) => { html += `<path id="a25Rt${i}" fill="none" stroke="${r.col}" stroke-width="${r.dim ? .45 : .85}" stroke-dasharray="1.8 1.2" opacity="${r.dim ? .22 : .85}" pointer-events="none"/>`; });
 drawItems.forEach((it, i) => {
  if (it.kind === 'set') {
   html += `<g data-entity="${esc(it.en.id)}" class="object-control">`;
   for (let k = 0; k < 4; k++) html += `<path id="a25Ps${i}_${k}" fill="${it.col}" fill-opacity=".68" stroke="#1b1512aa" stroke-width=".35"/>`;
   html += `<path id="a25Pt${i}" fill="${it.col}" stroke="${it.sel ? '#f0c96e' : '#fff5e0aa'}" stroke-width="${it.sel ? .85 : .45}"/>`;
   html += `<text id="a25Pl${i}" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-weight="600" pointer-events="none">${esc(it.en.label || it.en.name)}</text></g>`;
  } else if (it.kind === 'actor') {
   html += `<g data-entity="${esc(it.ent.id)}" opacity="${it.dim ? .34 : 1}" class="object-control">`;
   html += `<ellipse id="a25As${i}" fill="#000000" opacity="0"/>`;
   if (it.highlight || it.chosen) html += `<ellipse id="a25Ar${i}" fill="none" stroke="${it.highlight ? '#e8b959' : '#ffffff'}" stroke-width=".65"/>`;
   html += `<rect id="a25Ab${i}" fill="${it.col}" stroke="#1a141280" stroke-width=".4"/>`;
   html += `<circle id="a25Ah${i}" fill="${it.col}" stroke="#fffae8" stroke-width=".48"/>`;
   html += `<text id="a25Ag${i}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-weight="700" pointer-events="none">${esc(it.headGlyph)}</text>`;
   if (it.showName) html += `<text id="a25An${i}" text-anchor="middle" dominant-baseline="middle" fill="#211b14" stroke="#fff5df" paint-order="stroke" font-weight="${it.showNamePill ? 700 : 500}" pointer-events="none">${esc(it.ent.name)}</text>`;
   html += `</g>`;
  } else if (it.kind === 'hand') {
   html += `<g data-prop-badge="${esc(it.en.id)}" class="object-control"><circle id="a25Hc${i}" fill="${it.col}" stroke="#fff7df" stroke-width=".4"/><text id="a25Ht${i}" text-anchor="middle" dominant-baseline="middle" fill="#fff" pointer-events="none">${esc(it.en.icon || it.en.label || '✦')}</text></g>`;
  }
 });
 html += `<text id="a25Aud" text-anchor="middle" font-size="3.1" font-weight="600" letter-spacing=".6" pointer-events="none">${esc(tr('— 观 众 侧 —'))}</text>`;
 html += `</g>`;
 svg.innerHTML = html;

 // Cache direct DOM handles once (zero querySelector inside rAF!)
 const byId = id => svg.querySelector('#' + id);
 const refs = {
  clip: byId('a25Clip'), floor: byId('a25Floor'), cl: byId('a25Cl'),
  lxVeil: byId('a25LxVeil'), lxFoh: byId('a25LxFoh'), lxSpot: byId('a25LxSpot'),
  aud: byId('a25Aud'),
  wings: wings.map((_, i) => byId('a25Wing' + i)),
  lips: lips.map((_, i) => byId('a25Lip' + i)),
  gxs: gridXs.map((_, i) => byId('a25Gx' + i)),
  gys: gridYs.map((_, i) => byId('a25Gy' + i)),
  anchors: anchors.map((_, i) => ({ p: byId('a25AnP' + i), t: byId('a25AnT' + i) })),
  walls: wallSegs.map((_, i) => byId('a25Wall' + i)),
  routes: routes.map((_, i) => byId('a25Rt' + i)),
  items: drawItems.map((it, i) => it.kind === 'set'
   ? { sides: [0, 1, 2, 3].map(k => byId(`a25Ps${i}_${k}`)), top: byId('a25Pt' + i), lbl: byId('a25Pl' + i) }
   : it.kind === 'actor'
    ? { sh: byId('a25As' + i), ring: byId('a25Ar' + i), body: byId('a25Ab' + i), head: byId('a25Ah' + i), glyph: byId('a25Ag' + i), name: byId('a25An' + i) }
    : { c: byId('a25Hc' + i), t: byId('a25Ht' + i) })
 };
 const audWorld = stage25DAudiencePoint(stage, b);

 return function updateFrame(p) {
  const pr = stage25DParams(stage, p, b);
  const lipH = 6.5 * p;
  const wallH = 22 * p;
  const fp = poly25DFlatWith(flatBound, 0, pr);

  if (refs.clip) refs.clip.setAttribute('d', fp);
  if (refs.floor) refs.floor.setAttribute('d', fp);
  if (refs.lxVeil) refs.lxVeil.setAttribute('d', fp);
  if (refs.lxFoh) refs.lxFoh.setAttribute('d', fp);
  if (refs.lxSpot && lx?.spotPos) {
   const sp = project25DWith(lx.spotPos.x, lx.spotPos.y, 0, pr);
   const sr = Math.max(8, Math.min(b.width, b.height) * 0.16) * sp.s;
   refs.lxSpot.setAttribute('cx', sp.x.toFixed(1));
   refs.lxSpot.setAttribute('cy', sp.y.toFixed(1));
   refs.lxSpot.setAttribute('rx', sr.toFixed(1));
   refs.lxSpot.setAttribute('ry', (sr * (1 - 0.32 * p)).toFixed(1));
  }

  for (let i = 0; i < wings.length; i++) {
   const el = refs.wings[i];
   if (!el) continue;
   el.setAttribute('d', poly25DFlatWith(wings[i], 0, pr));
   el.setAttribute('opacity', (0.55 + 0.25 * p).toFixed(2));
  }
  for (let i = 0; i < lips.length; i++) {
   const el = refs.lips[i];
   if (!el) continue;
   if (lipH > 0.15) {
    const [ax, ay, cx0, cy0] = lips[i];
    el.setAttribute('d', quad25DWith(ax, ay, cx0, cy0, 0, -lipH, pr));
   } else {
    el.setAttribute('d', '');
   }
  }
  for (let i = 0; i < gridXs.length; i++) {
   const el = refs.gxs[i];
   if (!el) continue;
   const p0 = project25DWith(gridXs[i], b.minY, 0, pr), p1 = project25DWith(gridXs[i], b.maxY, 0, pr);
   el.setAttribute('x1', p0.x.toFixed(1)); el.setAttribute('y1', p0.y.toFixed(1));
   el.setAttribute('x2', p1.x.toFixed(1)); el.setAttribute('y2', p1.y.toFixed(1));
  }
  for (let i = 0; i < gridYs.length; i++) {
   const el = refs.gys[i];
   if (!el) continue;
   const p0 = project25DWith(b.minX, gridYs[i], 0, pr), p1 = project25DWith(b.maxX, gridYs[i], 0, pr);
   el.setAttribute('x1', p0.x.toFixed(1)); el.setAttribute('y1', p0.y.toFixed(1));
   el.setAttribute('x2', p1.x.toFixed(1)); el.setAttribute('y2', p1.y.toFixed(1));
  }
  if (refs.cl) {
   const cl0 = project25DWith(b.cx, b.minY, 0, pr), cl1 = project25DWith(b.cx, b.maxY, 0, pr);
   refs.cl.setAttribute('x1', cl0.x.toFixed(1)); refs.cl.setAttribute('y1', cl0.y.toFixed(1));
   refs.cl.setAttribute('x2', cl1.x.toFixed(1)); refs.cl.setAttribute('y2', cl1.y.toFixed(1));
  }
  for (let i = 0; i < anchors.length; i++) {
   const a = anchors[i], r = refs.anchors[i];
   if (!r.p || !r.t) continue;
   const pt = project25DWith(a.x, a.y, 0.15 * p, pr);
   const sz = Math.max(1.2, 1.5 * pt.s), fs = Math.max(1.8, Math.min(2.6, 2.2 * pt.s));
   r.p.setAttribute('d', `M${(pt.x - sz).toFixed(1)} ${pt.y.toFixed(1)}h${(sz * 2).toFixed(1)}M${pt.x.toFixed(1)} ${(pt.y - sz).toFixed(1)}v${(sz * 2).toFixed(1)}`);
   r.t.setAttribute('x', pt.x.toFixed(1));
   r.t.setAttribute('y', (pt.y + sz + fs).toFixed(1));
   r.t.setAttribute('font-size', fs.toFixed(2));
  }
  for (let i = 0; i < wallSegs.length; i++) {
   const el = refs.walls[i];
   if (!el) continue;
   const [ax, ay, cx0, cy0] = wallSegs[i];
   el.setAttribute('d', quad25DWith(ax, ay, cx0, cy0, 0, Math.max(0.25, wallH), pr));
  }
  for (let i = 0; i < routes.length; i++) {
   const el = refs.routes[i];
   if (el) el.setAttribute('d', path25DFlatWith(routes[i].pts, 0.3 * p, pr));
  }

  for (let i = 0; i < drawItems.length; i++) {
   const it = drawItems[i], r = refs.items[i];
   if (it.kind === 'set') {
    const zH = it.maxH * p;
    for (let k = 0; k < 4; k++) {
     const a = it.corners[k], c = it.corners[(k + 1) % 4];
     if (r.sides[k]) r.sides[k].setAttribute('d', zH > 0.2 ? quad25DWith(a.x, a.y, c.x, c.y, 0, zH, pr) : '');
    }
    if (r.top) r.top.setAttribute('d', poly25DFlatWith(it.corners, zH, pr));
    if (r.lbl) {
     const topC = project25DWith(it.pos.x, it.pos.y, zH, pr);
     r.lbl.setAttribute('x', topC.x.toFixed(1));
     r.lbl.setAttribute('y', topC.y.toFixed(1));
     r.lbl.setAttribute('font-size', (2.6 * topC.s).toFixed(2));
    }
   } else if (it.kind === 'actor') {
    const pos = playing ? C.visualPosition(q, it.ent.id, current) || it.pos : it.pos;
    const foot = project25DWith(pos.x, pos.y, 0, pr);
    const head = project25DWith(pos.x, pos.y, it.maxZ * p, pr);
    const rFoot = Math.max(2.6, 4.4 * foot.s);
    const rHead = Math.max(2.6, (3.7 * p + 4.0 * (1 - p)) * head.s);
    const bodyW = rHead * 1.38;
    const bodyTop = head.y + rHead * 0.45;
    const bodyH = Math.max(0, foot.y - bodyTop);
    if (r.sh) {
     r.sh.setAttribute('cx', foot.x.toFixed(1));
     r.sh.setAttribute('cy', foot.y.toFixed(1));
     r.sh.setAttribute('rx', (rFoot * 1.15).toFixed(1));
     r.sh.setAttribute('ry', (rFoot * (0.62 * p + (1 - p))).toFixed(1));
     r.sh.setAttribute('opacity', p > 0.08 ? (0.35 * p).toFixed(2) : '0');
    }
    if (r.ring) {
     r.ring.setAttribute('cx', foot.x.toFixed(1));
     r.ring.setAttribute('cy', foot.y.toFixed(1));
     r.ring.setAttribute('rx', (rFoot * 1.5).toFixed(1));
     r.ring.setAttribute('ry', (rFoot * (0.85 * p + 1.25 * (1 - p))).toFixed(1));
    }
    if (r.body) {
     if (bodyH > 0.6) {
      r.body.setAttribute('x', (head.x - bodyW / 2).toFixed(1));
      r.body.setAttribute('y', bodyTop.toFixed(1));
      r.body.setAttribute('width', bodyW.toFixed(1));
      r.body.setAttribute('height', bodyH.toFixed(1));
      r.body.setAttribute('rx', (bodyW / 2).toFixed(1));
      r.body.setAttribute('opacity', '1');
     } else {
      r.body.setAttribute('opacity', '0');
     }
    }
    if (r.head) {
     r.head.setAttribute('cx', head.x.toFixed(1));
     r.head.setAttribute('cy', head.y.toFixed(1));
     r.head.setAttribute('r', rHead.toFixed(1));
    }
    if (r.glyph) {
     r.glyph.setAttribute('x', head.x.toFixed(1));
     r.glyph.setAttribute('y', (head.y + 0.1).toFixed(1));
     r.glyph.setAttribute('font-size', Math.min(rHead * 0.95, rHead * 3.1 / (it.headGlyph.length || 1)).toFixed(2));
    }
    if (r.name) {
     const fs = Math.max(2.4, Math.min(4.2, 11 / visualScale));
     r.name.setAttribute('x', head.x.toFixed(1));
     r.name.setAttribute('y', (head.y - rHead - fs * 0.95).toFixed(1));
     r.name.setAttribute('font-size', fs.toFixed(2));
     r.name.setAttribute('stroke-width', (fs * 0.32).toFixed(2));
    }
   } else if (it.kind === 'hand') {
    const pt = project25DWith(it.pos.x, it.pos.y, it.maxZ * p, pr);
    const rad = Math.max(2.0, 2.7 * pt.s);
    const cxH = pt.x + (it.carried ? rad * 1.4 : 0);
    if (r.c) { r.c.setAttribute('cx', cxH.toFixed(1)); r.c.setAttribute('cy', pt.y.toFixed(1)); r.c.setAttribute('r', rad.toFixed(1)); }
    if (r.t) { r.t.setAttribute('x', cxH.toFixed(1)); r.t.setAttribute('y', (pt.y + 0.08).toFixed(1)); r.t.setAttribute('font-size', (rad * 1.05).toFixed(2)); }
   }
  }

  if (refs.aud) {
   const audPt = project25DWith(audWorld.x, audWorld.y, -lipH, pr);
   refs.aud.setAttribute('x', audPt.x.toFixed(1));
   refs.aud.setAttribute('y', (audPt.y + 4 * p).toFixed(1));
   refs.aud.setAttribute('fill', p > 0.4 ? '#a89a82' : '#685d4a');
  }
 };
}

function setStageView25D(next) {
 const target = Boolean(next);
 stageView25D = target;
 const btn = $('#stage25DBtn');
 if (btn) {
  btn.classList.toggle('selected', stageView25D);
  btn.setAttribute('aria-pressed', String(stageView25D));
  setText(btn, stageView25D ? '2.5D' : '2D');
 }
 cancelAnimationFrame(stage25DAnimFrame);
 stage25DAnimFrame = 0;
 const end = stageView25D ? 1 : 0;
 const svg = $('#stage');
 const s = show(), q = song();
 if (!canAnimateUI() || !svg?.clientWidth || !s || !q) {
  stage25DProgress = end;
  renderStage();
  return;
 }
 const start = stage25DProgress;
 if (Math.abs(end - start) < 0.001) {
  stage25DProgress = end;
  renderStage();
  return;
 }

 // Compute viewport metrics once and build reusable SVG DOM session for zero-churn 60/120fps motion
 const camera = stageCamera(s.stage);
 const [vw, vh] = camera(start);
 const visualScale = Math.max(0.2, Math.min(svg.clientWidth / vw, svg.clientHeight / vh));
 setStageViewport(svg, vw, vh, start);
 const updateFrame = buildStage25DAnimSession(s, q, visualScale);
 updateFrame(start);

 const duration = Math.max(100, 235 * Math.abs(end - start));
 const t0 = performance.now();
 const step = now => {
  const u = Math.min(1, Math.max(0, (now - t0) / duration));
  stage25DProgress = start + (end - start) * easeOutCubic(u);
  const [w, h] = camera(stage25DProgress);
  setStageViewport(svg, w, h, stage25DProgress);
  updateFrame(stage25DProgress);
  if (u < 1) {
   stage25DAnimFrame = requestAnimationFrame(step);
  } else {
   stage25DProgress = end;
   stage25DAnimFrame = 0;
   stage25DAnimInternal = true;
   try { renderStage(); } finally { stage25DAnimInternal = false; }
  }
 };
 stage25DAnimFrame = requestAnimationFrame(step);
}

// Steady-state 2.5D renderer (dragging, playback, editing in 2.5D) — precomputed params + zero feDropShadow filter
function renderStage25DHTML(s, q, visualScale, vw, vh, progress = 1) {
 const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
 const stage = s.stage;
 const b = C.stageBounds(stage);
 const pr = stage25DParams(stage, p, b);
 const flatBound = simplifyFlatPoly(C.flatten(stage.boundary, true), 56);
 const viewTime = typeof choreoViewTime === 'function' ? choreoViewTime() : current;
 const lx = stageLightingPreview ? C.lightingStateAt(s, q, viewTime, null) : null;
 const hasLx = Boolean(lx && (lx.isPreview || lx.activeItem));
 const lipH = 6.5 * p;
 const wallH = 22 * p;
 const showGrid = Boolean($('#showGrid')?.checked);

 const floorPath = poly25DFlatWith(flatBound, 0, pr);
 let html = `<defs><clipPath id="stage25DFloorClip"><path d="${floorPath}"/></clipPath></defs><g id="scene25d">`;

 for (const z of stage.backstage || []) {
  const pts = simplifyFlatPoly(C.flatten(z.points, true), 28);
  if (pts.length < 3) continue;
  html += `<path d="${poly25DFlatWith(pts, 0, pr)}" data-obj="backstage" data-id="${esc(z.id)}" fill="#26201b" stroke="#665848" stroke-width=".45" stroke-dasharray="1.4 1.2" opacity="${(0.55 + 0.25 * p).toFixed(2)}"/>`;
 }

 if (lipH > 0.15) {
  for (let i = 1; i < flatBound.length; i++) {
   const a = flatBound[i - 1], c = flatBound[i];
   if (project25DWith(a.x, a.y, 0, pr).depth > 0 || project25DWith(c.x, c.y, 0, pr).depth > 0) {
    html += `<path d="${quad25DWith(a.x, a.y, c.x, c.y, 0, -lipH, pr)}" fill="#1c1512" stroke="#5b4938" stroke-width=".35"/>`;
   }
  }
 }

 html += `<path d="${floorPath}" fill="${hasLx ? '#241b17' : '#e6ddc9'}" stroke="#9b8359" stroke-width=".75" data-obj="stage"/>`;
 html += `<g clip-path="url(#stage25DFloorClip)" pointer-events="none">`;
 if (showGrid) {
  const stepX = Math.max(8, Math.round(b.width / 10));
  const stepY = Math.max(8, Math.round(b.height / 7));
  const lineCol = hasLx ? '#ffffff1a' : '#8c7a5534';
  for (let x = Math.ceil(b.minX / stepX) * stepX; x < b.maxX; x += stepX) {
   const p0 = project25DWith(x, b.minY, 0, pr), p1 = project25DWith(x, b.maxY, 0, pr);
   html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".32"/>`;
  }
  for (let y = Math.ceil(b.minY / stepY) * stepY; y < b.maxY; y += stepY) {
   const p0 = project25DWith(b.minX, y, 0, pr), p1 = project25DWith(b.maxX, y, 0, pr);
   html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".32"/>`;
  }
 }
 const cl0 = project25DWith(b.cx, b.minY, 0, pr), cl1 = project25DWith(b.cx, b.maxY, 0, pr);
 html += `<line x1="${cl0.x.toFixed(1)}" y1="${cl0.y.toFixed(1)}" x2="${cl1.x.toFixed(1)}" y2="${cl1.y.toFixed(1)}" stroke="${hasLx ? '#f0d8a835' : '#9a825455'}" stroke-width=".45" stroke-dasharray="1.8 1.6"/>`;

 if (hasLx) {
  const bright = Math.max(lx.foh, lx.wash * 0.72, lx.spot * 0.8);
  const veil = lx.isBlackout ? 0.86 : Math.max(0.05, 0.72 - bright * 0.65);
  html += `<path d="${floorPath}" fill="#0a080d" opacity="${veil.toFixed(3)}"/>`;
  if (!lx.isBlackout) {
   if (lx.foh > 0.01) html += `<path d="${floorPath}" fill="#fff3d6" opacity="${(lx.foh * 0.24).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   for (const zId of C.LIGHTING_ZONES) {
    const w = lx.zoneWeights[zId] || 0;
    if (w <= 0.01) continue;
    const ctr = C.stageZoneCenter(stage, zId);
    const pt = project25DWith(ctr.x, ctr.y, 0, pr);
    html += `<ellipse cx="${pt.x.toFixed(1)}" cy="${pt.y.toFixed(1)}" rx="${(b.width * 0.22 * pt.s).toFixed(1)}" ry="${(b.height * 0.22 * pt.s).toFixed(1)}" fill="${lx.color}" opacity="${(w * 0.42).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
   if (lx.spot > 0.01 && lx.spotPos) {
    const sp = project25DWith(lx.spotPos.x, lx.spotPos.y, 0, pr);
    const sr = Math.max(8, Math.min(b.width, b.height) * 0.16) * sp.s;
    html += `<ellipse cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" rx="${sr.toFixed(1)}" ry="${(sr * (1 - 0.32 * p)).toFixed(1)}" fill="#fffaf0" opacity="${(lx.spot * 0.52).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
  }
 }
 html += `</g>`;

 for (const a of stage.anchors || []) {
  if (!C.point(a)) continue;
  const pt = project25DWith(a.x, a.y, 0.15 * p, pr);
  const sz = Math.max(1.2, 1.5 * pt.s), fs = Math.max(1.8, Math.min(2.6, 2.2 * pt.s));
  html += `<g data-obj="anchor" data-id="${esc(a.id)}" style="cursor:pointer"><path d="M ${(pt.x - sz).toFixed(1)} ${pt.y.toFixed(1)} h ${(sz * 2).toFixed(1)} M ${pt.x.toFixed(1)} ${(pt.y - sz).toFixed(1)} v ${(sz * 2).toFixed(1)}" stroke="#c9a562" stroke-width=".45"/><text x="${pt.x.toFixed(1)}" y="${(pt.y + sz + fs).toFixed(1)}" text-anchor="middle" fill="${hasLx ? '#e8dcc4' : '#5e5038'}" font-size="${fs.toFixed(2)}" font-weight="500" pointer-events="none">${esc(a.name)}</text></g>`;
 }

 for (const w of stage.walls || []) {
  const pts = C.flatten(w.points);
  for (let i = 1; i < pts.length; i++) {
   const a = pts[i - 1], c = pts[i];
   if (wallH > 0.4) {
    html += `<path d="${quad25DWith(a.x, a.y, c.x, c.y, 0, wallH, pr)}" data-obj="wall" data-id="${esc(w.id)}" fill="#3d3128cc" stroke="#9e825a88" stroke-width=".4"/>`;
   } else {
    const pa = project25DWith(a.x, a.y, 0, pr), pc = project25DWith(c.x, c.y, 0, pr);
    html += `<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pc.x.toFixed(1)}" y2="${pc.y.toFixed(1)}" stroke="#5e503b" stroke-width="1.4" stroke-linecap="round"/>`;
   }
  }
 }

 const eventList = C.events(q);
 const chosen = !rehearsal && !playing && stagePhase !== 'live' && tool !== 'initial' && eventList.find(e => e.cue.id === selectedCue);
 if ($('#showRoutes')?.checked) {
  const routeEvents = chosen ? [chosen] : eventList.filter(e => e.cue.moves.some(m => {
   const t = C.moveEvent(e, m);
   return (current >= t.start && current <= t.end) || (rehearsal && t.start > current && m.entityId === focusActor);
  })).slice(0, 2);
  for (const e of routeEvents) {
   for (const m of e.cue.moves) {
    if (!rehearsal && !$('#allRoutes')?.checked && !selected.includes(m.entityId)) continue;
    const ent = entity(m.entityId);
    if (!ent) continue;
    const dim = rehearsal ? m.entityId !== focusActor : selected.length > 0 && !selected.includes(m.entityId);
    html += `<path d="${path25DFlatWith(C.flatten(m.points), 0.3 * p, pr)}" fill="none" stroke="${safeColor(ent.color)}" stroke-width="${dim ? .45 : .85}" stroke-dasharray="1.8 1.2" opacity="${dim ? .22 : .85}" data-obj="move" data-id="${esc(m.id)}"/>`;
   }
  }
 }

 const drawQueue = [];
 const propIdSet = new Set((s.props || []).map(x => x.id));

 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'set') continue;
  const pos = viewPosition(pid);
  if (!pos) continue;
  const dims = typeof setPropDimensions === 'function' ? setPropDimensions(en, visualScale) : { w: 10, h: 8 };
  const ang = C.propAngle(q, en, viewTime) * Math.PI / 180;
  const cosA = Math.cos(ang), sinA = Math.sin(ang), hw = dims.w / 2, hh = dims.h / 2;
  const zH = (en.shape === 'platform' ? 4.5 : en.shape === 'chair' ? 5.5 : 7.5) * p;
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx0, ly0]) => ({
   x: pos.x + lx0 * cosA - ly0 * sinA,
   y: pos.y + lx0 * sinA + ly0 * cosA
  }));
  drawQueue.push({
   depth: project25DWith(pos.x, pos.y, 0, pr).depth,
   render: () => {
    const col = safeColor(en.color), sel = selected.includes(en.id);
    let out = `<g data-entity="${esc(en.id)}" class="object-control">`;
    if (zH > 0.2) {
     for (let i = 0; i < 4; i++) {
      const a = corners[i], c = corners[(i + 1) % 4];
      out += `<path d="${quad25DWith(a.x, a.y, c.x, c.y, 0, zH, pr)}" fill="${col}" fill-opacity=".68" stroke="#1b1512aa" stroke-width=".35"/>`;
     }
    }
    out += `<path d="${poly25DFlatWith(corners, zH, pr)}" fill="${col}" stroke="${sel ? '#f0c96e' : '#fff5e0aa'}" stroke-width="${sel ? .85 : .45}"/>`;
    const topC = project25DWith(pos.x, pos.y, zH, pr);
    out += `<text x="${topC.x.toFixed(1)}" y="${topC.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-size="${(2.6 * topC.s).toFixed(2)}" font-weight="600" pointer-events="none">${esc(en.label || en.name)}</text></g>`;
    return out;
   }
  });
 }

 const rawActorItems = activeEntities().filter(en => !propIdSet.has(en.id)).map(ent => ({ ent, pos: viewPosition(ent.id) })).filter(it => it.pos);
 const actorLayouts = typeof computeActorDisplayLayout === 'function'
  ? computeActorDisplayLayout(stage, rawActorItems, { selectedIds: selected, focusId: rehearsal ? focusActor : '', draggingIds: drag?.kind === 'entities' ? drag.ids : [], visualScale })
  : rawActorItems.map(it => ({ ...it, realPos: it.pos, isOffstage: false, queued: false, crowded: false, showNamePill: selected.includes(it.ent.id) }));

 const poseHeights = { standing: 16, kneeling: 10.8, seated: 9.8, lying: 4.2 };
 for (const item of actorLayouts) {
  const { ent, pos, showNamePill } = item;
  const foot = project25DWith(pos.x, pos.y, 0, pr);
  const pose = C.poseAt(q, ent.id, viewTime);
  const head = project25DWith(pos.x, pos.y, (poseHeights[pose] || 16) * p, pr);
  const chosenEnt = selected.includes(ent.id), highlight = rehearsal && focusActor === ent.id, dim = rehearsal && !highlight;
  const col = safeColor(ent.color), label = String(ent.label || ent.name || '?');
  drawQueue.push({
   depth: foot.depth + 0.05,
   render: () => {
    const rFoot = Math.max(2.6, 4.4 * foot.s);
    const rHead = Math.max(2.6, (3.7 * p + 4.0 * (1 - p)) * head.s);
    const bodyW = rHead * 1.38, bodyTop = head.y + rHead * 0.45, bodyH = Math.max(0, foot.y - bodyTop);
    const poseMeta = typeof stagePoseMeta === 'function' ? stagePoseMeta(pose) : { short: '' };
    const headGlyph = pose !== 'standing' && poseMeta.short ? tr(poseMeta.short) : label;
    let out = `<g data-entity="${esc(ent.id)}" role="button" aria-label="${esc(ent.name)}" tabindex="0" opacity="${dim ? .34 : 1}" class="object-control">`;
    if (p > 0.08) out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.15).toFixed(1)}" ry="${(rFoot * (0.62 * p + (1 - p))).toFixed(1)}" fill="#000000" opacity="${(0.35 * p).toFixed(2)}"/>`;
    if (highlight || chosenEnt) out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.5).toFixed(1)}" ry="${(rFoot * (0.85 * p + 1.25 * (1 - p))).toFixed(1)}" fill="none" stroke="${highlight ? '#e8b959' : '#ffffff'}" stroke-width=".65"/>`;
    if (bodyH > 0.6) out += `<rect x="${(head.x - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="${(bodyW / 2).toFixed(1)}" fill="${col}" stroke="#1a141280" stroke-width=".4"/>`;
    out += `<circle cx="${head.x.toFixed(1)}" cy="${head.y.toFixed(1)}" r="${rHead.toFixed(1)}" fill="${col}" stroke="#fffae8" stroke-width=".48"/>`;
    out += `<text x="${head.x.toFixed(1)}" y="${(head.y + 0.1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${Math.min(rHead * 0.95, rHead * 3.1 / (headGlyph.length || 1)).toFixed(2)}" font-weight="700" pointer-events="none">${esc(headGlyph)}</text>`;
    if (showNamePill || pose !== 'standing') {
     const fs = Math.max(2.4, Math.min(4.2, 11 / visualScale));
     out += `<text x="${head.x.toFixed(1)}" y="${(head.y - rHead - fs * 0.95).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#211b14" stroke="#fff5df" stroke-width="${(fs * 0.32).toFixed(2)}" paint-order="stroke" font-size="${fs.toFixed(2)}" font-weight="${showNamePill ? 700 : 500}" pointer-events="none">${esc(ent.name)}</text>`;
    }
    return out + `</g>`;
   }
  });
 }

 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'hand') continue;
  const st = C.propState(s, q, pid, viewTime);
  if (st.state === 'hidden' || !st.pos) continue;
  const pt = project25DWith(st.pos.x, st.pos.y, (st.state === 'carried' || st.state === 'passing' ? 11.5 : st.onPropId ? 8.2 : 1.5) * p, pr);
  drawQueue.push({
   depth: pt.depth + 0.12,
   render: () => {
    const r = Math.max(2.0, 2.7 * pt.s);
    const cxH = pt.x + (st.state === 'carried' ? r * 1.4 : 0);
    return `<g data-prop-badge="${esc(en.id)}" class="object-control"><circle cx="${cxH.toFixed(1)}" cy="${pt.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${safeColor(en.color)}" stroke="#fff7df" stroke-width=".4"/><text x="${cxH.toFixed(1)}" y="${(pt.y + 0.08).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${(r * 1.05).toFixed(2)}" pointer-events="none">${esc(en.icon || en.label || '✦')}</text></g>`;
   }
  });
 }

 drawQueue.sort((a, c) => a.depth - c.depth);
 for (const item of drawQueue) html += item.render();
 html += stageRouteControls(visualScale, pr);

 if (hasLx && !lx.isBlackout && lx.spot > 0.01 && lx.spotPos && p > 0.12) {
  const rig = stage25DRigPoint(stage, b, lx.spotPos);
  const topRig = project25DWith(rig.x, rig.y, 44 * p, pr);
  const foot = project25DWith(lx.spotPos.x, lx.spotPos.y, 0, pr);
  const rSpread = Math.max(8, Math.min(b.width, b.height) * 0.14) * foot.s;
  html += `<polygon points="${(topRig.x - 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(topRig.x + 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(foot.x + rSpread).toFixed(1)},${foot.y.toFixed(1)} ${(foot.x - rSpread).toFixed(1)},${foot.y.toFixed(1)}" fill="${lx.color}" opacity="${(lx.spot * 0.22 * p).toFixed(3)}" style="mix-blend-mode:screen" pointer-events="none"/>`;
 }

 const audWorld = stage25DAudiencePoint(stage, b);
 const audPt = project25DWith(audWorld.x, audWorld.y, -lipH, pr);
 html += `<text x="${audPt.x.toFixed(1)}" y="${(audPt.y + 4 * p).toFixed(1)}" text-anchor="middle" font-size="3.1" font-weight="600" fill="${p > 0.4 ? '#a89a82' : '#685d4a'}" letter-spacing=".6" pointer-events="none">${esc(tr('— 观 众 侧 —'))}</text>`;
 return html + `</g>`;
}

// =========================================================================
// 2. Workspace View-Switching Animations (Sliding Tab Pill + View Entrance)
// =========================================================================

const WORKSPACE_VIEW_ORDER = ['edit', 'rehearse', 'sing', 'song-video', 'reminder', 'show'];
let lastWorkspaceView = '';
let lastCastSubbarVisible = false;

function currentWorkspaceView() {
 if (typeof showModeOpen !== 'undefined' && showModeOpen) return 'show';
 if (typeof reminderOpen !== 'undefined' && reminderOpen) return 'reminder';
 if (typeof songVideoOpen !== 'undefined' && songVideoOpen) return 'song-video';
 if (singing) return 'sing';
 return rehearsal ? 'rehearse' : 'edit';
}

function triggerElementAnimation(el, className, durationMs = 280) {
 if (!el || !canAnimateUI()) return;
 clearTimeout(el._sbAnimTimer);
 el.classList.remove('sb-view-enter-next', 'sb-view-enter-prev', 'sb-subbar-enter', 'sb-pip-enter');
 void el.offsetWidth;
 el.classList.add(className);
 const clear = () => {
  clearTimeout(el._sbAnimTimer);
  el._sbAnimTimer = 0;
  el.classList.remove(className);
 };
 el.addEventListener?.('animationend', clear, { once: true });
 el._sbAnimTimer = setTimeout(clear, durationMs + 80);
}

function positionTabPill(containerSelector) {
 if (!canAnimateUI()) return;
 const container = $(containerSelector);
 if (!container || container.classList?.contains('hidden')) return;
 const active = container.querySelector?.('button.selected, button[aria-pressed="true"]');
 if (!active || !(active.offsetWidth > 0)) return;
 container.style.setProperty('--pill-x', active.offsetLeft + 'px');
 container.style.setProperty('--pill-w', active.offsetWidth + 'px');
 if (!container.classList.contains('has-pill')) {
  container.classList.add('has-pill');
  requestAnimationFrame(() => container.classList.add('pill-animated'));
 }
}

function syncWorkspaceViewTransitions() {
 const view = currentWorkspaceView();
 const subbar = $('#castSubBar');
 const subbarVisible = Boolean(subbar && !subbar.classList.contains('hidden'));
 if (subbarVisible && !lastCastSubbarVisible) {
  triggerElementAnimation(subbar, 'sb-subbar-enter', 220);
 }
 lastCastSubbarVisible = subbarVisible;

 if (lastWorkspaceView && lastWorkspaceView !== view) {
  const prevIdx = WORKSPACE_VIEW_ORDER.indexOf(lastWorkspaceView);
  const nextIdx = WORKSPACE_VIEW_ORDER.indexOf(view);
  const cls = nextIdx >= prevIdx ? 'sb-view-enter-next' : 'sb-view-enter-prev';
  const panelMap = {
   show: $('#showPanel'),
   reminder: $('#reminderPanel'),
   sing: $('#singingPanel'),
   'song-video': $('#songVideoPanel'),
   edit: lastWorkspaceView === 'rehearse' ? $('#stageWrap') : $('.centerpanel'),
   rehearse: lastWorkspaceView === 'edit' ? $('#stageWrap') : $('.centerpanel')
  };
  triggerElementAnimation(panelMap[view], cls, 260);
 }
 lastWorkspaceView = view;

 if (canAnimateUI()) {
  requestAnimationFrame(() => {
   positionTabPill('.workspacebar .mode-tabs');
   positionTabPill('.cast-subtabs');
  });
 }
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
 window.addEventListener('resize', () => {
  positionTabPill('.workspacebar .mode-tabs');
  positionTabPill('.cast-subtabs');
 });
}

// =========================================================================
// 3. Side-Docked Simultaneous-Playback Reference Video + Fixed Sync Calibration
// =========================================================================

let refPipOpen = false;
let refPipCalibrating = false;
let refPipCalSongKey = '';
let refPipMuted = true;
let refPipMuteManual = false;
let refPipUrl = null;
let refPipAssetKey = '';
let refPipLoadGen = 0;
let refPipDragging = null; // null | 'video' | 'stage'
let refPipAnchorVideoTime = 0;
let refPipMounted = false;
let refPipMountedLang = '';
let refPipWasVisible = false;
let refPipLastHardSeekAt = 0;
let refPipPlayPending = false;
let refPipPendingScrubTime = null;
let refPipLastScrubAt = 0;
let refPipScrubTimer = 0;
let refPipStageScrubRaf = 0;
let refPipPendingStageTime = null;

const refPipOffsets = new Map();
const refPipCalibrated = new Map();

function refPipOffsetKey(s = show(), q = song()) {
 return s && q ? `stagebook.refVideoOffset:${s.id}/${q.id}` : '';
}

function refPipCalKey(s = show(), q = song()) {
 return s && q ? `stagebook.refVideoCalibrated:${s.id}/${q.id}` : '';
}

function clampRefPipOffset(sec) {
 return Math.round(Math.max(-3600, Math.min(3600, Number(sec) || 0)) * 10) / 10;
}

function isRefPipCalibrated(s = show(), q = song()) {
 if (!s || !q || !q.rehearsalVideo) return false;
 if (Number.isFinite(q.rehearsalVideo.syncOffset)) return true;
 const k = refPipCalKey(s, q);
 if (k && refPipCalibrated.get(k)) return true;
 try {
  if (k && localStorage.getItem(k) === '1') {
   refPipCalibrated.set(k, true);
   return true;
  }
 } catch {}
 return false;
}

function getRefPipOffset(s = show(), q = song()) {
 const k = refPipOffsetKey(s, q);
 if (!k) return 0;
 if (refPipDragging !== null && refPipOffsets.has(k)) return refPipOffsets.get(k);
 const stored = q?.rehearsalVideo?.syncOffset;
 if (Number.isFinite(stored)) {
  const clamped = clampRefPipOffset(stored);
  refPipOffsets.set(k, clamped);
  return clamped;
 }
 if (refPipOffsets.has(k)) return refPipOffsets.get(k);
 try {
  const raw = localStorage.getItem(k);
  if (raw != null && raw !== '') {
   const v = Number(raw);
   if (Number.isFinite(v)) {
    const clamped = clampRefPipOffset(v);
    refPipOffsets.set(k, clamped);
    return clamped;
   }
  }
 } catch {}
 return 0;
}

function saveRefPipOffset(sec) {
 const k = refPipOffsetKey();
 const v = clampRefPipOffset(sec);
 if (k) refPipOffsets.set(k, v);
 try { if (k) localStorage.setItem(k, String(v)); } catch {}
 return v;
}

function commitRefPipCalibration({ value, close = false, notify = false } = {}) {
 const s = show(), q = song();
 const v = saveRefPipOffset(value !== undefined ? value : getRefPipOffset(s, q));
 const ck = refPipCalKey(s, q);
 if (ck) {
  refPipCalibrated.set(ck, true);
  try { localStorage.setItem(ck, '1'); } catch {}
 }
 if (q?.rehearsalVideo && typeof canEdit === 'function' && canEdit() && q.rehearsalVideo.syncOffset !== v) {
  mutate(() => { q.rehearsalVideo.syncOffset = v; }, false);
 }
 if (close) refPipCalibrating = false;
 updateRefPipReadouts();
 syncStageCompanionLayout();
 if (notify) {
  toast(tr('已保存视频卡点。'));
 }
 return v;
}

function resetRefPipCalibrationForSong(s = show(), q = song()) {
 const ok = refPipOffsetKey(s, q), ck = refPipCalKey(s, q);
 if (ok) {
  refPipOffsets.delete(ok);
  try { localStorage.removeItem(ok); } catch {}
 }
 if (ck) {
  refPipCalibrated.delete(ck);
  try { localStorage.removeItem(ck); } catch {}
 }
 refPipCalSongKey = '';
 refPipCalibrating = true;
}

function setRefPipOffset(sec) {
 const v = saveRefPipOffset(sec);
 commitRefPipCalibration({ value: v, close: false, notify: false });
 syncRefPipVideo(true);
}

function syncRefPipDefaultMute() {
 if (refPipMuteManual) return;
 const q = song();
 const hasSongAudio = Boolean(q?.audio) || (typeof StagebookMixer !== 'undefined' && StagebookMixer.attachedStemKinds(q).length > 0);
 refPipMuted = hasSongAudio;
}

function clearRefPipScrubTimers() {
 clearTimeout(refPipScrubTimer);
 refPipScrubTimer = 0;
 refPipPendingScrubTime = null;
 cancelAnimationFrame(refPipStageScrubRaf);
 refPipStageScrubRaf = 0;
 refPipPendingStageTime = null;
}

function releaseRefPipUrl() {
 refPipLoadGen++;
 refPipDragging = null;
 refPipPlayPending = false;
 refPipLastHardSeekAt = 0;
 clearRefPipScrubTimers();
 const player = $('#refPipPlayer');
 if (player?.getAttribute?.('src')) {
  player.pause();
  player.removeAttribute('src');
  player.load();
 }
 refPipMuteManual = false;
 if (refPipUrl && refPipUrl.startsWith('blob:')) {
  try { URL.revokeObjectURL(refPipUrl); } catch {}
 }
 refPipUrl = null;
 refPipAssetKey = '';
}

function applyRefPipRate(v, targetRate) {
 if (!v) return;
 const safe = Math.max(0.25, Math.min(2.5, Number(targetRate) || 1));
 if (Math.abs((v.playbackRate || 1) - safe) > 0.005) {
  try { v.playbackRate = safe; } catch {}
 }
}

function flushRefPipScrubSeek(force = false) {
 if (refPipPendingScrubTime === null) return;
 const vp = $('#refPipPlayer');
 if (!vp) { clearRefPipScrubTimers(); return; }
 if (!force && vp.seeking) return;
 const vt = refPipPendingScrubTime;
 refPipPendingScrubTime = null;
 clearTimeout(refPipScrubTimer);
 refPipScrubTimer = 0;
 refPipLastScrubAt = performance.now();
 try { vp.pause(); vp.currentTime = vt; } catch {}
}

function scheduleRefPipScrubSeek(vt) {
 const vp = $('#refPipPlayer');
 if (!vp) return;
 const now = performance.now();
 if (!vp.seeking && (!canAnimateUI() || now - refPipLastScrubAt >= 55)) {
  refPipPendingScrubTime = null;
  clearTimeout(refPipScrubTimer);
  refPipScrubTimer = 0;
  refPipLastScrubAt = now;
  try { vp.pause(); vp.currentTime = vt; } catch {}
 } else {
  refPipPendingScrubTime = vt;
  if (!refPipScrubTimer) {
   refPipScrubTimer = setTimeout(() => flushRefPipScrubSeek(false), 65);
  }
 }
}

async function ensureRefPipMedia() {
 const gen = ++refPipLoadGen;
 const q = song();
 const vid = q?.rehearsalVideo;
 if (!vid) { releaseRefPipUrl(); return null; }
 const key = keyPath() + vid.file;
 if (key === refPipAssetKey && refPipUrl) return refPipUrl;
 if (refPipUrl && refPipUrl.startsWith('blob:')) {
  try { URL.revokeObjectURL(refPipUrl); } catch {}
 }
 refPipUrl = null;
 refPipAssetKey = '';
 const remote = typeof StagebookTeam !== 'undefined' ? StagebookTeam.remoteAssetURL?.(key) : null;
 const desktop = !remote && typeof StagebookDesktopBridge !== 'undefined' ? StagebookDesktopBridge.directAssetURL?.(key) : null;
 if (remote || desktop) {
  refPipUrl = remote || desktop;
  refPipAssetKey = key;
  return refPipUrl;
 }
 const packaged = typeof packagedSongVideoURL === 'function' ? packagedSongVideoURL(key) : null;
 if (packaged) { refPipUrl = packaged; refPipAssetKey = key; return refPipUrl; }
 const file = await resourceFile(key);
 if (gen !== refPipLoadGen || q !== song()) return null;
 if (!file) return null;
 refPipUrl = URL.createObjectURL(file);
 refPipAssetKey = key;
 return refPipUrl;
}

function refPipVideoDuration() {
 const v = $('#refPipPlayer');
 const q = song();
 const actual = v?.duration;
 if (Number.isFinite(actual) && actual > 0) return actual;
 const recDur = q?.rehearsalVideo?.duration;
 return Number.isFinite(recDur) && recDur > 0 ? recDur : 60;
}

function refPipOriginHintText(off) {
 if (off > 0.05) return ui`走台 00:00 = 视频 ${fmt(off)}`;
 if (off < -0.05) return ui`走台 ${fmt(Math.abs(off))} = 视频 00:00`;
 return '';
}

function syncStageCompanionLayout() {
 const comp = $('#stageCompanion');
 if (!comp) return;
 const vidVisible = !$('#refVideoPip')?.classList?.contains('hidden');
 const lyrVisible = !$('#lyricsDock')?.classList?.contains('hidden');
 comp.classList.toggle('hidden', !vidVisible && !lyrVisible);
 comp.classList.toggle('has-video', vidVisible);
 comp.classList.toggle('video-only', vidVisible && !lyrVisible);
 comp.classList.toggle('has-both', vidVisible && lyrVisible);
 $('#stageAndLyrics')?.classList?.toggle('companion-video', vidVisible);
}

function updateRefPipWaitBadge(v, rawTarget) {
 const waitBadge = $('#refPipWaitBadge');
 if (!waitBadge) return;
 if (v?.error) { showRefPipError(); return; }
 if (refPipDragging === null && rawTarget < -0.05) {
  setText(waitBadge, ui`视频将在 ${Math.abs(rawTarget).toFixed(1)}s 后同步开始`);
  waitBadge.classList.remove('hidden');
 } else if (refPipDragging === null && Number.isFinite(v?.duration) && v.duration > 0 && rawTarget >= v.duration - 0.04) {
  setText(waitBadge, tr('视频已播完'));
  waitBadge.classList.remove('hidden');
 } else {
  waitBadge.classList.add('hidden');
 }
}

function updateRefPipReadouts() {
 if (!refPipMounted) return;
 const q = song();
 const off = getRefPipOffset();
 const offLabel = (off >= 0 ? '+' : '') + off.toFixed(1) + 's';
 const v = $('#refPipPlayer');
 const rawTarget = current + off;

 setText($('#refPipTitleText'), q?.rehearsalVideo?.name || tr('参考视频'));
 $('#refPipMuteBtn')?.setAttribute('aria-pressed', String(refPipMuted));

 const calBtn = $('#refPipCalBtn');
 if (calBtn) {
  const hasOff = Math.abs(off) >= 0.05;
  setText(calBtn, hasOff ? ui`卡点 ${offLabel}` : tr('校准'));
  calBtn.classList.toggle('selected', refPipCalibrating);
  calBtn.classList.toggle('has-offset', hasOff && !refPipCalibrating);
  calBtn.setAttribute('aria-expanded', String(refPipCalibrating));
 }

 const calDrawer = $('#refPipCalibration');
 if (calDrawer) calDrawer.classList.toggle('hidden', !refPipCalibrating);

 updateRefPipWaitBadge(v, rawTarget);

 // Skip all slider & time DOM mutations when calibration drawer is collapsed!
 if (!refPipCalibrating) return;

 const vDur = refPipVideoDuration();
 const sDur = Math.max(1, time());
 const vDisplay = refPipDragging === 'video'
  ? Math.max(0, Number($('#refPipVideoSlider')?.value) || 0)
  : refPipDragging === 'stage'
   ? refPipAnchorVideoTime
   : Math.max(0, Math.min(vDur, rawTarget));

 setText($('#refPipOffsetVal'), offLabel);
 const hintEl = $('#refPipOriginHint');
 const hintText = refPipOriginHintText(off);
 if (hintEl) {
  setText(hintEl, hintText);
  hintEl.classList.toggle('hidden', !hintText);
 }

 setText($('#refPipVideoTime'), fmt(vDisplay));
 setText($('#refPipStageTime'), fmt(current));

 const vSlider = $('#refPipVideoSlider');
 if (vSlider) {
  if (vSlider.max !== String(vDur)) vSlider.max = String(vDur);
  if (refPipDragging !== 'video') vSlider.value = String(Math.min(vDur, vDisplay));
 }
 const sSlider = $('#refPipStageSlider');
 if (sSlider) {
  if (sSlider.max !== String(sDur)) sSlider.max = String(sDur);
  if (refPipDragging !== 'stage') sSlider.value = String(Math.min(sDur, current));
 }
}

function updateRefPipTransport() {
 if (!refPipWasVisible || !refPipMounted || playing) return;
 updateRefPipReadouts();
}

function syncRefPipVideo(forceSeek = false) {
 const v = $('#refPipPlayer');
 if (!v || !refPipOpen || !song()?.rehearsalVideo || !refPipWasVisible) return;
 if (v.muted !== refPipMuted) v.muted = refPipMuted;

 if (refPipDragging === 'video' || refPipDragging === 'stage') {
  try { v.pause(); } catch {}
  updateRefPipReadouts();
  return;
 }

 const rawTarget = current + getRefPipOffset();
 const vDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;

 if (rawTarget < -0.05) {
  refPipPlayPending = false;
  applyRefPipRate(v, rate);
  try { v.pause(); } catch {}
  if (!v.seeking && (forceSeek || (v.currentTime || 0) > 0.08)) {
   try { v.currentTime = 0; } catch {}
  }
  if (refPipCalibrating) updateRefPipReadouts();
  else updateRefPipWaitBadge(v, rawTarget);
  return;
 }
 if (Number.isFinite(vDur) && rawTarget >= vDur - 0.04) {
  refPipPlayPending = false;
  applyRefPipRate(v, rate);
  try { v.pause(); } catch {}
  if (forceSeek && !v.seeking) {
   try { v.currentTime = vDur; } catch {}
  }
  if (refPipCalibrating) updateRefPipReadouts();
  else updateRefPipWaitBadge(v, rawTarget);
  return;
 }

 const target = Math.max(0, Math.min(vDur, rawTarget));
 const now = performance.now();

 if (playing) {
  if (forceSeek) {
   applyRefPipRate(v, rate);
   try { v.currentTime = target; } catch {}
   refPipLastHardSeekAt = now;
  } else if (!v.seeking && (v.readyState === undefined || v.readyState >= 1)) {
   const drift = (v.currentTime || 0) - target;
   const absDrift = Math.abs(drift);
   if (absDrift > 0.75 && now - refPipLastHardSeekAt >= 1200) {
    applyRefPipRate(v, rate);
    try { v.currentTime = target; } catch {}
    refPipLastHardSeekAt = now;
   } else if (absDrift > 0.14) {
    // Smooth playbackRate micro-glide avoids keyframe seek stutters
    applyRefPipRate(v, drift > 0 ? rate * 0.94 : rate * 1.06);
   } else if (absDrift <= 0.06) {
    applyRefPipRate(v, rate);
   }
  }
  if (v.paused && !refPipPlayPending) {
   refPipPlayPending = true;
   Promise.resolve(v.play?.()).catch(() => {}).finally(() => { refPipPlayPending = false; });
  }
 } else {
  refPipPlayPending = false;
  applyRefPipRate(v, rate);
  if (forceSeek || (!v.seeking && Math.abs((v.currentTime || 0) - target) > 0.12)) {
   try { v.currentTime = target; } catch {}
  }
  // Always pause unconditionally to cancel any pending play() promise
  try { v.pause(); } catch {}
 }

 if (refPipCalibrating) updateRefPipReadouts();
 else updateRefPipWaitBadge(v, rawTarget);
}

function showRefPipError() {
 const badge = $('#refPipWaitBadge');
 if (!badge) return;
 setText(badge, tr('请重新连接排练视频'));
 badge.classList.remove('hidden');
}

function mountRefPipDOM(host) {
 const q = song();
 const off = getRefPipOffset();
 const offLabel = (off >= 0 ? '+' : '') + off.toFixed(1) + 's';
 const hasOff = Math.abs(off) >= 0.05;
 const vDur = refPipVideoDuration();
 const sDur = Math.max(1, time());
 const hintText = refPipOriginHintText(off);
 host.innerHTML = `<div class="ref-dock-head">
  <span class="ref-pip-title" id="refPipTitleText">${esc(q?.rehearsalVideo?.name || tr('参考视频'))}</span>
  <div class="ref-pip-btns">
   <button type="button" class="tiny ref-cal-btn ${refPipCalibrating ? 'selected' : hasOff ? 'has-offset' : ''}" id="refPipCalBtn" data-action="pip-calibrate" aria-expanded="${refPipCalibrating}" title="${esc(tr('校准视频与走台本的对齐卡点'))}">${esc(hasOff ? ui`卡点 ${offLabel}` : tr('校准'))}</button>
   <button type="button" class="tiny" data-action="pip-replace" title="${esc(tr('更换视频'))}">${esc(tr('更换'))}</button>
   <button type="button" class="tiny" data-action="pip-mute" id="refPipMuteBtn" aria-label="${esc(tr('切换静音'))}"><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M2 8H5L10 4V16L5 12H2Z"/><path class="sound-on" d="M13 7Q16 10 13 13M16 4Q21 10 16 16"/><path class="sound-off" d="M13 8L18 13M13 13L18 8"/></svg></button>
   <button type="button" class="tiny" data-action="pip-close" aria-label="${esc(tr('关闭'))}">×</button>
  </div>
 </div>
 <div class="ref-pip-stage-box">
  <video id="refPipPlayer" playsinline ${refPipMuted ? 'muted' : ''} preload="auto"></video>
  <div id="refPipWaitBadge" class="ref-pip-wait hidden" role="status"></div>
 </div>
 <div id="refPipCalibration" class="ref-pip-origins ${refPipCalibrating ? '' : 'hidden'}">
  <div class="ref-origin-top">
   <span class="ref-origin-title">${esc(tr('校准卡点'))}</span>
   <strong id="refPipOffsetVal" class="ref-offset-pill">${offLabel}</strong>
   <div class="ref-offset-nudge">
    <button type="button" class="tiny" data-action="pip-off:-0.1">−0.1</button>
    <button type="button" class="tiny" data-action="pip-off:0.1">+0.1</button>
    <button type="button" class="tiny" data-action="pip-off:0">${esc(tr('归零'))}</button>
    <button type="button" class="tiny gold ref-cal-done" data-action="pip-calibrate-done">${esc(tr('完成'))}</button>
   </div>
  </div>
  <label class="ref-pip-origin-row" title="${esc(tr('自由拖动视频时间，走台本画面保持不动'))}">
   <span class="ref-pip-origin-lbl">${esc(tr('视频'))}</span>
   <input type="range" id="refPipVideoSlider" min="0" max="${vDur}" step="0.1" value="${Math.max(0, Math.min(vDur, current + off))}" aria-label="${esc(tr('视频原点'))}">
   <output id="refPipVideoTime">${fmt(Math.max(0, current + off))}</output>
  </label>
  <label class="ref-pip-origin-row" title="${esc(tr('自由拖动走台本时间，视频画面保持不动'))}">
   <span class="ref-pip-origin-lbl">${esc(tr('走台'))}</span>
   <input type="range" id="refPipStageSlider" min="0" max="${sDur}" step="0.1" value="${Math.min(sDur, current)}" aria-label="${esc(tr('走台原点'))}">
   <output id="refPipStageTime">${fmt(current)}</output>
  </label>
  <div id="refPipOriginHint" class="ref-pip-origin-hint ${hintText ? '' : 'hidden'}">${esc(hintText)}</div>
 </div>`;

 refPipMounted = true;
 refPipMountedLang = StageI18n.language;

 const player = $('#refPipPlayer');
 if (player) {
  player.onclick = () => { void play(); };
  player.addEventListener('error', showRefPipError);
  player.addEventListener('seeked', () => flushRefPipScrubSeek(false));
  player.addEventListener('loadedmetadata', () => {
   updateRefPipReadouts();
   syncRefPipVideo(true);
  });
 }

 const vSlider = $('#refPipVideoSlider');
 if (vSlider) {
  vSlider.onpointerdown = () => {
   if (playing || playStarting || countdownTimer) pause();
   refPipDragging = 'video';
  };
  vSlider.oninput = () => {
   if (playing || playStarting || countdownTimer) pause();
   refPipDragging = 'video';
   const vt = Math.max(0, Number(vSlider.value) || 0);
   saveRefPipOffset(vt - current);
   scheduleRefPipScrubSeek(vt);
   updateRefPipReadouts();
  };
  const endV = () => {
   if (refPipDragging !== 'video') return;
   flushRefPipScrubSeek(true);
   commitRefPipCalibration({ close: false, notify: false });
   refPipDragging = null;
   updateRefPipReadouts();
  };
  vSlider.onpointercancel = vSlider.onlostpointercapture = vSlider.onblur = endV;
  vSlider.onpointerup = endV;
  vSlider.onchange = endV;
 }

 const sSlider = $('#refPipStageSlider');
 if (sSlider) {
  const beginS = () => {
   if (playing || playStarting || countdownTimer) pause();
   if (refPipDragging !== 'stage') {
    const vp = $('#refPipPlayer');
    refPipAnchorVideoTime = Math.max(0, Number.isFinite(vp?.currentTime) ? vp.currentTime : Math.max(0, current + getRefPipOffset()));
    refPipDragging = 'stage';
   }
  };
  sSlider.onpointerdown = beginS;
  sSlider.oninput = () => {
   beginS();
   const st = Math.max(0, Number(sSlider.value) || 0);
   saveRefPipOffset(refPipAnchorVideoTime - st);
   if (canAnimateUI()) {
    refPipPendingStageTime = st;
    setText($('#refPipStageTime'), fmt(st));
    const off = getRefPipOffset();
    setText($('#refPipOffsetVal'), (off >= 0 ? '+' : '') + off.toFixed(1) + 's');
    if (!refPipStageScrubRaf) {
     refPipStageScrubRaf = requestAnimationFrame(() => {
      refPipStageScrubRaf = 0;
      if (refPipPendingStageTime === null) return;
      const t = refPipPendingStageTime;
      refPipPendingStageTime = null;
      seek(t, { preview: true });
      updateRefPipReadouts();
     });
    }
   } else {
    seek(st, { preview: true });
    updateRefPipReadouts();
   }
  };
  const endS = () => {
   if (refPipDragging !== 'stage') return;
   if (refPipStageScrubRaf) {
    cancelAnimationFrame(refPipStageScrubRaf);
    refPipStageScrubRaf = 0;
   }
   const finalT = refPipPendingStageTime !== null ? refPipPendingStageTime : current;
   refPipPendingStageTime = null;
   saveRefPipOffset(refPipAnchorVideoTime - finalT);
   commitRefPipCalibration({ close: false, notify: false });
   refPipDragging = null;
   seek(finalT);
   syncRefPipVideo(true);
  };
  sSlider.onpointercancel = sSlider.onlostpointercapture = sSlider.onblur = endS;
  sSlider.onpointerup = endS;
  sSlider.onchange = endS;
 }
}

function renderRefPip() {
 const host = $('#refVideoPip');
 const toggleBtn = $('#refPipToggle');
 const q = song();
 const hasVid = Boolean(q?.rehearsalVideo);
 if (toggleBtn) {
  toggleBtn.classList.remove('hidden');
  toggleBtn.classList.toggle('selected', refPipOpen && hasVid);
  toggleBtn.setAttribute('aria-pressed', String(refPipOpen && hasVid));
  setText(toggleBtn, tr('视频'));
  toggleBtn.title = hasVid
   ? tr('在舞台旁同步显示排练视频，可自由对齐双原点')
   : tr('导入排练视频并在舞台旁同步播放');
 }
 if (!host) { syncStageCompanionLayout(); return; }
 const showNow = Boolean(refPipOpen && hasVid && !singing && !songVideoOpen && !reminderOpen && !(typeof showModeOpen !== 'undefined' && showModeOpen));
 if (!showNow) {
  refPipDragging = null;
  refPipPlayPending = false;
  refPipWasVisible = false;
  clearRefPipScrubTimers();
  host.classList.add('hidden');
  const existing = $('#refPipPlayer');
  if (existing) try { existing.pause(); } catch {}
  syncStageCompanionLayout();
  return;
 }
 const expectedKey = keyPath() + q.rehearsalVideo.file;
 if (expectedKey !== refPipCalSongKey) {
  refPipCalSongKey = expectedKey;
  refPipCalibrating = !isRefPipCalibrated(show(), q);
 }
 syncRefPipDefaultMute();
 host.classList.remove('hidden');
 syncStageCompanionLayout();

 if (!refPipMounted || refPipMountedLang !== StageI18n.language) {
  mountRefPipDOM(host);
 }
 if (!refPipWasVisible) {
  refPipWasVisible = true;
  triggerElementAnimation(host, 'sb-pip-enter', 220);
 }
 updateRefPipReadouts();

 const request = ensureRefPipMedia();
 const generation = refPipLoadGen;
 void request.then(url => {
  if (generation !== refPipLoadGen) return;
  const player = $('#refPipPlayer');
  if (!player || !refPipWasVisible || !song()?.rehearsalVideo) return;
  if (keyPath() + song().rehearsalVideo.file !== expectedKey) return;
  if (!url) {
   if (refPipAssetKey !== expectedKey) showRefPipError();
   return;
  }
  if (player.getAttribute('src') !== url) {
   player.src = url;
   syncRefPipVideo(true);
  } else if (!playing) {
   syncRefPipVideo();
  }
 }).catch(() => {
  if (generation === refPipLoadGen && refPipWasVisible) showRefPipError();
 });
}

// =========================================================================
// 4. Singing Practice Extras: Local Self-Recorder & "My Lines Only" Script
// =========================================================================

let singingMyOnly = false;
let singRecorder = null;
let singRecordChunks = [];
let singRecordStream = null;
let singRecordBlobUrl = null;
let singRecordingActive = false;
let singRecordGeneration = 0;
let singTakeSong = null;

function stopSingRecordingTracks() {
 if (singRecordStream) {
  for (const t of singRecordStream.getTracks?.() || []) try { t.stop(); } catch {}
  singRecordStream = null;
 }
}

function stopSingRecordingIfActive() {
 singRecordGeneration++;
 if (singRecorder) {
  try { singRecorder.onstop = null; singRecorder.stop(); } catch {}
 }
 stopSingRecordingTracks();
 singRecordingActive = false;
 singRecorder = null;
}

function clearSingRecording() {
 stopSingRecordingIfActive();
 if (singRecordBlobUrl) {
  try { URL.revokeObjectURL(singRecordBlobUrl); } catch {}
  singRecordBlobUrl = null;
  singTakeSong = null;
 }
 renderSinging();
}

async function toggleSingRecorder() {
 if (singRecorder) {
  if (singRecordingActive) {
   singRecordingActive = false;
   try { singRecorder.stop(); } catch { stopSingRecordingIfActive(); renderSinging(); }
  }
  return;
 }
 if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
  toast(tr('当前环境不支持本机麦克风录音。'));
  return;
 }
 const generation = ++singRecordGeneration;
 try {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  if (!singing || generation !== singRecordGeneration) {
   for (const track of stream.getTracks()) track.stop();
   return;
  }
  singRecordStream = stream;
  singRecordChunks = [];
  const mime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(m => MediaRecorder.isTypeSupported?.(m)) || '';
  const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
  rec.ondataavailable = ev => { if (generation === singRecordGeneration && ev.data?.size) singRecordChunks.push(ev.data); };
  rec.onstop = () => {
   if (generation !== singRecordGeneration) return;
   stopSingRecordingTracks();
   if (singRecordChunks.length) {
    if (singRecordBlobUrl) try { URL.revokeObjectURL(singRecordBlobUrl); } catch {}
    const blob = new Blob(singRecordChunks, { type: rec.mimeType || 'audio/webm' });
    singRecordBlobUrl = URL.createObjectURL(blob);
    singTakeSong = song();
   }
   singRecordingActive = false;
   singRecorder = null;
   if ($('#toast')?.textContent === tr('正在本机录音（仅留在本地内存，不上传）。')) $('#toast').classList.add('hidden');
   renderSinging();
  };
  singRecorder = rec;
  singRecordingActive = true;
  rec.start();
  toast(tr('正在本机录音（仅留在本地内存，不上传）。'));
  renderSinging();
 } catch {
  if (generation !== singRecordGeneration) return;
  stopSingRecordingIfActive();
  toast(tr('未能打开麦克风权限，请检查系统设置。'));
 }
}

function singRecorderHTML() {
 const recBtn = singRecordingActive
  ? `<button type="button" class="danger" data-action="sing-record" aria-pressed="true">${esc(tr('■ 停止录音'))}</button>`
  : `<button type="button" data-action="sing-record" aria-pressed="false">${esc(tr('● 自录回听'))}</button>`;
 const playback = singRecordBlobUrl && singTakeSong === song()
  ? `<span class="sing-rec-player"><audio controls src="${singRecordBlobUrl}"></audio><button type="button" class="tiny" data-action="sing-record-clear" title="${esc(tr('删除录音'))}">×</button></span>`
  : '';
 return `<div class="sing-take">${recBtn}${playback}</div>`;
}

function singExtrasToolbarHTML(hasMyLines) {
 const filter = hasMyLines ? `<button type="button" class="${singingMyOnly ? 'selected' : ''}" data-action="sing-my-only" aria-pressed="${singingMyOnly}">${esc(tr('仅看我的唱段'))}</button>` : '';
 return `${filter}<button type="button" data-action="sing-print-script">${esc(tr('打印个人台本'))}</button>`;
}

function singingRoleDisplayName(s, roleId) {
 if (!roleId) return '';
 if (String(roleId).startsWith('tag:')) return String(roleId).slice(4);
 return displayName(entity(roleId));
}

function printPersonalSingingScript() {
 const s = show(), q = song();
 if (!s || !q) return;
 const roles = singingRoles.length ? singingRoles : [];
 const roleNames = roles.length ? roles.map(id => singingRoleDisplayName(s, id)).join(' · ') : tr('全部角色');
 const allLines = sortedSingingLyrics();
 const mineOnly = singingMyOnly && allLines.some(singingLineIsMine);
 const lines = mineOnly ? allLines.filter(singingLineIsMine) : allLines;
 const rows = lines.map(l => {
  const mine = singingLineIsMine(l);
  const note = singingNotes.get(l.id)?.text;
  const who = (l.speakerIds || []).map(id => singingRoleDisplayName(s, id)).join(' / ');
  return `<div class="script-row ${mine ? 'is-mine' : ''}">
   <time>${fmt(l.start)}</time>
   <div class="script-body">
    ${mine ? `<span class="mine-tag">${esc(tr('我的词'))}</span>` : ''}
    ${who ? `<span class="script-who">[${esc(who)}]</span>` : ''}
    <div class="script-text">${esc(l.text || '')}</div>
    ${note ? `<div class="script-note">${esc(tr('我的备注'))}：${esc(note)}</div>` : ''}
   </div>
  </div>`;
 }).join('');

 modal(tr('个人唱词台本'), `<div class="personal-script-sheet">
  <p class="muted">${esc(s.title)} · ${esc(q.title)} · <strong>${esc(roleNames)}</strong></p>
  <div class="script-lines">${rows || `<p class="empty">${esc(tr('本曲还没有歌词可打印。'))}</p>`}</div>
  <div class="dialogactions">
   <button type="button" class="gold" id="printPersonalScriptBtn">${esc(tr('打印 / 存为 PDF'))}</button>
  </div>
 </div>`);

 const printBtn = $('#printPersonalScriptBtn');
 if (printBtn) {
  printBtn.onclick = async () => {
   const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(q.title)} — ${esc(roleNames)}</title>
   <style>body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;max-width:740px;margin:28px auto;color:#1a1815;padding:0 18px}
   h1{font-size:20px;margin:0 0 4px}p.meta{color:#666;margin:0 0 18px;font-size:13px}
   .script-row{display:flex;gap:12px;padding:8px 10px;border-bottom:1px solid #e6e0d5}
   .script-row.is-mine{background:#fef7e0;border-left:4px solid #c99a3a;font-weight:600}
   time{color:#7a6f5d;font:12px/1.6 monospace;min-width:52px}
   .mine-tag{display:inline-block;font-size:11px;padding:1px 5px;border-radius:4px;background:#c99a3a;color:#fff;margin-right:6px}
   .script-who{color:#7a6f5d;font-size:12px;margin-right:4px}
   .script-note{color:#9a6b18;font-size:12px;margin-top:3px;font-weight:400}
   @media print{body{margin:12mm auto}}</style></head><body>
   <h1>${esc(q.title)}</h1><p class="meta">${esc(s.title)} · ${esc(roleNames)}</p>${rows}</body></html>`;
   const w = typeof window !== 'undefined' ? window.open?.('', '_blank', 'width=820,height=920') : null;
   if (w) {
    w.document.open(); w.document.write(html); w.document.close();
    setTimeout(() => { try { w.print(); } catch {} }, 150);
   } else {
    const name = `${q.title}-${roleNames}`.replace(/[\\/:*?"<>|]/g, '-').slice(0, 76);
    try {
     await download(new Blob([html], { type: 'text/html;charset=utf-8' }), name + '.html');
     toast(tr('已导出可打印 HTML 台本，浏览器打开即可打印 PDF。'));
    } catch (error) { toast(error.message); }
   }
  };
 }
}

function stageExtrasAction(a) {
 if (a === 'stage-25d') {
  setStageView25D(!stageView25D);
  return true;
 }
 if (a === 'pip-toggle') {
  if (!song()?.rehearsalVideo) {
   if (typeof songVideoPick !== 'undefined') songVideoPick = { s: show(), q: song(), openPip: true };
   $('#songVideoInput')?.click?.();
   return true;
  }
  if (songVideoOpen) {
   leaveSongVideo();
   refPipOpen = true;
  } else {
   refPipOpen = !refPipOpen;
  }
  renderAll();
  return true;
 }
 if (a === 'pip-calibrate') {
  refPipCalibrating = !refPipCalibrating;
  if (!refPipCalibrating) commitRefPipCalibration({ close: true, notify: false });
  else {
   updateRefPipReadouts();
   syncStageCompanionLayout();
  }
  return true;
 }
 if (a === 'pip-calibrate-done') {
  commitRefPipCalibration({ close: true, notify: true });
  return true;
 }
 if (a === 'pip-replace') {
  if (typeof songVideoPick !== 'undefined') songVideoPick = { s: show(), q: song(), openPip: true };
  $('#songVideoInput')?.click?.();
  return true;
 }
 if (a === 'pip-close') {
  refPipOpen = false;
  renderRefPip();
  return true;
 }
 if (a === 'pip-mute') {
  refPipMuteManual = true;
  refPipMuted = !refPipMuted;
  updateRefPipReadouts();
  syncRefPipVideo();
  return true;
 }
 if (a.startsWith('pip-off:')) {
  const delta = Number(a.slice(8));
  setRefPipOffset(delta === 0 ? 0 : getRefPipOffset() + delta);
  return true;
 }
 if (a === 'sing-my-only') {
  singingMyOnly = !singingMyOnly;
  singingSignature = '';
  renderSinging();
  $('#singingTools [data-action="sing-my-only"]')?.focus({preventScroll:true});
  return true;
 }
 if (a === 'sing-record') {
  void toggleSingRecorder();
  return true;
 }
 if (a === 'sing-record-clear') {
  clearSingRecording();
  return true;
 }
 if (a === 'sing-print-script') {
  printPersonalSingingScript();
  return true;
 }
 return false;
}
