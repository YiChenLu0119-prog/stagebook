/* Stagebook Extras:
   1. Universal 2.5D Perspective Stage Renderer (adapts to ANY custom stage boundary, walls, props, poses, lighting)
   2. Floating Picture-in-Picture (PiP) Reference Video with ±0.1s sync offset
   3. Singing Practice Local Self-Recorder (offline MediaRecorder) & "My Lines Only" Printable Script */

let stageView25D = false;

// =========================================================================
// 1. Universal 2.5D Pinhole Projection & SVG Renderer
// =========================================================================

function stage25DParams(stage) {
 const b = C.stageBounds(stage);
 const span = Math.max(b.width, b.height, 80);
 const tilt = 37 * Math.PI / 180;
 const cosT = Math.cos(tilt), sinT = Math.sin(tilt);
 const camDist = span * 2.15;
 const aud = stage?.audience || 'south';
 // Rotate into viewer-space where +Y is toward audience (downstage), -Y is upstage
 const baseRot = aud === 'north' ? Math.PI : aud === 'east' ? -Math.PI / 2 : aud === 'west' ? Math.PI / 2 : 0;
 const totalRot = baseRot + (rotation * Math.PI / 180);
 const cosR = Math.cos(totalRot), sinR = Math.sin(totalRot);
 return { b, span, cosT, sinT, camDist, cosR, sinR };
}

function project25D(x, y, z, stage) {
 const { b, cosT, sinT, camDist, cosR, sinR } = stage25DParams(stage);
 const dx = x - b.cx, dy = y - b.cy;
 const lx = dx * cosR - dy * sinR;
 const ly = dx * sinR + dy * cosR;
 const yView = ly * cosT - z * sinT;
 const zCam = Math.max(20, camDist - ly * sinT - z * cosT);
 const persp = camDist / zCam;
 return { x: lx * persp, y: yView * persp + 4, s: persp, depth: ly };
}

function unproject25D(sx, sy, stage) {
 const { b, cosT, sinT, camDist, cosR, sinR } = stage25DParams(stage);
 const py = sy - 4;
 const denom = camDist * cosT + py * sinT;
 if (Math.abs(denom) < 1e-4) return { x: b.cx, y: b.cy };
 const ly = (py * camDist) / denom;
 const zCam = Math.max(20, camDist - ly * sinT);
 const lx = (sx * zCam) / camDist;
 // Inverse rotation back to stage coordinates
 const dx = lx * cosR + ly * sinR;
 const dy = -lx * sinR + ly * cosR;
 return { x: Math.round((b.cx + dx) * 10) / 10, y: Math.round((b.cy + dy) * 10) / 10 };
}

function poly25D(pts3, stage) {
 return pts3.map(([x, y, z = 0], i) => {
  const p = project25D(x, y, z, stage);
  return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
 }).join(' ') + ' Z';
}

function path25D(pts, stage, z = 0) {
 const flat = C.flatten(pts);
 if (!flat.length) return '';
 return flat.map((pt, i) => {
  const p = project25D(pt.x, pt.y, z, stage);
  return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
 }).join(' ');
}

