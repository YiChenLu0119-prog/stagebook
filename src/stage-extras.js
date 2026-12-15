/* Stagebook Extras:
   1. Animated Universal 2D <-> 2.5D Perspective Stage Renderer (adapts to ANY custom stage boundary, audience side, walls, anchors, props, poses, lighting)
   2. Workspace View-Switching Animations (sliding gold tab-pill highlight + directional view entrances)
   3. Floating Simultaneous-Playback Reference Video PiP with Dual-Origin Sliders (video origin + Stagebook origin)
   4. Singing Practice Local Self-Recorder (offline MediaRecorder) & "My Lines Only" Printable Script */

let stageView25D = false;
let stage25DProgress = 0;
let stage25DAnimFrame = 0;

function easeInOutCubic(t) {
 return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function canAnimateUI() {
 return typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// =========================================================================
// 1. Animated Universal 2.5D Pinhole Projection & SVG Renderer
// =========================================================================

function stage25DParams(stage, progress = 1) {
 const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
 const b = C.stageBounds(stage);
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

function project25D(x, y, z, stage, progress = 1) {
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = stage25DParams(stage, progress);
 const dx = x - cx, dy = y - cy;
 const lx = dx * cosR - dy * sinR;
 const ly = dx * sinR + dy * cosR;
 const yView = ly * cosT - z * sinT;
 const zCam = Math.max(20, camDist - ly * sinT - z * cosT);
 const persp = camDist / zCam;
 return { x: lx * persp, y: yView * persp + yOff, s: persp, depth: ly };
}

function unproject25D(sx, sy, stage, progress = 1) {
 const { cx, cy, yOff, cosT, sinT, camDist, cosR, sinR } = stage25DParams(stage, progress);
 const py = sy - yOff;
 const denom = camDist * cosT + py * sinT;
 if (Math.abs(denom) < 1e-4) return { x: cx, y: cy };
 const ly = (py * camDist) / denom;
 const zCam = Math.max(20, camDist - ly * sinT);
 const lx = (sx * zCam) / camDist;
 // Inverse rotation back to stage coordinates
 const dx = lx * cosR + ly * sinR;
 const dy = -lx * sinR + ly * cosR;
 return { x: Math.round((cx + dx) * 10) / 10, y: Math.round((cy + dy) * 10) / 10 };
}

function poly25D(pts3, stage, progress = 1) {
 return pts3.map(([x, y, z = 0], i) => {
  const p = project25D(x, y, z, stage, progress);
  return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
 }).join(' ') + ' Z';
}

function path25D(pts, stage, z = 0, progress = 1) {
 const flat = C.flatten(pts);
 if (!flat.length) return '';
 return flat.map((pt, i) => {
  const p = project25D(pt.x, pt.y, z, stage, progress);
  return `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
 }).join(' ');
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
 if (!canAnimateUI() || !$('#stage')?.clientWidth) {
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
 const duration = 420;
 const t0 = performance.now();
 const step = now => {
  const u = Math.min(1, Math.max(0, (now - t0) / duration));
  stage25DProgress = start + (end - start) * easeInOutCubic(u);
  renderStage();
  if (u < 1) {
   stage25DAnimFrame = requestAnimationFrame(step);
  } else {
   stage25DProgress = end;
   stage25DAnimFrame = 0;
   renderStage();
  }
 };
 stage25DAnimFrame = requestAnimationFrame(step);
}

function renderStage25DHTML(s, q, visualScale, vw, vh, progress = 1) {
 const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 1));
 const stage = s.stage;
 const b = C.stageBounds(stage);
 const flatBound = C.flatten(stage.boundary, true);
 const viewTime = typeof choreoViewTime === 'function' ? choreoViewTime() : current;
 const lx = stageLightingPreview ? C.lightingStateAt(s, q, viewTime, null) : null;
 const hasLx = Boolean(lx && (lx.isPreview || lx.activeItem));
 const lipH = 6.5 * p;
 const wallH = 22 * p;
 const showGrid = Boolean($('#showGrid')?.checked);

 let defs = `<filter id="shadow"><feDropShadow dx="0" dy=".8" stdDeviation=".6" flood-opacity=".28"/></filter>`;
 const floorPath = poly25D(flatBound.map(pt => [pt.x, pt.y, 0]), stage, p);
 defs += `<clipPath id="stage25DFloorClip"><path d="${floorPath}"/></clipPath>`;

 // 1. Subtle theatrical dark backdrop fading smoothly with p
 let html = `<defs>${defs}</defs><g id="scene25d">`;
 html += `<rect x="${-vw}" y="${-vh}" width="${vw * 2}" height="${vh * 2}" fill="#141110" opacity="${(p * 0.96).toFixed(3)}" pointer-events="none"/>`;

 // 2. Backstage wings on floor plane
 for (const z of stage.backstage || []) {
  const pts = C.flatten(z.points, true);
  if (pts.length < 3) continue;
  html += `<path d="${poly25D(pts.map(pt => [pt.x, pt.y, 0]), stage, p)}" fill="#26201b" stroke="#665848" stroke-width=".45" stroke-dasharray="1.4 1.2" opacity="${(0.55 + 0.25 * p).toFixed(2)}"/>`;
 }

 // 3. Extruded Stage Apron Lip (front thickness along downstage boundary segments)
 if (lipH > 0.15) {
  for (let i = 1; i < flatBound.length; i++) {
   const a = flatBound[i - 1], c = flatBound[i];
   const pa = project25D(a.x, a.y, 0, stage, p), pc = project25D(c.x, c.y, 0, stage, p);
   if (pa.depth > 0 || pc.depth > 0) {
    html += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, -lipH], [a.x, a.y, -lipH]], stage, p)}" fill="#1c1512" stroke="#5b4938" stroke-width=".35"/>`;
   }
  }
 }

 // 4. Stage Floor + Optional Grid + Center Axis
 html += `<path d="${floorPath}" fill="${hasLx ? '#241b17' : '#e6ddc9'}" stroke="#9b8359" stroke-width=".75" data-obj="stage"/>`;
 html += `<g clip-path="url(#stage25DFloorClip)" pointer-events="none">`;
 if (showGrid) {
  const stepX = Math.max(8, Math.round(b.width / 10));
  const stepY = Math.max(8, Math.round(b.height / 7));
  const lineCol = hasLx ? '#ffffff1a' : '#8c7a5534';
  for (let x = Math.ceil(b.minX / stepX) * stepX; x < b.maxX; x += stepX) {
   const p0 = project25D(x, b.minY, 0, stage, p), p1 = project25D(x, b.maxY, 0, stage, p);
   html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".32"/>`;
  }
  for (let y = Math.ceil(b.minY / stepY) * stepY; y < b.maxY; y += stepY) {
   const p0 = project25D(b.minX, y, 0, stage, p), p1 = project25D(b.maxX, y, 0, stage, p);
   html += `<line x1="${p0.x.toFixed(1)}" y1="${p0.y.toFixed(1)}" x2="${p1.x.toFixed(1)}" y2="${p1.y.toFixed(1)}" stroke="${lineCol}" stroke-width=".32"/>`;
  }
 }
 // Center line
 const cl0 = project25D(b.cx, b.minY, 0, stage, p), cl1 = project25D(b.cx, b.maxY, 0, stage, p);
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
    const pr = project25D(ctr.x, ctr.y, 0, stage, p);
    html += `<ellipse cx="${pr.x.toFixed(1)}" cy="${pr.y.toFixed(1)}" rx="${(b.width * 0.22 * pr.s).toFixed(1)}" ry="${(b.height * 0.22 * pr.s).toFixed(1)}" fill="${lx.color}" opacity="${(w * 0.42).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
   if (lx.spot > 0.01 && lx.spotPos) {
    const sp = project25D(lx.spotPos.x, lx.spotPos.y, 0, stage, p);
    const sr = Math.max(8, Math.min(b.width, b.height) * 0.16) * sp.s;
    html += `<ellipse cx="${sp.x.toFixed(1)}" cy="${sp.y.toFixed(1)}" rx="${sr.toFixed(1)}" ry="${(sr * (1 - 0.32 * p)).toFixed(1)}" fill="#fffaf0" opacity="${(lx.spot * 0.52).toFixed(3)}" style="mix-blend-mode:screen"/>`;
   }
  }
 }
 html += `</g>`;

 // 4c. Stage Anchors & Entry Gates on floor plane
 for (const a of stage.anchors || []) {
  if (!C.point(a)) continue;
  const pr = project25D(a.x, a.y, 0.15 * p, stage, p);
  const sz = Math.max(1.2, 1.5 * pr.s);
  const fs = Math.max(1.8, Math.min(2.6, 2.2 * pr.s));
  html += `<g data-obj="anchor" data-id="${esc(a.id)}" style="cursor:pointer"><path d="M ${(pr.x - sz).toFixed(1)} ${pr.y.toFixed(1)} h ${(sz * 2).toFixed(1)} M ${pr.x.toFixed(1)} ${(pr.y - sz).toFixed(1)} v ${(sz * 2).toFixed(1)}" stroke="#c9a562" stroke-width=".45"/><text x="${pr.x.toFixed(1)}" y="${(pr.y + sz + fs).toFixed(1)}" text-anchor="middle" fill="${hasLx ? '#e8dcc4' : '#5e5038'}" font-size="${fs.toFixed(2)}" font-weight="500" pointer-events="none">${esc(a.name)}</text></g>`;
 }

 // 5. Stage Walls (extruded upward in 2.5D)
 for (const w of stage.walls || []) {
  const pts = C.flatten(w.points);
  for (let i = 1; i < pts.length; i++) {
   const a = pts[i - 1], c = pts[i];
   if (wallH > 0.4) {
    html += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, wallH], [a.x, a.y, wallH]], stage, p)}" fill="#3d3128cc" stroke="#9e825a88" stroke-width=".4"/>`;
   } else {
    const pa = project25D(a.x, a.y, 0, stage, p), pc = project25D(c.x, c.y, 0, stage, p);
    html += `<line x1="${pa.x.toFixed(1)}" y1="${pa.y.toFixed(1)}" x2="${pc.x.toFixed(1)}" y2="${pc.y.toFixed(1)}" stroke="#5e503b" stroke-width="1.4" stroke-linecap="round"/>`;
   }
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
    html += `<path d="${path25D(m.points, stage, 0.3 * p, p)}" fill="none" stroke="${safeColor(ent.color)}" stroke-width="${dim ? .45 : .85}" stroke-dasharray="1.8 1.2" opacity="${dim ? .22 : .85}" pointer-events="none"/>`;
   }
  }
 }

 // 7. Depth-Sorted 3D Set Props & Actors
 const drawQueue = [];
 const propIdSet = new Set((s.props || []).map(pr => pr.id));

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
  const zH = (en.shape === 'platform' ? 4.5 : en.shape === 'chair' ? 5.5 : 7.5) * p;
  const corners = [[-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh]].map(([lx0, ly0]) => ({
   x: pos.x + lx0 * cosA - ly0 * sinA,
   y: pos.y + lx0 * sinA + ly0 * cosA
  }));
  const centerProj = project25D(pos.x, pos.y, 0, stage, p);
  drawQueue.push({
   depth: centerProj.depth,
   render: () => {
    const col = safeColor(en.color);
    const sel = selected.includes(en.id);
    let out = `<g data-entity="${esc(en.id)}" class="object-control">`;
    if (zH > 0.2) {
     for (let i = 0; i < 4; i++) {
      const a = corners[i], c = corners[(i + 1) % 4];
      out += `<path d="${poly25D([[a.x, a.y, 0], [c.x, c.y, 0], [c.x, c.y, zH], [a.x, a.y, zH]], stage, p)}" fill="${col}" fill-opacity=".68" stroke="#1b1512aa" stroke-width=".35"/>`;
     }
    }
    out += `<path d="${poly25D(corners.map(c => [c.x, c.y, zH]), stage, p)}" fill="${col}" stroke="${sel ? '#f0c96e' : '#fff5e0aa'}" stroke-width="${sel ? .85 : .45}"/>`;
    const topC = project25D(pos.x, pos.y, zH, stage, p);
    out += `<text x="${topC.x.toFixed(1)}" y="${topC.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-size="${(2.6 * topC.s).toFixed(2)}" font-weight="600" pointer-events="none">${esc(en.label || en.name)}</text>`;
    out += `</g>`;
    return out;
   }
  });
 }

 // 7b. Actors (pose-accurate 2.5D standing cylinders smoothly rising from 2D dots)
 const rawActorItems = activeEntities().filter(en => !propIdSet.has(en.id)).map(ent => ({ ent, pos: viewPosition(ent.id) })).filter(it => it.pos);
 const actorLayouts = typeof computeActorDisplayLayout === 'function'
  ? computeActorDisplayLayout(stage, rawActorItems, { selectedIds: selected, focusId: rehearsal ? focusActor : '', draggingIds: drag?.kind === 'entities' ? drag.ids : [], visualScale })
  : rawActorItems.map(it => ({ ...it, realPos: it.pos, isOffstage: false, queued: false, crowded: false, showNamePill: selected.includes(it.ent.id) }));

 const poseHeights = { standing: 16, kneeling: 10.8, seated: 9.8, lying: 4.2 };
 for (const item of actorLayouts) {
  const { ent, pos, showNamePill } = item;
  const foot = project25D(pos.x, pos.y, 0, stage, p);
  const pose = C.poseAt(q, ent.id, viewTime);
  const liftZ = (poseHeights[pose] || 16) * p;
  const head = project25D(pos.x, pos.y, liftZ, stage, p);
  const chosenEnt = selected.includes(ent.id), highlight = rehearsal && focusActor === ent.id, dim = rehearsal && !highlight;
  const col = safeColor(ent.color);
  const label = String(ent.label || ent.name || '?');
  drawQueue.push({
   depth: foot.depth + 0.05,
   render: () => {
    const rFoot = Math.max(2.6, 4.4 * foot.s);
    const rHead = Math.max(2.6, (3.7 * p + 4.0 * (1 - p)) * head.s);
    const bodyW = rHead * 1.38;
    const bodyTop = head.y + rHead * 0.45;
    const bodyH = Math.max(0, foot.y - bodyTop);
    const poseMeta = typeof stagePoseMeta === 'function' ? stagePoseMeta(pose) : { short: '' };
    const headGlyph = pose !== 'standing' && poseMeta.short ? tr(poseMeta.short) : label;
    let out = `<g data-entity="${esc(ent.id)}" role="button" aria-label="${esc(ent.name)}" tabindex="0" opacity="${dim ? .34 : 1}" class="object-control">`;
    if (p > 0.08) {
     out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.15).toFixed(1)}" ry="${(rFoot * (0.62 * p + 1 * (1 - p))).toFixed(1)}" fill="#000000" opacity="${(0.35 * p).toFixed(2)}"/>`;
    }
    if (highlight || chosenEnt) {
     out += `<ellipse cx="${foot.x.toFixed(1)}" cy="${foot.y.toFixed(1)}" rx="${(rFoot * 1.5).toFixed(1)}" ry="${(rFoot * (0.85 * p + 1.25 * (1 - p))).toFixed(1)}" fill="none" stroke="${highlight ? '#e8b959' : '#ffffff'}" stroke-width=".65"/>`;
    }
    if (bodyH > 0.6) {
     out += `<rect x="${(head.x - bodyW / 2).toFixed(1)}" y="${bodyTop.toFixed(1)}" width="${bodyW.toFixed(1)}" height="${bodyH.toFixed(1)}" rx="${(bodyW / 2).toFixed(1)}" fill="${col}" stroke="#1a141280" stroke-width=".4"/>`;
    }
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
  const zLift = (st.state === 'carried' || st.state === 'passing' ? 11.5 : st.onPropId ? 8.2 : 1.5) * p;
  const pr = project25D(st.pos.x, st.pos.y, zLift, stage, p);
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

 // 8. Volumetric 3D Spotlight Beam Cone (overhead rig respects stage.audience)
 if (hasLx && !lx.isBlackout && lx.spot > 0.01 && lx.spotPos && p > 0.12) {
  const rig = stage25DRigPoint(stage, b, lx.spotPos);
  const topRig = project25D(rig.x, rig.y, 44 * p, stage, p);
  const foot = project25D(lx.spotPos.x, lx.spotPos.y, 0, stage, p);
  const rSpread = Math.max(8, Math.min(b.width, b.height) * 0.14) * foot.s;
  html += `<polygon points="${(topRig.x - 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(topRig.x + 1.4).toFixed(1)},${topRig.y.toFixed(1)} ${(foot.x + rSpread).toFixed(1)},${foot.y.toFixed(1)} ${(foot.x - rSpread).toFixed(1)},${foot.y.toFixed(1)}" fill="${lx.color}" opacity="${(lx.spot * 0.22 * p).toFixed(3)}" style="mix-blend-mode:screen" pointer-events="none"/>`;
 }

 // 9. Audience label along the configured audience side
 const audWorld = stage25DAudiencePoint(stage, b);
 const audPt = project25D(audWorld.x, audWorld.y, -lipH, stage, p);
 html += `<text x="${audPt.x.toFixed(1)}" y="${(audPt.y + 4 * p).toFixed(1)}" text-anchor="middle" font-size="3.1" font-weight="600" fill="${p > 0.4 ? '#a89a82' : '#685d4a'}" letter-spacing=".6" pointer-events="none">${esc(tr('— 观 众 侧 —'))}</text>`;
 html += `</g>`;
 return html;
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

function triggerElementAnimation(el, className, durationMs = 340) {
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
  triggerElementAnimation(subbar, 'sb-subbar-enter', 260);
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
  triggerElementAnimation(panelMap[view], cls, 300);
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
// 3. Floating Simultaneous-Playback Reference Video PiP + Dual-Origin Sliders
// =========================================================================

let refPipOpen = false;
let refPipSize = 'md'; // sm | md | lg
let refPipMuted = true;
let refPipMuteManual = false;
let refPipUrl = null;
let refPipAssetKey = '';
let refPipLoadGen = 0;
let refPipPos = { x: 14, y: 14 };
let refPipDragging = null; // null | 'video' | 'stage'
let refPipAnchorVideoTime = 0;
let refPipMounted = false;
let refPipMountedLang = '';
let refPipWasVisible = false;

const refPipOffsets = new Map();

function refPipOffsetKey(s = show(), q = song()) {
 return s && q ? `stagebook.refVideoOffset:${s.id}/${q.id}` : '';
}

function getRefPipOffset() {
 const k = refPipOffsetKey();
 if (!k) return 0;
 if (refPipOffsets.has(k)) return refPipOffsets.get(k);
 try {
  const raw = localStorage.getItem(k);
  if (raw != null && raw !== '') {
   const v = Number(raw);
   if (Number.isFinite(v)) {
    const clamped = Math.max(-3600, Math.min(3600, v));
    refPipOffsets.set(k, clamped);
    return clamped;
   }
  }
 } catch {}
 return 0;
}

function saveRefPipOffset(sec) {
 const k = refPipOffsetKey();
 const v = Math.round(Math.max(-3600, Math.min(3600, Number(sec) || 0)) * 10) / 10;
 if (k) refPipOffsets.set(k, v);
 try { if (k) localStorage.setItem(k, String(v)); } catch {}
 return v;
}

function setRefPipOffset(sec) {
 saveRefPipOffset(sec);
 updateRefPipReadouts();
 syncRefPipVideo(true);
}

function syncRefPipDefaultMute() {
 if (refPipMuteManual) return;
 const q = song();
 const hasSongAudio = Boolean(q?.audio) || (typeof StagebookMixer !== 'undefined' && StagebookMixer.attachedStemKinds(q).length > 0);
 refPipMuted = hasSongAudio;
}

function releaseRefPipUrl() {
 refPipLoadGen++;
 refPipMuteManual = false;
 if (refPipUrl && refPipUrl.startsWith('blob:')) {
  try { URL.revokeObjectURL(refPipUrl); } catch {}
 }
 refPipUrl = null;
 refPipAssetKey = '';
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
 if (off > 0.05) return ui`视频早 ${off.toFixed(1)}s · 走台 00:00 = 视频 ${fmt(off)}`;
 if (off < -0.05) return ui`视频晚 ${Math.abs(off).toFixed(1)}s · 走台 ${fmt(Math.abs(off))} = 视频 00:00`;
 return tr('原点已对齐（0.0s）· 拖动下方双滑块可自由对准');
}

function updateRefPipReadouts() {
 if (!refPipMounted) return;
 const q = song();
 const off = getRefPipOffset();
 const offLabel = (off >= 0 ? '+' : '') + off.toFixed(1) + 's';
 const v = $('#refPipPlayer');
 const vDur = refPipVideoDuration();
 const sDur = Math.max(1, time());
 const rawTarget = current + off;
 const vDisplay = refPipDragging === 'video'
  ? Math.max(0, Number($('#refPipVideoSlider')?.value) || 0)
  : refPipDragging === 'stage'
   ? refPipAnchorVideoTime
   : Math.max(0, Math.min(vDur, rawTarget));

 setText($('#refPipTitleText'), q?.rehearsalVideo?.name || tr('参考视频'));
 setText($('#refPipOffsetVal'), offLabel);
 setText($('#refPipOriginHint'), refPipOriginHintText(off));
 setText($('#refPipMuteBtn'), refPipMuted ? '🔇' : '🔊');
 const activePlay = playing || playStarting || !!countdownTimer;
 setText($('#refPipPlayBtn'), activePlay ? 'Ⅱ' : '▶');
 const szBtn = $('#refVideoPip')?.querySelector?.('[data-action="pip-size"]');
 if (szBtn) setText(szBtn, refPipSize === 'sm' ? tr('中') : refPipSize === 'md' ? tr('大') : tr('小'));

 setText($('#refPipVideoTime'), fmt(vDisplay));
 setText($('#refPipStageTime'), fmt(current));

 const vSlider = $('#refPipVideoSlider');
 if (vSlider) {
  vSlider.max = String(vDur);
  if (refPipDragging !== 'video') vSlider.value = String(Math.min(vDur, vDisplay));
 }
 const sSlider = $('#refPipStageSlider');
 if (sSlider) {
  sSlider.max = String(sDur);
  if (refPipDragging !== 'stage') sSlider.value = String(Math.min(sDur, current));
 }

 const waitBadge = $('#refPipWaitBadge');
 if (waitBadge) {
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
}

function updateRefPipTransport() {
 if (!refPipOpen || !refPipMounted || !song()?.rehearsalVideo) return;
 updateRefPipReadouts();
}

function syncRefPipVideo(forceSeek = false) {
 const v = $('#refPipPlayer');
 if (!v || !refPipOpen || !song()?.rehearsalVideo) return;
 v.muted = refPipMuted;
 v.playbackRate = rate;

 if (refPipDragging === 'video') {
  try { v.pause(); } catch {}
  updateRefPipReadouts();
  return;
 }
 if (refPipDragging === 'stage') {
  try { v.pause(); } catch {}
  updateRefPipReadouts();
  return;
 }

 const rawTarget = current + getRefPipOffset();
 const vDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Infinity;

 if (rawTarget < -0.05) {
  try { v.pause(); } catch {}
  if (forceSeek || (v.currentTime || 0) > 0.08) {
   try { v.currentTime = 0; } catch {}
  }
  updateRefPipReadouts();
  return;
 }
 if (Number.isFinite(vDur) && rawTarget >= vDur - 0.04) {
  try { v.pause(); } catch {}
  if (forceSeek) {
   try { v.currentTime = vDur; } catch {}
  }
  updateRefPipReadouts();
  return;
 }

 const target = Math.max(0, Math.min(vDur, rawTarget));
 if (forceSeek || Math.abs((v.currentTime || 0) - target) > 0.28) {
  try { v.currentTime = target; } catch {}
 }
 if (playing) {
  if (v.paused) v.play?.().catch?.(() => {});
 } else {
  // Always pause unconditionally to cancel any pending play() promise
  try { v.pause(); } catch {}
 }
 updateRefPipReadouts();
}

function mountRefPipDOM(host) {
 const q = song();
 const off = getRefPipOffset();
 const offLabel = (off >= 0 ? '+' : '') + off.toFixed(1) + 's';
 const sizeLabel = refPipSize === 'sm' ? tr('中') : refPipSize === 'md' ? tr('大') : tr('小');
 const vDur = refPipVideoDuration();
 const sDur = Math.max(1, time());
 const activePlay = playing || playStarting || !!countdownTimer;
 host.innerHTML = `<div class="ref-pip-head" id="refPipDrag">
  <span class="ref-pip-title" id="refPipTitleText">${esc(q?.rehearsalVideo?.name || tr('参考视频'))}</span>
  <div class="ref-pip-btns">
   <button type="button" class="tiny" id="refPipPlayBtn" data-action="play" title="${esc(tr('播放 / 暂停（空格）'))}">${activePlay ? 'Ⅱ' : '▶'}</button>
   <button type="button" class="tiny" data-action="pip-size" title="${esc(tr('切换浮窗尺寸'))}">${esc(sizeLabel)}</button>
   <button type="button" class="tiny" data-action="pip-mute" id="refPipMuteBtn">${refPipMuted ? '🔇' : '🔊'}</button>
   <button type="button" class="tiny" data-action="pip-close" aria-label="${esc(tr('关闭'))}">×</button>
  </div>
 </div>
 <div class="ref-pip-stage-box">
  <video id="refPipPlayer" playsinline ${refPipMuted ? 'muted' : ''} preload="metadata"></video>
  <div id="refPipWaitBadge" class="ref-pip-wait hidden" role="status"></div>
 </div>
 <div class="ref-pip-origins">
  <div id="refPipOriginHint" class="ref-pip-origin-hint">${esc(refPipOriginHintText(off))}</div>
  <label class="ref-pip-origin-row" title="${esc(tr('自由拖动视频时间，走台本画面保持不动'))}">
   <span class="ref-pip-origin-lbl">${esc(tr('视频原点'))}</span>
   <input type="range" id="refPipVideoSlider" min="0" max="${vDur}" step="0.05" value="${Math.max(0, Math.min(vDur, current + off))}" aria-label="${esc(tr('视频原点'))}">
   <output id="refPipVideoTime">${fmt(Math.max(0, current + off))}</output>
  </label>
  <label class="ref-pip-origin-row" title="${esc(tr('自由拖动走台本时间，视频画面保持不动'))}">
   <span class="ref-pip-origin-lbl">${esc(tr('走台原点'))}</span>
   <input type="range" id="refPipStageSlider" min="0" max="${sDur}" step="0.05" value="${Math.min(sDur, current)}" aria-label="${esc(tr('走台原点'))}">
   <output id="refPipStageTime">${fmt(current)}</output>
  </label>
 </div>
 <div class="ref-pip-sync">
  <span>${esc(tr('偏移'))} <strong id="refPipOffsetVal">${offLabel}</strong></span>
  <button type="button" class="tiny" data-action="pip-off:-1">−1s</button>
  <button type="button" class="tiny" data-action="pip-off:-0.1">−0.1</button>
  <button type="button" class="tiny" data-action="pip-off:0">${esc(tr('归零'))}</button>
  <button type="button" class="tiny" data-action="pip-off:0.1">+0.1</button>
  <button type="button" class="tiny" data-action="pip-off:1">+1s</button>
 </div>`;

 refPipMounted = true;
 refPipMountedLang = StageI18n.language;

 const dragHead = $('#refPipDrag');
 if (dragHead) {
  dragHead.onpointerdown = ev => {
   if (ev.target?.closest?.('button')) return;
   ev.preventDefault();
   const wrap = $('#stageWrap');
   const maxX = Math.max(8, (wrap?.clientWidth || 800) - (host.clientWidth || 310) - 8);
   const maxY = Math.max(8, (wrap?.clientHeight || 500) - (host.clientHeight || 260) - 8);
   const startX = ev.clientX, startY = ev.clientY, orig = { ...refPipPos };
   const onMove = mv => {
    refPipPos.x = Math.max(8, Math.min(maxX, orig.x - (mv.clientX - startX)));
    refPipPos.y = Math.max(8, Math.min(maxY, orig.y - (mv.clientY - startY)));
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

 const player = $('#refPipPlayer');
 if (player) {
  player.onclick = () => { void play(); };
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
   const vp = $('#refPipPlayer');
   if (vp) {
    try { vp.pause(); vp.currentTime = vt; } catch {}
   }
   saveRefPipOffset(vt - current);
   updateRefPipReadouts();
  };
  const endV = () => {
   if (refPipDragging !== 'video') return;
   refPipDragging = null;
   updateRefPipReadouts();
  };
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
   seek(st, { preview: true });
   updateRefPipReadouts();
  };
  const endS = () => {
   if (refPipDragging !== 'stage') return;
   refPipDragging = null;
   seek(current);
   syncRefPipVideo(true);
   updateRefPipReadouts();
  };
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
  setText(toggleBtn, hasVid ? tr('同步视频') : tr('导入同步视频'));
  toggleBtn.title = hasVid
   ? tr('同时播放排练视频与走台，可自由拉视频和走台本原点')
   : tr('导入排练视频并与走台画面同步播放');
 }
 if (!host) return;
 const showNow = Boolean(refPipOpen && hasVid && !singing && !songVideoOpen && !reminderOpen && !(typeof showModeOpen !== 'undefined' && showModeOpen));
 if (!showNow) {
  refPipWasVisible = false;
  host.classList.add('hidden');
  const existing = $('#refPipPlayer');
  if (existing) try { existing.pause(); } catch {}
  return;
 }
 syncRefPipDefaultMute();
 host.classList.remove('hidden');
 host.dataset.size = refPipSize;
 host.style.right = refPipPos.x + 'px';
 host.style.bottom = refPipPos.y + 'px';

 if (!refPipMounted || refPipMountedLang !== StageI18n.language) {
  mountRefPipDOM(host);
 }
 if (!refPipWasVisible) {
  refPipWasVisible = true;
  triggerElementAnimation(host, 'sb-pip-enter', 260);
 }
 updateRefPipReadouts();

 const expectedKey = keyPath() + q.rehearsalVideo.file;
 void ensureRefPipMedia().then(url => {
  const player = $('#refPipPlayer');
  if (!player || !url || !song()?.rehearsalVideo) return;
  if (keyPath() + song().rehearsalVideo.file !== expectedKey) return;
  if (player.getAttribute('src') !== url) {
   player.src = url;
   syncRefPipVideo(true);
  }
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

function stopSingRecordingTracks() {
 if (singRecordStream) {
  for (const t of singRecordStream.getTracks?.() || []) try { t.stop(); } catch {}
  singRecordStream = null;
 }
}

function stopSingRecordingIfActive() {
 if (singRecordingActive && singRecorder) {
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
 const roleMap = new Map((typeof singingRoleOptions === 'function' ? singingRoleOptions() : []).map(r => [r.id, r.name]));
 const resolveRoleName = id => roleMap.get(id) || (id?.startsWith?.('tag:') ? id.slice(4) : displayName(entity(id)));
 const roleNames = singingRoles.map(resolveRoleName).join(' / ') || tr('全部角色');
 const rows = list.filter(line => !singingMyOnly || singingLineIsMine(line)).map(line => {
  const mine = singingLineIsMine(line);
  const note = singingNotes.get(line.id)?.text || '';
  const singers = line.speakerIds?.map(resolveRoleName).join(' / ') || '';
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
  setStageView25D(!stageView25D);
  toast(tr(stageView25D ? '已切换到 2.5D 透视舞台视角（可继续拖动演员）。' : '已切换回 2D 平面俯视图。'));
  return true;
 }
 if (a === 'pip-toggle') {
  if (!song()?.rehearsalVideo) {
   if (typeof songVideoPick !== 'undefined') songVideoPick = { s: show(), q: song(), openPip: true };
   $('#songVideoInput')?.click?.();
   return true;
  }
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