function renderStage25DHTML(s, q, visualScale, vw, vh) {
 const stage = s.stage;
 const b = C.stageBounds(stage);
 const flatBound = C.flatten(stage.boundary, true);
 const viewTime = typeof choreoViewTime === 'function' ? choreoViewTime() : current;
 const lx = stageLightingPreview ? C.lightingStateAt(s, q, viewTime, null) : null;
 const hasLx = Boolean(lx && (lx.isPreview || lx.activeItem));
 const lipH = 6.5;
 const wallH = 22;

 let defs = `<filter id="shadow"><feDropShadow dx="0" dy=".8" stdDeviation=".6" flood-opacity=".28"/></filter>`;
 const floorPath = poly25D(flatBound.map(p => [p.x, p.y, 0]), stage);
 defs += `<clipPath id="stage25DFloorClip"><path d="${floorPath}"/></clipPath>`;

 // 1. Subtle theatrical dark backdrop
 let html = `<defs>${defs}</defs><g id="scene25d">`;
 html += `<rect x="${-vw}" y="${-vh}" width="${vw * 2}" height="${vh * 2}" fill="#141110" pointer-events="none"/>`;

 // 2. Backstage wings on floor plane
 for (const z of stage.backstage || []) {
  const pts = C.flatten(z.points, true);
  if (pts.length < 3) continue;
  html += `<path d="${poly25D(pts.map(p => [p.x, p.y, 0]), stage)}" fill="#26201b" stroke="#665848" stroke-width=".45" stroke-dasharray="1.4 1.2" opacity=".75"/>`;
 }

 // 3. Extruded Stage Apron Lip (front thickness along downstage boundary segments)
 for (let i = 1; i < flatBound.length; i++) {
  const a = flatBound[i - 1], c = flatBound[i];
  const pa = project25D(a.x, a.y, 0, stage), pc = project25D(c.x, c.y, 0, stage);
  if (pa.depth > 0 || pc.depth > 0) {
   html += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, -lipH], [a.x, a.y, -lipH]], stage)}" fill="#1c1512" stroke="#5b4938" stroke-width=".35"/>`;
  }
 }

 // 4. Stage Floor + Subtle Planks + Grid + Center Axis
 html += `<path d="${floorPath}" fill="${hasLx ? '#241b17' : '#e6ddc9'}" stroke="#9b8359" stroke-width=".75" data-obj="stage"/>`;
 html += `<g clip-path="url(#stage25DFloorClip)" pointer-events="none">`;
 // Perspective floor planks / grid lines
 const stepX = Math.max(8, Math.round(b.width / 10));
 const stepY = Math.max(8, Math.round(b.height / 7));
 const lineCol = hasLx ? '#ffffff14' : '#8c7a5526';
 for (let x = Math.ceil(b.minX / stepX) * stepX; x < b.maxX; x += stepX) {
  const p0 = project25D(x, b.minY, 0, stage), p1 = project25D(x, b.maxY, 0, stage);
  html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".3"/>`;
 }
 for (let y = Math.ceil(b.minY / stepY) * stepY; y < b.maxY; y += stepY) {
  const p0 = project25D(b.minX, y, 0, stage), p1 = project25D(b.maxX, y, 0, stage);
  html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".3"/>`;
 }
 // Center line
 const cl0 = project25D(b.cx, b.minY, 0, stage), cl1 = project25D(b.cx, b.maxY, 0, stage);
 html += `<line x1="${cl0.x.toFixed(1)}" y1="${cl0.y.toFixed(1)}" x2="${cl1.x.toFixed(1)}" y2="${cl1.y.toFixed(1)}" stroke="${hasLx ? '#f0d8a835' : '#9a825455'}" stroke-width=".45" stroke-dasharray="1.8 1.6"/>`;

 // 4b. Universal 2.5D Floor Lighting Pools
 if (hasLx) {
  const bright = Math.max(lx.foh, lx.wash * 0.72, lx.spot * 0.8);
  const veil = lx.isBlackout ? 0.86 : Math.max(0.05, 0.72 - bright * 0.65);
  html += `<path d="${floorPath}" fill="#0a080d" opacity="${veil.toFixed(3)}"/>`;
  if (!lx.isBlackout) {
   if (lx.foh > 0.01) {
    html += `<path d="${floorPath}" fill="#fff3d6" opacity="${(lx.foh * 0.24).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
   for (const zId of C.LIGHTING_ZONES) {
    const w = lx.zoneWeights[zId] || 0;
    if (w <= 0.01) continue;
    const ctr = C.stageZoneCenter(stage, zId);
    const pr = project25D(ctr.x, ctr.y, 0, stage);
    html += `<ellipse cx="${pr.x.toFixed(1)}" cy="${pr.y.toFixed(1)}" rx="${(b.width * 0.22 * pr.s).toFixed(1)}" ry="${(b.height * 0.22 * pr.s).toFixed(1)}" fill="${lx.color}" opacity="${(w * 0.42).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
   if (lx.spot > 0.01 && lx.spotPos) {
    const sp = project25D(lx.spotPos.x, lx.spotPos.y, 0, stage);
    const sr = Math.max(8, Math.min(b.width, b.height) * 0.16) * sp.s;
    html += `<ellipse cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" rx="${sr.toFixed(1)}" ry="${(sr * 0.68).toFixed(1)}" fill="#fffaf0" opacity="${(lx.spot * 0.52).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
  }
 }
 html += `</g>`;

 // 5. Stage Walls (extruded upward in 2.5D)
 for (const w of stage.walls || []) {
  const pts = C.flatten(w.points);
  for (let i = 1; i < pts.length; i++) {
   const a = pts[i - 1], c = pts[i];
   html += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, wallH], [a.x, a.y, wallH]], stage)}" fill="#3d3128cc" stroke="#9e825a88" stroke-width=".4"/>`;
  }
 }

 // 6. Projected Blocking Routes on Floor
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
    html += `<path d="${path25D(m.points, stage, 0.3)}" fill="none" stroke="${safeColor(ent.color)}" stroke-width="${dim ? .45 : .85}" stroke-dasharray="1.8 1.2" opacity="${dim ? .22 : .85}" pointer-events="none"/>`;
   }
  }
 }

 // 7. Depth-Sorted 3D Set Props & Actors
 const drawQueue = [];
 const propIdSet = new Set((s.props || []).map(p => p.id));

 // 7a. Large Set Props (extruded prisms)
 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'set') continue;
  const pos = viewPosition(pid);
  if (!pos) continue;
  const dims = typeof setPropDimensions === 'function' ? setPropDimensions(en, visualScale) : { w: 10, h: 8 };
  const ang = C.propAngle(q, en, viewTime) * Math.PI / 180;
  const cosA = Math.cos(ang), sinA = Math.sin(ang);
  const hw = dims.w / 2, hh = dims.h / 2;
  const zH = en.shape === 'platform' ? 4.5 : en.shape === 'chair' ? 5.5 : 7.5;
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx, ly]) => ({
   x: pos.x + lx * cosA - ly * sinA,
   y: pos.y + lx * sinA + ly * cosA
  }));
  const centerProj = project25D(pos.x, pos.y, 0, stage);
  drawQueue.push({
   depth: centerProj.depth,
   render: () => {
    const col = safeColor(en.color);
    const sel = selected.includes(en.id);
    let out = `<g data-entity="${esc(en.id)}" class="object-control">`;
    // Side walls
    for (let i = 0; i < 4; i++) {
     const a = corners[i], c = corners[(i + 1) % 4];
     out += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, zH], [a.x, a.y, zH]], stage)}" fill="${col}" fill-opacity=".68" stroke="#1b1512aa" stroke-width=".35"/>`;
    }
    // Top face
    out += `<path d="${poly25D(corners.map(c => [c.x, c.y, zH]), stage)}" fill="${col}" stroke="${sel ? '#f0c96e' : '#fff5e0aa'}" stroke-width="${sel ? .85 : .45}"/>`;
    const topC = project25D(pos.x, pos.y, zH, stage);
    out += `<text x="${topC.x.toFixed(1)}" y="${topC.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-size="${(2.6 * topC.s).toFixed(2)}" font-weight="600" pointer-events="none">${esc(en.label || en.name)}</text>`;
    out += `</g>`;
    return out;
   }
  });
 }

 // 7b. Actors (pose-accurate 2.5D standing cylinders + head token + pose badge + name pill)
 const rawActorItems = activeEntities().filter(en => !propIdSet.has(en.id)).map(ent => ({ ent, pos: viewPosition(ent.id) })).filter(it => it.pos);
 const actorLayouts = typeof computeActorDisplayLayout === 'function'
  ? computeActorDisplayLayout(stage, rawActorItems, { selectedIds: selected, focusId: rehearsal ? focusActor : '', draggingIds: drag?.kind === 'entities' ? drag.ids : [], visualScale })
  : rawActorItems.map(it => ({ ...it, realPos: it.pos, isOffstage: false, queued: false, crowded: false, showNamePill: selected.includes(it.ent.id) }));

 const poseHeights = { standing: 16, kneeling: 10.8, seated: 9.8, lying: 4.2 };
 for (const item of actorLayouts) {
  const { ent, pos, showNamePill } = item;
  const foot = project25D(pos.x, pos.y, 0, stage);
  const pose = C.poseAt(q, ent.id, viewTime);
  const liftZ = poseHeights[pose] || 16;
  const head = project25D(pos.x, pos.y, liftZ, stage);
  const chosenEnt = selected.includes(ent.id), highlight = rehearsal && focusActor === ent.id, dim = rehearsal && !highlight;
  const col = safeColor(ent.color);
  const label = String(ent.label || ent.name || '?');
  drawQueue.push({
   depth: foot.depth + 0.05,
   render: () => {
    const rFoot = Math.max(2.6, 4.4 * foot.s);
    const rHead = Math.max(2.6, 3.7 * head.s);
    const bodyW = rHead * 1.38;
    const bodyTop = head.y + rHead * 0.45;
    const bodyH = Math.max(0.8, foot.y - bodyTop);
    const poseMeta = typeof stagePoseMeta === 'function' ? stagePoseMeta(pose) : { short: '' };
    const headGlyph = pose !== 'standing' && poseMeta.short ? tr(poseMeta.short) : label;
    let out = `<g data-entity="${esc(ent.id)}" role="button" aria-label="${esc(ent.name)}" tabindex="0" opacity="${dim ? .34 : 1}" class="object-control">`;
    // Floor shadow + focus ring
    out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.15).toFixed(1)}" ry="${(rFoot * 0.62).toFixed(1)}" fill="#00000058"/>`;
    if (highlight || chosenEnt) {
     out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.5).toFixed(1)}" ry="${(rFoot * 0.85).toFixed(1)}" fill="none" stroke="${highlight ? '#e8b959' : '#ffffff'}" stroke-width=".65"/>`;
    }
    // 2.5D body capsule
    out += `<rect x="${(head.x - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="${(bodyW / 2).toFixed(1)}" fill="${col}" stroke="#1a141280" stroke-width=".4"/>`;
    // Head sphere
    out += `<circle cx="${head.x.toFixed(1)}" cy="${head.y.toFixed(1)}" r="${rHead.toFixed(1)}" fill="${col}" stroke="#fffae8" stroke-width=".48" filter="url(#shadow)"/>`;
    out += `<text x="${head.x.toFixed(1)}" y="${(head.y + 0.1).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${Math.min(rHead * 0.95, rHead * 3.1 / (headGlyph.length || 1)).toFixed(2)}" font-weight="700" pointer-events="none">${esc(headGlyph)}</text>`;
    if (showNamePill || !item.crowded) {
     const fs = Math.max(1.9, Math.min(2.8, 2.5 * head.s));
     const ny = head.y - rHead - fs * 0.95;
     out += `<text x="${head.x.toFixed(1)}" y="${ny.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="${showNamePill ? '#ffefc4' : '#f2ece2cc'}" stroke="#120e0ecc" stroke-width="${(fs * 0.32).toFixed(2)}" paint-order="stroke" font-size="${fs.toFixed(2)}" font-weight="${showNamePill ? 700 : 500}" pointer-events="none">${esc(ent.name)}</text>`;
    }
    out += `</g>`;
    return out;
   }
  });
 }

 // 7c. Handheld props hovering in 2.5D
 for (const pid of q.propIds || []) {
  const en = entity(pid);
  if (!en || C.propKind(en) !== 'hand') continue;
  const st = C.propState(s, q, pid, viewTime);
  if (st.state === 'hidden' || !st.pos) continue;
  const zLift = st.state === 'carried' || st.state === 'passing' ? 11.5 : st.onPropId ? 8.2 : 1.5;
  const pr = project25D(st.pos.x, st.pos.y, zLift, stage);
  drawQueue.push({
   depth: pr.depth + 0.12,
   render: () => {
    const r = Math.max(2.0, 2.7 * pr.s);
    return `<g data-prop-badge="${esc(en.id)}" class="object-control"><circle cx="${(pr.x + (st.state === 'carried' ? r * 1.4 : 0)).toFixed(1)}" cy="${pr.y.toFixed(1)}" r="${r.toFixed(1)}" fill="${safeColor(en.color)}" stroke="#fff7df" stroke-width=".4"/><text x="${(pr.x + (st.state === 'carried' ? r * 1.4 : 0)).toFixed(1)}" y="${(pr.y + 0.08).toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${(r * 1.05).toFixed(2)}" pointer-events="none">${esc(en.icon || en.label || '✦')}</text></g>`;
   }
  });
 }

 drawQueue.sort((a, b) => a.depth - b.depth);
 for (const item of drawQueue) html += item.render();

 // 8. Volumetric 3D Spotlight Beam Cone (overhead rig at z = 44 dropping to spotPos)
 if (hasLx && !lx.isBlackout && lx.spot > 0.01 && lx.spotPos) {
  const topRig = project25D(lx.spotPos.x * 0.45, b.maxY + b.height * 0.2, 44, stage);
  const foot = project25D(lx.spotPos.x, lx.spotPos.y, 0, stage);
  const rSpread = Math.max(8, Math.min(b.width, b.height) * 0.14) * foot.s;
  html += `<polygon points="${(topRig.x - 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(topRig.x + 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(foot.x + rSpread).toFixed(1)},${foot.y.toFixed(1)} ${(foot.x - rSpread).toFixed(1)},${foot.y.toFixed(1)}" fill="${lx.color}" opacity="${(lx.spot * 0.22).toFixed(3)}" style="mix-blend-mode:screen" pointer-events="none"/>`;
 }

 // 9. Audience label at bottom edge
 const audPt = project25D(b.cx, b.maxY + 12, -lipH, stage);
 html += `<text x="${audPt.x.toFixed(1)}" y="${(audPt.y + 4).toFixed(1)}" text-anchor="middle" font-size="3.1" font-weight="600" fill="#a89a82" letter-spacing=".6" pointer-events="none">${esc(tr('— 观 众 侧 —'))}</text>`;
 html += `</g>`;
 return html;
}

// =========================================================================
// 2. Floating PiP Reference Video + ±0.1s Time Offset
// =========================================================================

let refPipOpen = false;
let refPipSize = 'md'; // sm | md | lg
let refPipMuted = true;
let refPipUrl = null;
let refPipAssetKey = '';
let refPipPos = { x: 14, y: 14 };

function refPipOffsetKey(s = show(), q = song()) {
 return s && q ? `stagebook.refVideoOffset:${s.id}/${q.id}` : '';
}

function getRefPipOffset() {
 const k = refPipOffsetKey();
 if (!k) return 0;
 try {
  const v = Number(localStorage.getItem(k));
  return Number.isFinite(v) ? Math.max(-30, Math.min(30, v)) : 0;
 } catch { return 0; }
}

function setRefPipOffset(sec) {
 const k = refPipOffsetKey();
 const v = Math.round(Math.max(-30, Math.min(30, Number(sec) || 0)) * 10) / 10;
 try { if (k) localStorage.setItem(k, String(v)); } catch {}
 renderRefPip();
 syncRefPipVideo(true);
}

function releaseRefPipUrl() {
 if (refPipUrl && refPipUrl.startsWith('blob:')) {
  try { URL.revokeObjectURL(refPipUrl); } catch {}
 }
 refPipUrl = null;
 refPipAssetKey = '';
}

async function ensureRefPipMedia() {
 const q = song();
 const vid = q?.rehearsalVideo;
 if (!vid) { releaseRefPipUrl(); return null; }
 const key = keyPath() + vid.file;
 if (key === refPipAssetKey && refPipUrl) return refPipUrl;
 releaseRefPipUrl();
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
 if (!file) return null;
 refPipUrl = URL.createObjectURL(file);
 refPipAssetKey = key;
 return refPipUrl;
}

function syncRefPipVideo(forceSeek = false) {
 const v = $('#refPipPlayer');
 if (!v || !refPipOpen || !song()?.rehearsalVideo) return;
 const target = Math.max(0, current + getRefPipOffset());
 v.muted = refPipMuted;
 v.playbackRate = rate;
 if (forceSeek || Math.abs((v.currentTime || 0) - target) > 0.32) {
  try { v.currentTime = Number.isFinite(v.duration) ? Math.min(v.duration, target) : target; } catch {}
 }
 if (playing && v.paused) {
  v.play().catch(() => {});
 } else if (!playing && !v.paused) {
  v.pause();
 }
}

function renderRefPip() {
 const host = $('#refVideoPip');
 const toggleBtn = $('#refPipToggle');
 const q = song();
 const hasVid = Boolean(q?.rehearsalVideo);
 if (toggleBtn) {
  toggleBtn.classList.toggle('hidden', !hasVid);
  toggleBtn.classList.toggle('selected', refPipOpen && hasVid);
  toggleBtn.setAttribute('aria-pressed', String(refPipOpen && hasVid));
 }
 if (!host) return;
 if (!refPipOpen || !hasVid || singing || songVideoOpen || reminderOpen || showModeOpen) {
  host.classList.add('hidden');
  const existing = $('#refPipPlayer');
  if (existing && !existing.paused) try { existing.pause(); } catch {}
  return;
 }
 host.classList.remove('hidden');
 host.dataset.size = refPipSize;
 host.style.right = refPipPos.x + 'px';
 host.style.bottom = refPipPos.y + 'px';
 const off = getRefPipOffset();
 const offLabel = (off >= 0 ? '+' : '') + off.toFixed(1) + 's';
 const sizeLabel = refPipSize === 'sm' ? tr('中') : refPipSize === 'md' ? tr('大') : tr('小');
 if (!$('#refPipPlayer')) {
  host.innerHTML = `<div class="ref-pip-head" id="refPipDrag">
   <span class="ref-pip-title">${esc(q.rehearsalVideo.name || tr('参考视频'))}</span>
   <div class="ref-pip-btns">
    <button type="button" class="tiny" data-action="pip-size" title="${esc(tr('切换浮窗尺寸'))}">${esc(sizeLabel)}</button>
    <button type="button" class="tiny" data-action="pip-mute" id="refPipMuteBtn">${refPipMuted ? '🔇' : '🔊'}</button>
    <button type="button" class="tiny" data-action="pip-close" aria-label="${esc(tr('关闭'))}">×</button>
   </div>
  </div>
  <video id="refPipPlayer" playsinline muted preload="metadata"></video>
  <div class="ref-pip-sync">
   <span>${esc(tr('偏移'))} <strong id="refPipOffsetVal">${offLabel}</strong></span>
   <button type="button" class="tiny" data-action="pip-off:-0.5">−0.5</button>
   <button type="button" class="tiny" data-action="pip-off:-0.1">−0.1</button>
   <button type="button" class="tiny" data-action="pip-off:0">0</button>
   <button type="button" class="tiny" data-action="pip-off:0.1">+0.1</button>
   <button type="button" class="tiny" data-action="pip-off:0.5">+0.5</button>
  </div>`;
  const dragHead = $('#refPipDrag');
  if (dragHead) {
   dragHead.onpointerdown = ev => {
    if (ev.target.closest?.('button')) return;
    ev.preventDefault();
    const startX = ev.clientX, startY = ev.clientY, orig = { ...refPipPos };
    const onMove = mv => {
     refPipPos.x = Math.max(8, orig.x - (mv.clientX - startX));
     refPipPos.y = Math.max(8, orig.y - (mv.clientY - startY));
     host.style.right = refPipPos.x + 'px';
     host.style.bottom = refPipPos.y + 'px';
    };
    const onUp = () => {
     document.removeEventListener('pointermove', onMove);
     document.removeEventListener('pointerup', onUp);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp, { once: true });
   };
  }
 } else {
  if ($('#refPipOffsetVal')) $('#refPipOffsetVal').textContent = offLabel;
  if ($('#refPipMuteBtn')) $('#refPipMuteBtn').textContent = refPipMuted ? '🔇' : '🔊';
  const szBtn = host.querySelector('[data-action="pip-size"]');
  if (szBtn) szBtn.textContent = sizeLabel;
 }
 void ensureRefPipMedia().then(url => {
  const player = $('#refPipPlayer');
  if (player && url && player.getAttribute('src') !== url) {
   player.src = url;
   syncRefPipVideo(true);
  }
 });
}

// =========================================================================
// 3. Singing Practice Extras: Local Self-Recorder & "My Lines Only" Script
// =========================================================================

let singingMyOnly = false;
let singRecorder = null;
let singRecordChunks = [];
let singRecordStream = null;
let singRecordBlobUrl = null;
let singRecordingActive = false;

function stopSingRecordingTracks() {
 if (singRecordStream) {
  for (const t of singRecordStream.getTracks?.() || []) try { t.stop(); } catch {}
  singRecordStream = null;
 }
}

function clearSingRecording() {
 if (singRecordingActive && singRecorder) {
  try { singRecorder.stop(); } catch {}
 }
 stopSingRecordingTracks();
 singRecordingActive = false;
 if (singRecordBlobUrl) {
  try { URL.revokeObjectURL(singRecordBlobUrl); } catch {}
  singRecordBlobUrl = null;
 }
 renderSinging();
}

async function toggleSingRecorder() {
 if (singRecordingActive && singRecorder) {
  try { singRecorder.stop(); } catch {}
  singRecordingActive = false;
  renderSinging();
  return;
 }
 if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
  toast(tr('当前环境不支持本机麦克风录音。'));
  return;
 }
 try {
  singRecordStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  singRecordChunks = [];
  singRecorder = new MediaRecorder(singRecordStream);
  singRecorder.ondataavailable = ev => { if (ev.data?.size) singRecordChunks.push(ev.data); };
  singRecorder.onstop = () => {
   stopSingRecordingTracks();
   singRecordingActive = false;
   if (singRecordChunks.length) {
    if (singRecordBlobUrl) try { URL.revokeObjectURL(singRecordBlobUrl); } catch {}
    singRecordBlobUrl = URL.createObjectURL(new Blob(singRecordChunks, { type: singRecorder?.mimeType || 'audio/webm' }));
   }
   renderSinging();
  };
  singRecorder.start();
  singRecordingActive = true;
  renderSinging();
  toast(tr('正在本机录音（仅留在本地内存，不上传）。'));
 } catch (err) {
  stopSingRecordingTracks();
  singRecordingActive = false;
  toast(tr('未能打开麦克风权限，请检查系统设置。'));
 }
}

function singingExtrasBarHTML() {
 const myOnlyBtn = `<button type="button" id="singMyOnlyBtn" class="${singingMyOnly ? 'selected' : ''}" data-action="sing-my-only" aria-pressed="${singingMyOnly}">${esc(tr('仅看我的唱段'))}</button>`;
 const printBtn = `<button type="button" data-action="sing-print-script">${esc(tr('打印个人台本'))}</button>`;
 const recBtn = `<button type="button" class="${singRecordingActive ? 'danger' : ''}" data-action="sing-record">${esc(tr(singRecordingActive ? '■ 停止录音' : '● 自录回听'))}</button>`;
 const playback = singRecordBlobUrl ? `<span class="sing-rec-player"><audio controls src="${esc(singRecordBlobUrl)}"></audio><button type="button" class="tiny danger" data-action="sing-record-clear" title="${esc(tr('删除录音'))}">×</button></span>` : '';
 return `${myOnlyBtn}${printBtn}${recBtn}${playback}`;
}

function printPersonalSingingScript() {
 const s = show(), q = song();
 if (!s || !q) return;
 const list = sortedSingingLyrics();
 if (!list.length) { toast(tr('本曲还没有歌词可打印。')); return; }
 const roleNames = singingRoles.map(id => displayName(entity(id))).join(' / ') || tr('全部角色');
 const rows = list.filter(line => !singingMyOnly || singingLineIsMine(line)).map(line => {
  const mine = singingLineIsMine(line);
  const note = singingNotes.get(line.id)?.text || '';
  const singers = line.speakerIds?.map(id => displayName(entity(id))).join(' / ') || '';
  return `<div class="script-row ${mine ? 'is-mine' : ''}">
   <time>${fmt(line.start)}</time>
   <div class="script-body">
    <div class="script-line">${mine ? '<span class="mine-tag">' + esc(tr('我的词')) + '</span> ' : ''}${esc(line.text)}</div>
    ${singers ? `<div class="script-who">${esc(singers)}</div>` : ''}
    ${note ? `<div class="script-note">${esc(tr('笔记'))}：${esc(note)}</div>` : ''}
   </div>
  </div>`;
 }).join('');
 const previewHTML = `<div class="personal-script-sheet">
  <div class="script-head"><h3>${esc(s.title)} · ${esc(q.title)}</h3><p class="muted">${esc(tr('角色'))}：${esc(roleNames)}${singingMyOnly ? ' · ' + esc(tr('仅我的唱段')) : ''}</p></div>
  <div class="script-lines">${rows || `<p class="muted">${esc(tr('还没有标出你的唱段。'))}</p>`}</div>
  <div class="dialogactions"><button type="button" class="gold" id="printScriptNow">${esc(tr('打印 / 存为 PDF'))}</button></div>
 </div>`;
 modal(tr('个人唱词台本'), previewHTML);
 const btn = $('#printScriptNow');
 if (btn) {
  btn.onclick = () => {
   const docHTML = `<!doctype html><html lang="${StageI18n.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(q.title)} - ${esc(roleNames)}</title>
    <style>body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;max-width:740px;margin:28px auto;padding:0 20px;color:#1b1917;line-height:1.65}h1{font-size:22px;margin:0 0 4px}.meta{color:#666;font-size:13px;margin:0 0 18px;padding-bottom:10px;border-bottom:1px solid #ddd}.script-row{display:flex;gap:14px;padding:7px 10px;border-bottom:1px solid #eee}.script-row.is-mine{background:#fdf6e3;border-left:4px solid #b58326;font-weight:600}time{font-family:monospace;color:#777;min-width:52px;font-size:12px;padding-top:3px}.mine-tag{display:inline-block;padding:1px 6px;border-radius:4px;background:#b58326;color:#fff;font-size:11px;margin-right:4px}.script-who{font-size:12px;color:#666;font-weight:400}.script-note{font-size:12px;color:#8c4a1d;margin-top:2px;font-weight:400}.print-bar{margin-bottom:14px}.print-bar button{padding:8px 14px;border-radius:6px;border:1px solid #ccc;background:#f8f5ee;cursor:pointer}@media print{.print-bar{display:none}body{max-width:none;margin:0;padding:0}@page{size:auto;margin:16mm}}</style>
    </head><body><div class="print-bar"><button onclick="window.print()">${esc(tr('打印 / 存为 PDF'))}</button></div><h1>${esc(s.title)} · ${esc(q.title)}</h1><p class="meta">${esc(tr('角色'))}：${esc(roleNames)}</p>${rows}</body></html>`;
   const w = window.StagebookDesktop ? null : window.open?.('', '_blank', 'width=820,height=920');
   if (!w) {
    if (typeof download === 'function') {
     const safeName = [s.title, q.title, roleNames].join('-').replace(/[\\/:*?"<>|]/g, '-');
     download(new Blob([docHTML], { type: 'text/html;charset=utf-8' }), safeName + '.html');
    } else {
     window.print?.();
    }
    return;
   }
   w.document.write(docHTML);
   w.document.close();
   w.focus();
   w.print();
  };
 }
}

function stageExtrasAction(a) {
 if (a === 'stage-25d') {
  stageView25D = !stageView25D;
  renderStage();
  const btn = $('#stage25DBtn');
  if (btn) {
   btn.classList.toggle('selected', stageView25D);
   btn.setAttribute('aria-pressed', String(stageView25D));
   btn.textContent = stageView25D ? '2.5D' : '2D';
  }
  toast(tr(stageView25D ? '已切换到 2.5D 透视舞台视角（可继续拖动演员）。' : '已切换回 2D 平面俯视图。'));
  return true;
 }
 if (a === 'pip-toggle') {
  if (!song()?.rehearsalVideo) { toast(tr('本曲尚未添加排练视频。')); return true; }
  if (songVideoOpen) { leaveSongVideo(); }
  refPipOpen = !refPipOpen;
  renderAll();
  return true;
 }
 if (a === 'pip-close') {
  refPipOpen = false;
  renderRefPip();
  return true;
 }
 if (a === 'pip-size') {
  refPipSize = refPipSize === 'sm' ? 'md' : refPipSize === 'md' ? 'lg' : 'sm';
  renderRefPip();
  return true;
 }
 if (a === 'pip-mute') {
  refPipMuted = !refPipMuted;
  renderRefPip();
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
