/* Optional expressive choreography: partner holds/hugs/spins, optional facing/turns,
   in-place dance ripples, big beat-hit ripples, live music tap-to-edit, and timeline polish.
   When unused, zero arrows, zero extra timeline lanes, and zero UI noise are shown. */
let tapEditMode=false,tapDanceId=null,tapEditCount=0,choreoDragSyncHintShown=false;

function choreoViewTime(){
 if(playing||countdownTimer||rehearsal||stagePhase==='live')return current;
 if(tool==='initial')return 0;
 const e=selectedEvent();
 if(!e)return current;
 return stagePhase==='start'?e.start:C.cuePlaybackEnd(e);
}
function choreoActionStart(){
 if(playing||stagePhase==='live'||tapEditMode)return Math.max(0,timeRound(current));
 if(tool==='initial')return 0;
 const e=selectedEvent();
 return e?e.start:Math.max(0,timeRound(current));
}
function choreoActionDuration(fallback=3){
 if(!playing&&!tapEditMode&&tool!=='initial'){
  const e=selectedEvent();
  if(e)return Math.max(.5,timeRound(C.cuePlaybackEnd(e)-e.start));
 }
 return fallback;
}
function audienceFacingAngle(){
 return ({south:90,north:-90,east:0,west:180})[show()?.stage?.audience||'south']??90;
}
function facingPresetAngles(){
 const aud=audienceFacingAngle();
 return [
  {key:'audience',label:tr('看观众'),deg:C.normalizeAngle(aud)},
  {key:'back',label:tr('背台'),deg:C.normalizeAngle(aud+180)},
  {key:'left',label:tr('面向左'),deg:C.normalizeAngle(aud+90)},
  {key:'right',label:tr('面向右'),deg:C.normalizeAngle(aud-90)}
 ];
}
function facingLabel(deg){
 if(!C.finite(deg))return tr('未设置');
 const n=C.normalizeAngle(deg);
 for(const p of facingPresetAngles()){
  const diff=Math.abs(((n-p.deg)%360+540)%360-180);
  if(diff<=14)return p.label;
 }
 return Math.round(n)+'°';
}
function ensurePartnerLinks(q=song()){q.partnerLinks||=[];return q.partnerLinks;}
function ensureStageEffects(q=song()){q.stageEffects||=[];return q.stageEffects;}
function selectedPairIds(){
 if(selected.length!==2)return null;
 const q=song(),actors=new Set(q?.castIds||[]);
 if(!actors.has(selected[0])||!actors.has(selected[1]))return null;
 return [selected[0],selected[1]];
}
function activeHoldBetween(q,a,b,t){
 return C.activePartnerLinks(q,t).find(l=>l.type==='hold'&&((l.a===a&&l.b===b)||(l.a===b&&l.b===a)))||null;
}
function stagePositionForChoreo(q,entityId,t){
 if(tool==='initial'&&!playing&&!rehearsal)return q.initial?.[entityId]||null;
 if(!playing&&!countdownTimer&&!rehearsal&&stagePhase!=='live'&&selectedCue){
  return stagePhase==='start'?C.beforeCue(q,selectedCue,entityId):C.cuePosition(q,selectedCue,entityId);
 }
 return C.visualPosition(q,entityId,t);
}
function snapFacingAngle(q,entityId,rawDeg,origin){
 const candidates=[...facingPresetAngles().map(p=>p.deg)];
 const t=choreoViewTime();
 for(const other of activeEntities()){
  if(other.id===entityId)continue;
  const op=stagePositionForChoreo(q,other.id,t);
  if(op&&origin&&Math.hypot(op.x-origin.x,op.y-origin.y)>2){
   candidates.push(Math.atan2(op.y-origin.y,op.x-origin.x)*180/Math.PI);
  }
 }
 let best=rawDeg,bestDiff=11;
 for(const c of candidates){
  const diff=Math.abs(((rawDeg-c)%360+540)%360-180);
  if(diff<bestDiff){bestDiff=diff;best=c;}
 }
 return Math.round(C.normalizeAngle(best));
}

// =========================================================================
// 1. SVG Stage Rendering (pure SVG attributes — auto-baked into MP4 export)
// =========================================================================

function choreoStageUnderlayHTML(q,visualScale){
 const t=choreoViewTime();
 let html='';
 const baseR=Math.max(3.3,11/visualScale);

 // A. Dance state small ripples (小涟漪) & Beat-hit big golden ripples (大涟漪)
 for(const item of C.activeEffects(q,t)){
  const fx=item.fx,kind=item.kind||fx.kind;
  const targets=(Array.isArray(fx.entityIds)&&fx.entityIds.length?fx.entityIds:q.castIds||[])
   .filter(id=>q.castIds.includes(id)||q.propIds.includes(id));
  for(const id of targets){
   const ent=entity(id),p=stagePositionForChoreo(q,id,t);
   if(!ent||!p)continue;
   const dim=rehearsal&&focusActor!==id;
   const col=safeColor(ent.color);
   if(kind==='dance'){
    const ph1=((item.elapsed||0)/1.15)%1,ph2=(ph1+.5)%1;
    for(const ph of [ph1,ph2]){
     const rad=baseR*(1.12+ph*1.45);
     const op=((1-ph)*(dim?.22:.58)).toFixed(3);
     html+=`<circle cx="${p.x}" cy="${p.y}" r="${rad.toFixed(2)}" fill="none" stroke="${col}" stroke-width="${Math.max(.35,.75*(1-ph*.5)).toFixed(2)}" stroke-dasharray="1.8 1.2" opacity="${op}" pointer-events="none"/>`;
    }
   }else if(kind==='beat'||kind==='hit'){
    const raw=item.progress||0,eased=1-(1-raw)**3;
    const isBig=kind==='beat'||fx.strength!=='normal';
    const maxScale=isBig?3.55:2.15;
    const rad=baseR*(1.22+eased*maxScale);
    const op=Math.max(0,(1-eased)*(dim?.35:.95)).toFixed(3);
    const sw=Math.max(.45,(isBig?1.45:.9)*(1-eased*.6)).toFixed(2);
    if(isBig&&raw<.28){
     const flashOp=((1-raw/.28)*(dim?.12:.28)).toFixed(3);
     html+=`<circle cx="${p.x}" cy="${p.y}" r="${(baseR*(1.3+eased*1.4)).toFixed(2)}" fill="#f0b429" opacity="${flashOp}" pointer-events="none"/>`;
    }
    html+=`<circle cx="${p.x}" cy="${p.y}" r="${rad.toFixed(2)}" fill="none" stroke="${isBig?'#d89216':col}" stroke-width="${sw}" opacity="${op}" pointer-events="none"/>`;
    if(isBig){
     const rad2=baseR*(1.08+eased*2.25);
     const op2=Math.max(0,(1-eased)*(dim?.22:.72)).toFixed(3);
     html+=`<circle cx="${p.x}" cy="${p.y}" r="${rad2.toFixed(2)}" fill="none" stroke="#fff3c4" stroke-width="${Math.max(.35,.9*(1-eased*.5)).toFixed(2)}" opacity="${op2}" pointer-events="none"/>`;
    }
   }
  }
 }

 // A2. Rhythm-game approach circles (音游缩圈) in Walkthrough rehearsal view!
 if(rehearsal){
  const approachLead=1.4;
  const ringDrawnFor=new Set();
  for(const item of C.approachBeats(q,t,approachLead)){
   const fx=item.fx;
   const targets=(Array.isArray(fx.entityIds)&&fx.entityIds.length?fx.entityIds:q.castIds||[])
    .filter(id=>q.castIds.includes(id)||q.propIds.includes(id));
   const remFrac=1-item.progress; // 1 -> 0 as circle closes in
   const near=item.remaining<=.42;
   for(const id of targets){
    const p=stagePositionForChoreo(q,id,t);
    if(!p)continue;
    const dim=focusActor!==id;
    const targetRimR=baseR*1.16;
    if(!ringDrawnFor.has(id)){
     ringDrawnFor.add(id);
     html+=`<circle cx="${p.x}" cy="${p.y}" r="${targetRimR.toFixed(2)}" fill="none" stroke="${near?'#f2b224':'#c7912a'}" stroke-width="${dim?.32:.62}" stroke-dasharray="1.6 1.1" opacity="${dim?.22:(near?.95:.65)}" pointer-events="none"/>`;
    }
    const approachR=targetRimR+baseR*remFrac*2.95;
    const op=Math.min(1,(.28+item.progress*.72)*(dim?.22:1)).toFixed(3);
    const sw=(dim?.38:(near?1.25:.82)).toFixed(2);
    html+=`<circle cx="${p.x}" cy="${p.y}" r="${approachR.toFixed(2)}" fill="none" stroke="${near?'#f5b82e':'#d49b2c'}" stroke-width="${sw}" opacity="${op}" class="approach-ring" data-approach-actor="${esc(id)}" pointer-events="none"/>`;
   }
  }
 }

 // B. Partner interactions: spins, hugs, and hand-holding bridges
 const activeLinks=C.activePartnerLinks(q,t);
 const heldPairs=new Set();
 for(const link of activeLinks){
  const pA=stagePositionForChoreo(q,link.a,t),pB=stagePositionForChoreo(q,link.b,t);
  if(!pA||!pB)continue;
  const dim=rehearsal&&focusActor!==link.a&&focusActor!==link.b;
  const op=dim?.28:1;
  const sel=inspect.type==='choreo-link'&&inspect.id===link.id;
  const mx=(pA.x+pB.x)/2,my=(pA.y+pB.y)/2,dist=Math.hypot(pB.x-pA.x,pB.y-pA.y);

  if(link.type==='spin'){
   const pivot=link.pivot==='a'?pA:link.pivot==='b'?pB:{x:mx,y:my};
   const orbitR=link.pivot==='mid'?dist/2:dist;
   if(orbitR>.8){
    html+=`<g opacity="${(op*.85).toFixed(2)}" data-choreo-inspect="link:${esc(link.id)}" style="cursor:pointer">`+
     `<circle cx="${pivot.x}" cy="${pivot.y}" r="${orbitR.toFixed(2)}" fill="none" stroke="${sel?'#c7881f':'#9e7b3c'}" stroke-width="${sel?.8:.5}" stroke-dasharray="2.1 1.5"/>`+
     `<circle cx="${pivot.x}" cy="${pivot.y}" r="${Math.max(.9,2.8/visualScale).toFixed(2)}" fill="#d9a13b" stroke="#fff8e3" stroke-width=".35"/>`+
     `</g>`;
   }
  }
  if(link.type==='hug'){
   const angle=Math.atan2(pB.y-pA.y,pB.x-pA.x)*180/Math.PI;
   const rx=dist/2+baseR*1.42,ry=baseR*1.48;
   html+=`<g transform="translate(${mx} ${my}) rotate(${angle})" opacity="${op}" data-choreo-inspect="link:${esc(link.id)}" style="cursor:pointer">`+
    `<ellipse cx="0" cy="0" rx="${rx.toFixed(2)}" ry="${ry.toFixed(2)}" fill="#d9725d2b" stroke="${sel?'#c94c38':'#cc6b57'}" stroke-width="${sel?.9:.62}" stroke-dasharray="${sel?'':'2.4 1.2'}"/>`+
    `</g>`;
  }
  if(link.type==='hold'||link.type==='spin'){
   const key=[link.a,link.b].sort().join('|');
   if(!heldPairs.has(key)){
    heldPairs.add(key);
    const ux=dist>1e-4?(pB.x-pA.x)/dist:1,uy=dist>1e-4?(pB.y-pA.y)/dist:0;
    const nx=-uy*.7,ny=ux*.7;
    const claspR=Math.max(1.1,3.2/visualScale);
    html+=`<g opacity="${op}" data-choreo-inspect="link:${esc(link.id)}" style="cursor:pointer">`+
     `<line x1="${(pA.x+nx).toFixed(2)}" y1="${(pA.y+ny).toFixed(2)}" x2="${(pB.x+nx).toFixed(2)}" y2="${(pB.y+ny).toFixed(2)}" stroke="${sel?'#c98319':'#b7862e'}" stroke-width="${sel?.72:.52}" stroke-linecap="round"/>`+
     `<line x1="${(pA.x-nx).toFixed(2)}" y1="${(pA.y-ny).toFixed(2)}" x2="${(pB.x-nx).toFixed(2)}" y2="${(pB.y-ny).toFixed(2)}" stroke="#fff4d2" stroke-width=".36" stroke-linecap="round"/>`+
     `<circle cx="${(mx-ux*claspR*.55).toFixed(2)}" cy="${(my-uy*claspR*.55).toFixed(2)}" r="${claspR.toFixed(2)}" fill="#e4b34f" stroke="#5c3f11" stroke-width=".35"/>`+
     `<circle cx="${(mx+ux*claspR*.55).toFixed(2)}" cy="${(my+uy*claspR*.55).toFixed(2)}" r="${claspR.toFixed(2)}" fill="#fff2c8" stroke="#5c3f11" stroke-width=".35"/>`+
     `</g>`;
   }
  }
 }
 return html;
}

function choreoActorOverlayHTML(q,ent,p,r,visualScale,dim,isSelectedSingle){
 const t=choreoViewTime();
 const fs=C.facingState(q,ent.id,t);
 // Strict optionality: when facing has never been set for this actor, draw ZERO arrows.
 if(fs.angle===null)return '';
 const rad=fs.angle*Math.PI/180,cos=Math.cos(rad),sin=Math.sin(rad);
 const tipDist=r+Math.max(1.9,r*.58),baseDist=r*.78,halfW=r*.52;
 const tx=p.x+cos*tipDist,ty=p.y+sin*tipDist;
 const bx=p.x+cos*baseDist,by=p.y+sin*baseDist;
 const px=-sin*halfW,py=cos*halfW;
 const col=safeColor(ent.color);
 let html=`<g opacity="${dim?.38:1}" pointer-events="none">`+
  `<polygon points="${tx.toFixed(2)},${ty.toFixed(2)} ${(bx+px).toFixed(2)},${(by+py).toFixed(2)} ${(bx-px).toFixed(2)},${(by-py).toFixed(2)}" fill="${col}" stroke="#fffae8" stroke-width=".42" stroke-linejoin="round"/>`;
 // Show curved rotation arc during active turns
 if(fs.turning){
  const arcR=r+Math.max(1.8,4.6/visualScale);
  const startA=rad-fs.turning.dir*.95,endA=rad+fs.turning.dir*.25;
  const x1=p.x+Math.cos(startA)*arcR,y1=p.y+Math.sin(startA)*arcR;
  const x2=p.x+Math.cos(endA)*arcR,y2=p.y+Math.sin(endA)*arcR;
  const sweep=fs.turning.dir>0?1:0;
  html+=`<path d="M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${arcR.toFixed(2)} ${arcR.toFixed(2)} 0 0 ${sweep} ${x2.toFixed(2)} ${y2.toFixed(2)}" fill="none" stroke="#c88a24" stroke-width=".58" stroke-linecap="round" marker-end="url(#routeArrow)"/>`;
 }
 html+='</g>';
 // Direct draggable facing handle on stage when editing this single actor
 if(isSelectedSingle&&!rehearsal&&!playing){
  const hd=r+Math.max(5.5,14/visualScale),hr=Math.max(1.4,4.8/visualScale);
  const hx=p.x+cos*hd,hy=p.y+sin*hd;
  html+=`<g data-facing-handle="${esc(ent.id)}" role="button" tabindex="0" aria-label="${esc(tr('拖动调整面向方向'))}" class="facing-handle object-control" style="cursor:grab">`+
   `<line x1="${tx.toFixed(2)}" y1="${ty.toFixed(2)}" x2="${hx.toFixed(2)}" y2="${hy.toFixed(2)}" stroke="#a47c37" stroke-width=".38" stroke-dasharray="1 1" pointer-events="none"/>`+
   `<circle cx="${hx.toFixed(2)}" cy="${hy.toFixed(2)}" r="${(hr*2.1).toFixed(2)}" fill="transparent"/>`+
   `<circle cx="${hx.toFixed(2)}" cy="${hy.toFixed(2)}" r="${hr.toFixed(2)}" fill="#fff4d3" stroke="#8a6220" stroke-width=".5"/>`+
   `</g>`;
 }
 return html;
}

// =========================================================================
// 2. Partner Actions (Hold / Release / Hug / Spin) + Optional Facing Controls
// =========================================================================

function choreoPartnerBarHTML(){
 const pair=selectedPairIds();
 if(!pair)return '';
 const q=song(),t=choreoActionStart(),held=Boolean(activeHoldBetween(q,pair[0],pair[1],t));
 return `<span class="formation-sep" aria-hidden="true"></span>`+
  (held
   ? ui`<button data-action="choreo-release" class="choreo-partner-btn active">🔓 松手</button>`
   : ui`<button data-action="choreo-hold" class="choreo-partner-btn">🤝 牵手</button>`)+
  ui`<button data-action="choreo-hug" class="choreo-partner-btn">🫂 拥抱</button>`+
  ui`<button data-action="choreo-spin-dialog" class="choreo-partner-btn">🔄 转圈</button>`;
}

function actorChoreoInspectorHTML(en,e,initial){
 const q=song(),t=choreoViewTime(),curFacing=C.facing(q,en.id,t);
 const others=activeEntities().filter(x=>x.id!==en.id);
 const presets=facingPresetAngles().map(p=>{
  const active=curFacing!==null&&Math.abs(((curFacing-p.deg)%360+540)%360-180)<=14;
  return `<button type="button" data-action="choreo-face:${p.deg}" class="${active?'selected':''}">${esc(p.label)}</button>`;
 }).join('');
 const partnerOpt=others.length?`<select id="choreoFacePartner" aria-label="${esc(tr('面向搭档'))}"><option value="">${esc(tr('面向某位角色…'))}</option>${others.map(o=>`<option value="${esc(o.id)}">${esc(displayName(o))}</option>`).join('')}</select>`:'';
 const body=`<div class="choreo-inspector-group">`+
  `<div class="choreo-subhead"><span>${esc(tr('面向方向（可选）'))}</span><strong>${esc(curFacing===null?tr('不显示'):facingLabel(curFacing))}</strong></div>`+
  `<div class="choreo-preset-grid">${presets}</div>`+
  partnerOpt+
  (curFacing!==null
   ? ui`<div class="row wrap"><button type="button" data-action="choreo-spin-self:1">↻ 原地转一圈</button><button type="button" data-action="choreo-spin-self:-1">↺ 反向转一圈</button><button type="button" data-action="choreo-face-clear" class="danger">取消朝向</button></div><p class="context-tip">也可直接拖动舞台上的朝向小圆柄指向任意方向。</p>`
   : ui`<p class="context-tip">不设置时，播放画面不会显示朝向箭头。</p>`)+
  `</div>`+
  (!initial?(()=>{
   const activeDance=findMatchingDance(q,[en.id],choreoActionStart(),0,{allowAll:true});
   return `<div class="choreo-inspector-group"><div class="choreo-subhead"><span>${esc(tr('原地跳舞与卡点'))}</span><strong>${activeDance?esc(ui`${(activeDance.beats||[]).length} 个卡点`):''}</strong></div><div class="row wrap">`+
    (activeDance
     ? ui`<button type="button" data-action="choreo-add-hit">💥 加大涟漪卡点</button><button type="button" data-action="choreo-open-dance:${esc(activeDance.id)}">编辑这段舞</button>`
     : ui`<button type="button" data-action="choreo-add-dance">💃 加原地跳舞（小涟漪）</button><button type="button" data-action="choreo-add-hit">💥 直接打卡点（大涟漪）</button>`)+
    `</div><p class="context-tip">${esc(tr('小涟漪表示原地跳舞状态，大涟漪标出这段舞里要卡准的音乐点。'))}</p></div>`;
  })():'');
 const openAttr=curFacing!==null?' open':'';
 return `<details class="advanced-details inspector-fold" data-inspector-fold="actor-choreo"${openAttr}><summary>${esc(tr('面向与细节动作（可选）'))}</summary><div class="inspector-fold-body">${body}</div></details>`;
}

function setActorFacing(entityId,degOrNull,{live=false}={}){
 const q=song();if(!q||!canEdit())return;
 const apply=()=>{
  if(tool==='initial'&&!live){
   q.initialFacing||={};
   if(degOrNull===null){
    delete q.initialFacing[entityId];
    if(!Object.keys(q.initialFacing).length)delete q.initialFacing;
   }else q.initialFacing[entityId]=C.normalizeAngle(degOrNull);
   return;
  }
  const e=!live&&stagePhase!=='live'?selectedEvent():null;
  if(e){
   let m=e.cue.moves.find(x=>x.entityId===entityId);
   if(degOrNull===null){
    if(m)delete m.facing;
    // If earlier steps/initial still set a facing, add a clean clearFacing marker at step start
    const still=C.facing(q,entityId,C.cuePlaybackEnd(e));
    if(still!==null){
     if(q.initialFacing&&entityId in q.initialFacing&&!q.cues.some(c=>c.moves.some(x=>x.entityId===entityId&&C.finite(x.facing)))&&!(q.stageEffects||[]).some(f=>f.kind==='turn'&&(!f.entityIds?.length||f.entityIds.includes(entityId)))){
      delete q.initialFacing[entityId];
      if(!Object.keys(q.initialFacing).length)delete q.initialFacing;
     }else{
      ensureStageEffects(q).push({id:C.id('fx'),kind:'turn',start:e.start,end:e.start,entityIds:[entityId],clearFacing:true,label:tr('取消朝向')});
     }
    }
    return;
   }
   if(!m){
    const from=C.beforeCue(q,e.cue.id,entityId);
    if(from){C.setDestinations(q,e.cue.id,{[entityId]:from},linkNext);m=e.cue.moves.find(x=>x.entityId===entityId);}
   }
   if(m)m.facing=C.normalizeAngle(degOrNull);
   return;
  }
  // Live / timeline turn effect
  const at=choreoActionStart();
  if(degOrNull===null){
   ensureStageEffects(q).push({id:C.id('fx'),kind:'turn',start:at,end:at,entityIds:[entityId],clearFacing:true,label:tr('取消朝向')});
  }else{
   ensureStageEffects(q).push({id:C.id('fx'),kind:'turn',start:at,end:timeRound(at+.5),entityIds:[entityId],facing:C.normalizeAngle(degOrNull),turns:0,label:facingLabel(degOrNull)});
  }
 };
 mutate(apply,!live);
 if(live){renderStage();renderBottom();}
}

function addSelfTurn(entityId,turns=1){
 const q=song();if(!q||!canEdit())return;
 const start=choreoActionStart(),dur=Math.min(1.8,Math.max(.6,choreoActionDuration(1)));
 const existing=C.facing(q,entityId,start);
 const baseFacing=existing!==null?existing:audienceFacingAngle();
 mutate(()=>{
  ensureStageEffects(q).push({
   id:C.id('fx'),kind:'turn',start,end:timeRound(start+dur),
   entityIds:[entityId],facing:baseFacing,turns,
   label:turns>0?tr('顺时针转圈'):tr('逆时针转圈')
  });
 });
 toast(tr('已添加原地转身动作，可在时间轴上拖动微调。'));
}

function startPartnerHold(a,b,{live=false}={}){
 const q=song();if(!q||!canEdit()||!a||!b||a===b)return null;
 const start=choreoActionStart();
 if(activeHoldBetween(q,a,b,start)){
  if(!live)toast(tr('这两位角色当前已经处于牵手状态。'));
  return null;
 }
 const link={id:C.id('link'),type:'hold',a,b,start,end:null,notes:''};
 mutate(()=>ensurePartnerLinks(q).push(link),!live);
 if(live){renderStage();renderBottom();}
 toast(ui`已牵手：${displayName(entity(a))} & ${displayName(entity(b))}（拖动其中一人即可同步走路）。`);
 return link;
}

function releasePartnerHold(a,b,{live=false}={}){
 const q=song();if(!q||!canEdit()||!a||!b)return false;
 const at=choreoActionStart();
 const hold=activeHoldBetween(q,a,b,at);
 if(!hold){if(!live)toast(tr('这两位角色当前没有牵手。'));return false;}
 mutate(()=>{
  if(at<=hold.start+.05)q.partnerLinks=q.partnerLinks.filter(l=>l.id!==hold.id);
  else hold.end=at;
 },!live);
 if(live){renderStage();renderBottom();}
 toast(ui`已于 ${fmt(at)} 松手，之后可分开行动。`);
 return true;
}

function addPartnerHug(a,b,{duration,live=false}={}){
 const q=song();if(!q||!canEdit()||!a||!b||a===b)return null;
 const start=choreoActionStart(),dur=C.finite(duration)&&duration>0?duration:choreoActionDuration(2.8);
 const link={id:C.id('link'),type:'hug',a,b,start,end:timeRound(start+dur),notes:''};
 mutate(()=>ensurePartnerLinks(q).push(link),!live);
 if(live){renderStage();renderBottom();}
 toast(ui`已添加拥抱动作（${fmt(start)} → ${fmt(link.end)}）。`);
 return link;
}

function addPartnerSpin(a,b,{pivot='mid',turns=1,duration,keepHold=true,live=false}={}){
 const q=song();if(!q||!canEdit()||!a||!b||a===b)return null;
 const start=choreoActionStart(),dur=C.finite(duration)&&duration>0?duration:choreoActionDuration(3);
 const end=timeRound(start+dur);
 const link={id:C.id('link'),type:'spin',a,b,start,end,pivot,turns,notes:''};
 mutate(()=>{
  const list=ensurePartnerLinks(q);
  list.push(link);
  if(keepHold&&!activeHoldBetween(q,a,b,start)){
   list.push({id:C.id('link'),type:'hold',a,b,start,end,notes:''});
  }
 },!live);
 if(live){renderStage();renderBottom();}
 toast(ui`已添加牵手转圈（${fmt(start)} → ${fmt(end)}）。`);
 return link;
}

function openSpinDialog(a,b){
 const nameA=displayName(entity(a)),nameB=displayName(entity(b)),dur=choreoActionDuration(3);
 modal(tr('牵手转圈'),ui`<form id="choreoSpinForm" class="stack">
  <label class="field"><span>转圈圆心</span><select id="spinPivot">
   <option value="mid">以两人中点为圆心（对转）</option>
   <option value="a">以 ${esc(nameA)} 为圆心</option>
   <option value="b">以 ${esc(nameB)} 为圆心</option>
  </select></label>
  <div class="two">
   <label class="field"><span>转几圈</span><select id="spinTurns">
    <option value="0.5">半圈 (180°)</option>
    <option value="1" selected>1 圈 (360°)</option>
    <option value="1.5">1.5 圈 (540°)</option>
    <option value="2">2 圈 (720°)</option>
   </select></label>
   <label class="field"><span>方向</span><select id="spinDir">
    <option value="1">顺时针 ↻</option>
    <option value="-1">逆时针 ↺</option>
   </select></label>
  </div>
  <label class="field"><span>转圈用时（秒）</span><input id="spinDuration" type="number" min="0.4" step="0.2" value="${dur}"></label>
  <label class="smallcheck"><input id="spinKeepHold" type="checkbox" checked>转圈期间自动保持牵手</label>
  <div class="dialogactions"><button type="button" id="spinCancel">取消</button><button type="submit" class="gold">添加转圈</button></div>
 </form>`);
 $('#spinCancel').onclick=closeModal;
 $('#choreoSpinForm').onsubmit=ev=>{
  ev.preventDefault();
  const pivot=$('#spinPivot').value;
  const turns=Number($('#spinTurns').value)*Number($('#spinDir').value);
  const duration=Math.max(.3,Number($('#spinDuration').value)||3);
  const keepHold=$('#spinKeepHold').checked;
  closeModal();
  addPartnerSpin(a,b,{pivot,turns,duration,keepHold});
 };
}

function sameEntitySet(a,b){
 const sa=[...(a||[])].sort().join(','),sb=[...(b||[])].sort().join(',');
 return sa===sb;
}
function findMatchingDance(q,targets,at,tolerance=0,{allowAll=false}={}){
 const list=(q?.stageEffects||[]).filter(f=>f&&f.kind==='dance');
 if(tapDanceId){
  const live=list.find(f=>f.id===tapDanceId);
  if(live)return live;
 }
 const matchesWho=f=>sameEntitySet(f.entityIds||[],targets)||(allowAll&&(!f.entityIds?.length||(targets.length===1&&f.entityIds.includes(targets[0]))));
 const direct=list.find(f=>{
  const end=C.finite(f.end)&&f.end>=f.start?f.end:f.start+4;
  return matchesWho(f)&&at>=f.start-.05&&at<=end+.05;
 });
 if(direct)return direct;
 if(tolerance>0){
  return list.filter(f=>{
   const end=C.finite(f.end)&&f.end>=f.start?f.end:f.start+4;
   return matchesWho(f)&&at>=f.start-.5&&at<=end+tolerance;
  }).at(-1)||null;
 }
 return null;
}
function insertSortedBeat(beats,at){
 const list=Array.isArray(beats)?[...beats]:[];
 if(!list.some(b=>Math.abs(b-at)<.08))list.push(at);
 list.sort((x,y)=>x-y);
 return list;
}
function addDanceState({entityIds,duration=4,live=false}={}){
 const q=song();if(!q||!canEdit())return null;
 const start=choreoActionStart();
 const targets=Array.isArray(entityIds)?entityIds:(selected.length?[...selected]:[]);
 const fx={id:C.id('fx'),kind:'dance',start,end:timeRound(start+duration),entityIds:targets,beats:[],label:tr('原地跳舞')};
 mutate(()=>ensureStageEffects(q).push(fx),!live);
 if(live){renderStage();renderBottom();}
 return fx;
}
function addDanceBeat({entityIds,at,live=false}={}){
 const q=song();if(!q||!canEdit())return null;
 const beatAt=C.finite(at)?Math.max(0,timeRound(at)):choreoActionStart();
 const targets=Array.isArray(entityIds)?entityIds:(selected.length?[...selected]:[]);
 const existing=findMatchingDance(q,targets,beatAt,live?2.6:0,{allowAll:!live});
 let targetFx=existing;
 mutate(()=>{
  if(targetFx){
   targetFx.beats=insertSortedBeat(targetFx.beats,beatAt);
   if(beatAt<targetFx.start)targetFx.start=beatAt;
   if(!C.finite(targetFx.end)||beatAt>targetFx.end-.2)targetFx.end=timeRound(beatAt+.8);
  }else{
   const start=Math.max(0,timeRound(beatAt-.2)),end=timeRound(beatAt+1.2);
   targetFx={id:C.id('fx'),kind:'dance',start,end,entityIds:targets,beats:[beatAt],label:tr('原地跳舞')};
   ensureStageEffects(q).push(targetFx);
  }
 },!live);
 if(live){renderStage();renderBottom();}
 return targetFx;
}

// =========================================================================
// 3. Live Music Tap-to-Edit Mode (🎹 听歌快编)
// =========================================================================

function stopLiveTapDance(){
 if(!tapDanceId)return;
 const fx=(song()?.stageEffects||[]).find(f=>f.id===tapDanceId);
 if(fx){fx.end=Math.max(timeRound(fx.start+.4),timeRound(current));changed();}
 tapDanceId=null;
 renderTapEditBar();renderBottom();
}

function toggleTapEditMode(force){
 if(rehearsal||singing||songVideoOpen||reminderOpen){tapEditMode=false;stopLiveTapDance();renderTapEditBar();return;}
 const next=typeof force==='boolean'?force:!tapEditMode;
 if(!next)stopLiveTapDance();
 else tapEditCount=0;
 tapEditMode=next;
 if(tapEditMode&&bottomTab!=='timeline')bottomTab='timeline';
 renderTapEditBar();renderBottom();
 if(tapEditMode)toast(tr('已开启听歌快编：先按 D 开始原地跳舞（小涟漪），跳的时候随音乐按 B 打具体卡点（大涟漪），再按 D 结束；也可随时在时间轴精修。'));
}

function tapTargetLabel(){
 if(!selected.length)return tr('全体演员');
 if(selected.length<=2)return selected.map(id=>displayName(entity(id))).join(' + ');
 return ui`${selected.length} 位已选角色`;
}

function renderTapEditBar(){
 const btn=$('#tapEditToggle'),bar=$('#tapEditBar');
 const allowed=!rehearsal&&!singing&&!songVideoOpen&&!reminderOpen;
 if(!allowed&&tapEditMode){tapEditMode=false;stopLiveTapDance();}
 if(btn){
  btn.classList.toggle('hidden',!allowed);
  btn.classList.toggle('selected',tapEditMode);
  btn.setAttribute('aria-pressed',String(tapEditMode));
 }
 if(!bar)return;
 bar.classList.toggle('hidden',!tapEditMode||!allowed);
 if(!tapEditMode||!allowed){if(bar.innerHTML)bar.innerHTML='';return;}
 const pair=selectedPairIds(),held=pair&&Boolean(activeHoldBetween(song(),pair[0],pair[1],current));
 const liveDance=tapDanceId?(song()?.stageEffects||[]).find(f=>f.id===tapDanceId):null;
 const liveBeats=liveDance?.beats?.length||0;
 bar.innerHTML=ui`<div class="tap-edit-meta"><strong>🎹 听歌快编</strong><span class="tap-target">对象：${esc(tapTargetLabel())}</span>${tapEditCount?`<span class="tap-count">${ui`已记 ${tapEditCount} 处`}</span>`:''}</div>`+
  `<div class="tap-edit-pads">`+
  `<div class="tap-dance-group">`+
  ui`<button type="button" data-action="choreo-tap-dance" class="tap-pad ${tapDanceId?'recording':''}" title="小涟漪表示正在原地跳舞"><kbd>D</kbd><span>${tapDanceId?tr('■ 结束跳舞'):tr('💃 原地跳舞')}</span></button>`+
  ui`<button type="button" data-action="choreo-tap-hit" class="tap-pad gold-pad" title="大涟漪标出这段舞里要卡的音乐点"><kbd>B</kbd><span>${liveBeats?ui`💥 卡点 (${liveBeats})`:tr('💥 卡点大涟漪')}</span></button>`+
  `</div>`+
  ui`<button type="button" data-action="choreo-tap-turn" class="tap-pad"><kbd>T</kbd><span>🧭 转身</span></button>`+
  ui`<button type="button" data-action="choreo-tap-hold" class="tap-pad" ${pair?'':'disabled'} title="选中 2 位角色后可用"><kbd>H</kbd><span>${held?tr('🔓 松手'):tr('🤝 牵手')}</span></button>`+
  ui`<button type="button" data-action="choreo-tap-hug" class="tap-pad" ${pair?'':'disabled'} title="选中 2 位角色后可用"><kbd>G</kbd><span>🫂 拥抱</span></button>`+
  ui`<button type="button" data-action="choreo-tap-spin" class="tap-pad" ${pair?'':'disabled'} title="选中 2 位角色后可用"><kbd>R</kbd><span>🔄 转圈</span></button>`+
  ui`<button type="button" data-action="choreo-tap-step" class="tap-pad"><kbd>M</kbd><span>＋ 走台步</span></button>`+
  ui`<button type="button" data-action="choreo-tap-toggle" class="tap-done">完成</button>`+
  `</div>`;
}

function tapStepLive(){
 const q=song();if(!q||!canEdit())return;
 const at=Math.max(0,timeRound(current));
 const cue={id:C.id('cue'),title:ui`卡点步骤 ${fmt(at)}`,at,duration:4,stopAfter:false,notes:'',moves:[]};
 mutate(()=>insertTimedCue(q,cue),false);
 selectedCue=cue.id;tapEditCount++;
 renderStage();renderBottom();renderTapEditBar();
}

function handleTapEditKey(e,typing,cmd){
 if(!tapEditMode||rehearsal||singing||songVideoOpen||reminderOpen||typing||cmd||$('#dialog').open||e.repeat)return false;
 const map={b:'choreo-tap-hit',d:'choreo-tap-dance',t:'choreo-tap-turn',h:'choreo-tap-hold',g:'choreo-tap-hug',r:'choreo-tap-spin',m:'choreo-tap-step'};
 const act=map[e.key.toLowerCase()];
 if(!act)return false;
 e.preventDefault();
 void choreoAction(act);
 return true;
}

// =========================================================================
// 3B. Rehearsal Rhythm-Game Beat Runway HUD (排练视图音游卡点提前预告)
// =========================================================================

const REHEARSAL_BEAT_WINDOW=3.0;
function rehearsalBeatRunwayNotesHTML(beats,t){
 const hitX=18,spanW=80;
 let html='';
 for(const b of beats){
  const dt=b.time-t;
  if(dt<-.32||dt>REHEARSAL_BEAT_WINDOW)continue;
  const pct=hitX+(dt/REHEARSAL_BEAT_WINDOW)*spanW;
  const isHit=dt<=.08&&dt>=-.26;
  const isNear=dt>.08&&dt<=.55;
  const op=dt<0?Math.max(0,1+dt/.32):dt>REHEARSAL_BEAT_WINDOW-.35?Math.max(0,(REHEARSAL_BEAT_WINDOW-dt)/.35):1;
  html+=`<span class="beat-note${isHit?' hit':isNear?' near':''}" style="left:${pct.toFixed(2)}%;opacity:${op.toFixed(2)}" aria-hidden="true"></span>`;
 }
 return html;
}
function rehearsalBeatSummaryState(q,actorId,beats,t){
 const activeDance=(q.stageEffects||[]).some(f=>{
  if(!f||f.kind!=='dance')return false;
  if(Array.isArray(f.entityIds)&&f.entityIds.length&&!f.entityIds.includes(actorId))return false;
  const end=C.finite(f.end)&&f.end>=f.start?f.end:f.start+4;
  return t>=f.start-.05&&t<=end+.05;
 });
 const hitting=beats.find(b=>b.time-t<=.08&&t-b.time<=.26);
 const upcoming=beats.find(b=>b.time>t+.02);
 const rem=upcoming?upcoming.time-t:null;
 let status,timer,stateCls='';
 if(hitting){
  status=tr('💥 卡点！');timer=tr('踩拍！');stateCls='hit-now';
 }else if(rem!==null&&rem<=1.4){
  status=tr('准备卡点');timer=rem.toFixed(1)+tr(' 秒');stateCls='near';
 }else if(activeDance){
  status=tr('💃 原地跳舞中');timer=rem!==null?rem.toFixed(1)+tr(' 秒'):'—';stateCls='dancing';
 }else if(rem!==null){
  status=tr('下一个卡点');timer=rem.toFixed(1)+tr(' 秒');
 }else{
  status=tr('本曲后续无卡点');timer='—';
 }
 return {status,timer,stateCls};
}
function rehearsalBeatHUDHTML(q,actorId,t){
 const beats=C.actorBeats(q,actorId);
 if(!beats.length)return '';
 const {status,timer,stateCls}=rehearsalBeatSummaryState(q,actorId,beats,t);
 const notes=rehearsalBeatRunwayNotesHTML(beats,t);
 return `<div id="rehearsalBeatCard" class="rehearsal-beat-card ${stateCls}" aria-live="off">`+
  `<div class="rehearsal-beat-head"><span id="rehearsalBeatStatus" class="rehearsal-beat-status">${esc(status)}</span><strong id="rehearsalBeatTimer" class="rehearsal-beat-timer">${esc(timer)}</strong></div>`+
  `<div id="rehearsalBeatRunway" class="rehearsal-beat-runway" aria-label="${esc(tr('音游节拍预告轨'))}">`+
   `<span class="beat-tick" style="left:44.67%"></span><span class="beat-tick" style="left:71.33%"></span>`+
   `<span class="beat-judge-line" aria-hidden="true"><span class="beat-judge-target"></span></span>`+
   `<div id="rehearsalBeatNotes" class="rehearsal-beat-notes">${notes}</div>`+
  `</div>`+
  `<div class="rehearsal-beat-foot"><span>${esc(tr('判定线'))}</span><span>${esc(tr('提前 3 秒预告 · 缩圈撞边即卡点'))}</span></div>`+
 `</div>`;
}
function updateRehearsalBeatHUD(){
 const q=song(),beats=rehearsal&&q?C.actorBeats(q,focusActor):[];
 const strip=$('#stageBeatStrip');
 if(!rehearsal||!beats.length){
  if(strip)strip.classList.add('hidden');
  return;
 }
 const {status,timer,stateCls}=rehearsalBeatSummaryState(q,focusActor,beats,current);
 const notesHTML=rehearsalBeatRunwayNotesHTML(beats,current);
 const card=$('#rehearsalBeatCard');
 if(card){
  card.classList.remove('dancing','near','hit-now');
  if(stateCls)card.classList.add(stateCls);
  const st=$('#rehearsalBeatStatus'),tm=$('#rehearsalBeatTimer'),nt=$('#rehearsalBeatNotes');
  if(st&&st.textContent!==status)st.textContent=status;
  if(tm&&tm.textContent!==timer)tm.textContent=timer;
  if(nt)nt.innerHTML=notesHTML;
 }
 if(strip){
  strip.classList.remove('hidden','dancing','near','hit-now');
  if(stateCls)strip.classList.add(stateCls);
  let st=$('#stageBeatStatus'),tm=$('#stageBeatTimer'),nt=$('#stageBeatNotes');
  if(!strip.innerHTML||!st||!nt){
   strip.innerHTML=`<div class="stage-beat-meta"><span id="stageBeatStatus" class="rehearsal-beat-status"></span><strong id="stageBeatTimer" class="rehearsal-beat-timer"></strong></div>`+
    `<div class="rehearsal-beat-runway stage-beat-runway" aria-label="${esc(tr('音游节拍预告轨'))}">`+
     `<span class="beat-tick" style="left:44.67%"></span><span class="beat-tick" style="left:71.33%"></span>`+
     `<span class="beat-judge-line" aria-hidden="true"><span class="beat-judge-target"></span></span>`+
     `<div id="stageBeatNotes" class="rehearsal-beat-notes"></div>`+
    `</div>`;
   st=$('#stageBeatStatus');tm=$('#stageBeatTimer');nt=$('#stageBeatNotes');
  }
  if(st&&st.textContent!==status)st.textContent=status;
  if(tm&&tm.textContent!==timer)tm.textContent=timer;
  if(nt)nt.innerHTML=notesHTML;
 }
}

// =========================================================================
// 4. Timeline Polish Lane + Choreo Inspector (精修)
// =========================================================================

function choreoLinkSummary(l,forEntityId=null){
 const a=entity(l.a)?.label||l.a,b=entity(l.b)?.label||l.b;
 const turns=Math.abs(l.turns??1);
 if(forEntityId&&(l.a===forEntityId||l.b===forEntityId)){
  const other=l.a===forEntityId?b:a;
  if(l.type==='hold')return ui`🤝 ${other}`;
  if(l.type==='hug')return ui`🫂 ${other}`;
  return ui`🔄 ${other} ${turns}圈`;
 }
 if(l.type==='hold')return ui`🤝 ${a}+${b}`;
 if(l.type==='hug')return ui`🫂 ${a}+${b}`;
 return ui`🔄 ${a}+${b} ${turns}圈`;
}
function choreoFxSummary(f,forEntityId=null){
 const isAll=!Array.isArray(f.entityIds)||!f.entityIds.length;
 if(forEntityId){
  if(f.kind==='hit')return (f.strength==='big'?'💥':'✦')+(isAll?' '+tr('全员'):'');
  if(f.kind==='dance'){
   const n=Array.isArray(f.beats)?f.beats.length:0;
   if(isAll)return n?ui`💃 全员 · ${n}卡点`:tr('💃 全员跳舞');
   return n?ui`💃 ${n}卡点`:tr('💃 原地跳舞');
  }
  return isAll?tr('🧭 全员转身'):(f.clearFacing?tr('🧭 取消朝向'):tr('🧭 转身'));
 }
 const who=!isAll?(f.entityIds.length===1?(entity(f.entityIds[0])?.label||f.entityIds[0]):ui`${f.entityIds.length}人`):tr('全员');
 if(f.kind==='hit')return (f.strength==='big'?'💥 ':'✦ ')+who;
 if(f.kind==='dance'){
  const n=Array.isArray(f.beats)?f.beats.length:0;
  return n?ui`💃 ${who} · ${n}卡点`:'💃 '+who;
 }
 return '🧭 '+who;
}

function choreoActorLaneClips(q,entityId,pixelsPerSecond,moveSpans=[]){
 const isCast=Array.isArray(q.castIds)&&q.castIds.includes(entityId);
 const links=(Array.isArray(q.partnerLinks)?q.partnerLinks:[]).filter(l=>l.a===entityId||l.b===entityId);
 const fxs=(Array.isArray(q.stageEffects)?q.stageEffects:[]).filter(f=>{
  const hasIds=Array.isArray(f.entityIds)&&f.entityIds.length>0;
  return hasIds?f.entityIds.includes(entityId):isCast;
 });
 const songEnd=Math.max(time(),current+2);
 const minVisualSec=30/Math.max(1,pixelsPerSecond);
 const pad=4/Math.max(1,pixelsPerSecond);
 const propItems=isCast&&typeof propActorLaneItems==='function'?propActorLaneItems(q,entityId,pixelsPerSecond,songEnd,minVisualSec):[];
 if(!links.length&&!fxs.length&&!propItems.length)return {html:'',minHeight:0};
 const items=[...propItems];
 for(const l of links){
  const end=l.end!=null?l.end:songEnd;
  items.push({kind:'link',obj:l,start:l.start,end:Math.max(l.start+minVisualSec,end)});
 }
 for(const f of fxs){
  const end=f.kind==='hit'?f.start+minVisualSec:Math.max(f.start+minVisualSec,C.finite(f.end)&&f.end>=f.start?f.end:f.start+(f.kind==='turn'?.5:4));
  items.push({kind:'fx',obj:f,start:f.start,end});
 }
 items.sort((a,b)=>a.start-b.start||(b.end-b.start)-(a.end-a.start));
 // Row 0 starts with this actor's walk clips so non-overlapping actions sit inline on Row 0,
 // while simultaneous actions (e.g. holding hands while walking) stack cleanly underneath!
 const rows=[moveSpans.map(s=>[s.start,s.end+pad])];
 for(const it of items){
  let r=rows.findIndex(intervals=>intervals.every(([a,b])=>b<=it.start+1e-4||a>=it.end+pad-1e-4));
  if(r<0){r=rows.length;rows.push([]);}
  it.row=r;
  rows[r].push([it.start,it.end+pad]);
 }
 const rowH=30,minHeight=rows.length>1?(rows.length*rowH+6):0;
 let bars='';
 for(const it of items){
  const top=4+it.row*rowH;
  if(it.kind==='prop'&&typeof propTimelineClipHTML==='function'){
   bars+=propTimelineClipHTML(it,top,pixelsPerSecond,entityId);
  }else if(it.kind==='link'){
   const l=it.obj,end=l.end!=null?l.end:songEnd,dur=Math.max(.4,end-l.start);
   const active=inspect.type==='choreo-link'&&inspect.id===l.id;
   const cls=l.type==='hug'?'choreo-hug':l.type==='spin'?'choreo-spin':'choreo-hold';
   const caption=choreoLinkSummary(l,entityId);
   bars+=`<div class="cuebar choreo-clip ${cls} ${active?'active':''}" data-choreo-bar="link" data-choreo-id="${esc(l.id)}" data-choreo-actor="${esc(entityId)}" role="button" tabindex="0" title="${esc(choreoLinkSummary(l))} · ${fmt(l.start)}–${l.end!=null?fmt(l.end):tr('持续到松手')}" style="top:${top}px;height:26px;left:${l.start*pixelsPerSecond}px;width:${Math.max(22,dur*pixelsPerSecond)}px">`+
    `<span class="clip-edge left-edge" data-choreo-edge="left"></span><span class="clip-caption">${esc(caption)}</span>`+
    (l.end!=null?`<span class="clip-edge right-edge" data-choreo-edge="right"></span>`:'')+`</div>`;
  }else{
   const f=it.obj,active=inspect.type==='choreo-fx'&&inspect.id===f.id;
   const caption=choreoFxSummary(f,entityId);
   if(f.kind==='hit'){
    const isBig=f.strength!=='normal';
    bars+=`<div class="choreo-hit-pin ${isBig?'big':''} ${active?'active':''}" data-choreo-bar="fx" data-choreo-id="${esc(f.id)}" data-choreo-actor="${esc(entityId)}" role="button" tabindex="0" title="${esc(choreoFxSummary(f))} · ${fmt(f.start)}" style="top:${top}px;left:${f.start*pixelsPerSecond}px"><span>${isBig?'💥':'✦'}</span></div>`;
   }else{
    const end=C.finite(f.end)&&f.end>=f.start?f.end:f.start+(f.kind==='turn'?.5:4);
    const dur=Math.max(.35,end-f.start);
    const cls=f.kind==='dance'?'choreo-dance':'choreo-turn';
    const beatDots=f.kind==='dance'&&Array.isArray(f.beats)?f.beats.map((bt,bi)=>{
     const px=Math.max(4,(bt-f.start)*pixelsPerSecond);
     return `<span class="choreo-beat-dot" data-choreo-beat="${esc(f.id)}:${bi}" title="${esc(ui`大涟漪卡点 · ${fmt(bt)}（左右拖动微调）`)}" style="left:${px.toFixed(1)}px"></span>`;
    }).join(''):'';
    bars+=`<div class="cuebar choreo-clip ${cls} ${active?'active':''}" data-choreo-bar="fx" data-choreo-id="${esc(f.id)}" data-choreo-actor="${esc(entityId)}" role="button" tabindex="0" title="${esc(choreoFxSummary(f))} · ${fmt(f.start)}–${fmt(end)}" style="top:${top}px;height:26px;left:${f.start*pixelsPerSecond}px;width:${Math.max(20,dur*pixelsPerSecond)}px">`+
     `<span class="clip-edge left-edge" data-choreo-edge="left"></span><span class="clip-caption">${esc(caption)}</span>${beatDots}<span class="clip-edge right-edge" data-choreo-edge="right"></span></div>`;
   }
  }
 }
 return {html:bars,minHeight};
}

function renderChoreoInspector(){
 const q=song();if(!q)return false;
 if(inspect.type==='choreo-link'){
  const l=(q.partnerLinks||[]).find(x=>x.id===inspect.id);
  if(!l)return false;
  const nameA=displayName(entity(l.a)),nameB=displayName(entity(l.b));
  const title={hold:tr('牵手状态'),hug:tr('双人拥抱'),spin:tr('牵手转圈')}[l.type]||tr('双人动作');
  $('#inspectorTitle').textContent=title;
  const spinFields=l.type==='spin'?ui`
   <label class="field"><span>转圈圆心</span><select data-choreo-field="pivot">
    <option value="mid" ${l.pivot==='mid'||!l.pivot?'selected':''}>两人中点</option>
    <option value="a" ${l.pivot==='a'?'selected':''}>${esc(nameA)}</option>
    <option value="b" ${l.pivot==='b'?'selected':''}>${esc(nameB)}</option>
   </select></label>
   <label class="field"><span>圈数（正数顺时针，负数逆时针）</span><input type="number" step="0.5" min="-10" max="10" data-choreo-field="turns" value="${l.turns??1}"></label>`:'';
  paintInspector(ui`<div class="human-inspector-title"><h2>${esc(title)}</h2><p>${esc(nameA)} & ${esc(nameB)}</p></div>
   <div class="two">
    <label class="field"><span>开始秒数</span><input type="number" min="0" step="0.1" data-choreo-field="start" value="${l.start}"></label>
    <label class="field"><span>结束秒数（留空=持续）</span><input type="number" min="0" step="0.1" data-choreo-field="end" value="${l.end??''}"></label>
   </div>
   ${spinFields}
   <div class="row wrap"><button type="button" data-action="choreo-jump-item">跳到这里预览</button><button type="button" class="danger" data-action="choreo-delete-item">删除这个动作</button></div>`);
  return true;
 }
 if(inspect.type==='choreo-fx'){
  const f=(q.stageEffects||[]).find(x=>x.id===inspect.id);
  if(!f)return false;
  const title={hit:tr('音乐卡点涟漪'),dance:tr('原地跳舞与卡点'),turn:tr('转身 / 朝向变化')}[f.kind]||tr('细节动作');
  $('#inspectorTitle').textContent=title;
  const timeFields=f.kind==='hit'
   ? ui`<label class="field"><span>卡点时间（秒）</span><input type="number" min="0" step="0.1" data-choreo-field="start" value="${f.start}"></label>
        <label class="field"><span>涟漪强度</span><select data-choreo-field="strength"><option value="big" ${f.strength!=='normal'?'selected':''}>大涟漪（重要音乐卡点）</option><option value="normal" ${f.strength==='normal'?'selected':''}>轻涟漪</option></select></label>`
   : ui`<div class="two">
         <label class="field"><span>开始秒数</span><input type="number" min="0" step="0.1" data-choreo-field="start" value="${f.start}"></label>
         <label class="field"><span>结束秒数</span><input type="number" min="0" step="0.1" data-choreo-field="end" value="${f.end??timeRound(f.start+(f.kind==='turn'?.5:4))}"></label>
        </div>`;
  const danceBeats=f.kind==='dance'?(()=>{
   const beats=Array.isArray(f.beats)?f.beats:[];
   const rows=beats.map((bt,i)=>ui`<div class="choreo-beat-row"><span class="choreo-beat-icon" aria-hidden="true">💥</span><input type="number" min="0" step="0.1" data-choreo-beat-input="${i}" aria-label="第 ${i+1} 个卡点秒数" value="${bt}"><button type="button" class="tiny" data-action="choreo-beat-jump:${i}" title="跳到这个卡点">▷</button><button type="button" class="tiny danger" data-action="choreo-beat-del:${i}" aria-label="删除这个卡点">×</button></div>`).join('');
   return ui`<div class="choreo-beats-section"><div class="choreo-subhead"><span>大涟漪卡点 · ${beats.length}</span><button type="button" class="tiny" data-action="choreo-beat-add">＋ 在当前时间加卡点</button></div><p class="context-tip">小涟漪表示原地跳舞状态，大涟漪标出这段舞里要卡准的音乐点。也可以在时间轴上直接拖动条里的金色菱形点微调。</p><div class="choreo-beats-list">${rows||tr('<p class="muted" style="margin:2px 0;font-size:11.5px">还没有卡点；点上方按钮或在听歌快编里按 B 即可标记。</p>')}</div></div>`;
  })():'';
  const turnFields=f.kind==='turn'?ui`
   <label class="smallcheck"><input type="checkbox" data-choreo-field="clearFacing" ${f.clearFacing?'checked':''}>取消朝向箭头</label>
   ${!f.clearFacing?`<div class="two"><label class="field"><span>${esc(tr('目标朝向角度'))}</span><input type="number" step="15" data-choreo-field="facing" value="${f.facing??audienceFacingAngle()}"></label><label class="field"><span>${esc(tr('额外整圈数'))}</span><input type="number" step="1" min="-5" max="5" data-choreo-field="turns" value="${f.turns??0}"></label></div>`:''}`:'';
  const people=ui`<div class="field"><span>生效角色（都不选 = 全体演员）</span><div class="people-checks">${q.castIds.map(id=>`<label><input type="checkbox" data-choreo-entity="${esc(id)}" ${(f.entityIds||[]).includes(id)?'checked':''}>${esc(displayName(entity(id)))}</label>`).join('')}</div></div>`;
  paintInspector(ui`<div class="human-inspector-title"><h2>${esc(title)}</h2><p>${fmt(f.start)}${f.end!=null?' → '+fmt(f.end):''}</p></div>
   ${timeFields}${danceBeats}${turnFields}${people}
   <div class="row wrap"><button type="button" data-action="choreo-jump-item">跳到这里预览</button><button type="button" class="danger" data-action="choreo-delete-item">删除这个动作</button></div>`);
  return true;
 }
 return false;
}

function choreoTimelinePointerDown(ev,bar){
 const beatEl=ev.target.closest?.('[data-choreo-beat]');
 const kind=bar.dataset.choreoBar,id=bar.dataset.choreoId,q=song();
 const list=kind==='link'?(q.partnerLinks||[]):(q.stageEffects||[]);
 const item=list.find(x=>x.id===id);
 if(!item)return false;
 ev.preventDefault();
 if(rehearsal){
  pause();
  const actorId=bar.dataset.choreoActor;
  if(actorId&&q.castIds.includes(actorId))focusActor=actorId;
  const bt=beatEl?item.beats?.[+beatEl.dataset.choreoBeat.split(':')[1]]:null;
  seek(C.finite(bt)?bt:item.start);
  renderAll();
  return true;
 }
 pause();
 inspect={type:kind==='link'?'choreo-link':'choreo-fx',id};
 const viewport=$('#bottomContent'),metrics=timelineMetrics(),origin=ev.clientX,initialScroll=viewport.scrollLeft;
 const beatIdx=beatEl?+beatEl.dataset.choreoBeat.split(':')[1]:-1;
 const edge=beatIdx>=0?null:(ev.target.closest?.('[data-choreo-edge]')?.dataset.choreoEdge||null);
 const origStart=item.start,origEnd=item.end,origBeats=Array.isArray(item.beats)?[...item.beats]:null;
 let started=false;
 renderAll();
 const onMove=event=>{
  if(!started&&Math.abs(event.clientX-origin)<3)return;
  if(!started){snapshot();started=true;}
  const delta=(event.clientX-origin+viewport.scrollLeft-initialScroll)/metrics.pixelsPerSecond;
  if(beatIdx>=0&&origBeats&&C.finite(origBeats[beatIdx])){
   const nextBt=Math.max(0,timeRound(origBeats[beatIdx]+delta));
   item.beats[beatIdx]=nextBt;
   if(nextBt<item.start)item.start=nextBt;
   if(item.end!=null&&nextBt>item.end)item.end=nextBt;
  }else if(edge==='left'){
   const maxStart=origEnd!=null?Math.max(0,origEnd-.2):86400;
   item.start=Math.max(0,Math.min(maxStart,timeRound(origStart+delta)));
  }else if(edge==='right'&&origEnd!=null){
   item.end=Math.max(timeRound(item.start+.2),timeRound(origEnd+delta));
  }else{
   const nextStart=Math.max(0,timeRound(origStart+delta));
   const shift=nextStart-origStart;
   item.start=nextStart;
   if(origEnd!=null)item.end=Math.max(nextStart,timeRound(origEnd+shift));
   if(origBeats)item.beats=origBeats.map(b=>Math.max(0,timeRound(b+shift)));
  }
  changed();renderTimeline();renderInspector();renderStage();updateTransport();
 };
 const finish=()=>{
  document.removeEventListener('pointermove',onMove);
  document.removeEventListener('pointerup',finish);
  document.removeEventListener('pointercancel',finish);
  if(started){
   if(beatIdx>=0&&Array.isArray(item.beats))item.beats.sort((x,y)=>x-y);
   renderAll();
  }
 };
 document.addEventListener('pointermove',onMove);
 document.addEventListener('pointerup',finish,{once:true});
 document.addEventListener('pointercancel',finish,{once:true});
 return true;
}

// =========================================================================
// 5. Action Dispatcher & Form Listeners
// =========================================================================

async function choreoAction(a){
 if(!a.startsWith('choreo-'))return false;
 const q=song();
 if(a==='choreo-tap-toggle'){toggleTapEditMode();return true;}
 if(!canEdit())return true;

 if(a==='choreo-hold'||a==='choreo-tap-hold'){
  const pair=selectedPairIds();if(!pair){toast(tr('请先在舞台上同时选中 2 位角色。'));return true;}
  const live=a==='choreo-tap-hold';
  if(live&&activeHoldBetween(q,pair[0],pair[1],current))releasePartnerHold(pair[0],pair[1],{live:true});
  else startPartnerHold(pair[0],pair[1],{live});
  if(live){tapEditCount++;renderTapEditBar();}
  return true;
 }
 if(a==='choreo-release'){
  const pair=selectedPairIds();if(pair)releasePartnerHold(pair[0],pair[1]);
  return true;
 }
 if(a==='choreo-hug'||a==='choreo-tap-hug'){
  const pair=selectedPairIds();if(!pair){toast(tr('请先在舞台上同时选中 2 位角色。'));return true;}
  const live=a==='choreo-tap-hug';
  addPartnerHug(pair[0],pair[1],{live});
  if(live){tapEditCount++;renderTapEditBar();}
  return true;
 }
 if(a==='choreo-spin-dialog'){
  const pair=selectedPairIds();if(!pair){toast(tr('请先在舞台上同时选中 2 位角色。'));return true;}
  openSpinDialog(pair[0],pair[1]);
  return true;
 }
 if(a==='choreo-tap-spin'){
  const pair=selectedPairIds();if(!pair){toast(tr('请先在舞台上同时选中 2 位角色。'));return true;}
  addPartnerSpin(pair[0],pair[1],{pivot:'mid',turns:1,duration:2.5,keepHold:true,live:true});
  tapEditCount++;renderTapEditBar();
  return true;
 }
 if(a==='choreo-add-hit'||a==='choreo-tap-hit'){
  const live=a==='choreo-tap-hit';
  addDanceBeat({live});
  if(live){tapEditCount++;renderTapEditBar();}
  else toast(tr('已记下大涟漪卡点，可在时间轴拖动金色菱形点微调。'));
  return true;
 }
 if(a==='choreo-add-dance'){
  addDanceState({duration:choreoActionDuration(4)});
  toast(tr('已添加原地跳舞（小涟漪），点进时间轴可随时加入大涟漪卡点。'));
  return true;
 }
 if(a.startsWith('choreo-open-dance:')){
  inspect={type:'choreo-fx',id:a.slice(18)};
  renderInspector();if(bottomTab==='timeline')renderTimeline();
  return true;
 }
 if(a==='choreo-beat-add'&&inspect.type==='choreo-fx'){
  const item=(q.stageEffects||[]).find(x=>x.id===inspect.id&&x.kind==='dance');
  if(item){
   const bt=Math.max(0,timeRound(current));
   mutate(()=>{
    item.beats=insertSortedBeat(item.beats,bt);
    if(bt<item.start)item.start=bt;
    if(!C.finite(item.end)||bt>item.end)item.end=timeRound(bt+.6);
   });
  }
  return true;
 }
 if(a.startsWith('choreo-beat-jump:')&&inspect.type==='choreo-fx'){
  const item=(q.stageEffects||[]).find(x=>x.id===inspect.id&&x.kind==='dance');
  const bt=item?.beats?.[+a.slice(17)];
  if(C.finite(bt)){pause();seek(bt);}
  return true;
 }
 if(a.startsWith('choreo-beat-del:')&&inspect.type==='choreo-fx'){
  const item=(q.stageEffects||[]).find(x=>x.id===inspect.id&&x.kind==='dance');
  const idx=+a.slice(16);
  if(item&&Array.isArray(item.beats)&&idx>=0&&idx<item.beats.length){
   mutate(()=>item.beats.splice(idx,1));
  }
  return true;
 }
 if(a==='choreo-tap-dance'){
  if(tapDanceId){
   stopLiveTapDance();
  }else{
   const start=Math.max(0,timeRound(current));
   const fx={id:C.id('fx'),kind:'dance',start,end:timeRound(start+4),entityIds:selected.length?[...selected]:[],beats:[],label:tr('原地跳舞')};
   mutate(()=>ensureStageEffects(q).push(fx),false);
   tapDanceId=fx.id;tapEditCount++;
   renderStage();renderBottom();renderTapEditBar();
  }
  return true;
 }
 if(a==='choreo-tap-turn'){
  const targets=selected.length?[...selected]:[...(q.castIds||[])];
  if(!targets.length)return true;
  const start=Math.max(0,timeRound(current));
  const curA=C.facing(q,targets[0],start);
  const nextA=curA===null?audienceFacingAngle():C.normalizeAngle(curA+90);
  mutate(()=>ensureStageEffects(q).push({id:C.id('fx'),kind:'turn',start,end:timeRound(start+.45),entityIds:selected.length?[...selected]:[],facing:nextA,turns:0,label:facingLabel(nextA)}),false);
  tapEditCount++;renderStage();renderBottom();renderTapEditBar();
  return true;
 }
 if(a==='choreo-tap-step'){tapStepLive();return true;}
 if(a.startsWith('choreo-face:')){
  if(selected.length===1)setActorFacing(selected[0],Number(a.slice(12)));
  return true;
 }
 if(a==='choreo-face-clear'){
  if(selected.length===1)setActorFacing(selected[0],null);
  return true;
 }
 if(a.startsWith('choreo-spin-self:')){
  if(selected.length===1)addSelfTurn(selected[0],Number(a.slice(17))||1);
  return true;
 }
 if(a==='choreo-jump-item'){
  const list=inspect.type==='choreo-link'?(q.partnerLinks||[]):(q.stageEffects||[]);
  const item=list.find(x=>x.id===inspect.id);
  if(item){pause();seek(item.start);}
  return true;
 }
 if(a==='choreo-delete-item'){
  mutate(()=>{
   if(inspect.type==='choreo-link'&&q.partnerLinks){
    q.partnerLinks=q.partnerLinks.filter(x=>x.id!==inspect.id);
    if(!q.partnerLinks.length)delete q.partnerLinks;
   }else if(inspect.type==='choreo-fx'&&q.stageEffects){
    q.stageEffects=q.stageEffects.filter(x=>x.id!==inspect.id);
    if(!q.stageEffects.length)delete q.stageEffects;
   }
  },false);
  inspect={type:selectedCue?'cue':'song',id:selectedCue||songId};
  renderAll();toast(tr('已删除细节动作；⌘Z 可撤销。'));
  return true;
 }
 return false;
}

document.addEventListener('change',ev=>{
 const input=ev.target,q=song();if(!q||rehearsal)return;
 if(input.id==='choreoFacePartner'&&input.value&&selected.length===1){
  const a=stagePositionForChoreo(q,selected[0],choreoViewTime()),b=stagePositionForChoreo(q,input.value,choreoViewTime());
  if(a&&b)setActorFacing(selected[0],Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI);
  input.value='';
  return;
 }
 if(input.matches('[data-choreo-field]')){
  const field=input.dataset.choreoField;
  const list=inspect.type==='choreo-link'?(q.partnerLinks||[]):(q.stageEffects||[]);
  const item=list.find(x=>x.id===inspect.id);if(!item)return;
  mutate(()=>{
   if(field==='start'){const v=Number(input.value);if(C.finite(v)&&v>=0){item.start=timeRound(v);if(item.end!=null&&item.end<item.start)item.end=item.start;}}
   else if(field==='end'){if(input.value===''&&inspect.type==='choreo-link'&&item.type==='hold')item.end=null;else{const v=Number(input.value);if(C.finite(v)&&v>=item.start)item.end=timeRound(v);}}
   else if(field==='pivot'&&['a','b','mid'].includes(input.value))item.pivot=input.value;
   else if(field==='turns'){const v=Number(input.value);if(C.finite(v)&&Math.abs(v)<=20)item.turns=v;}
   else if(field==='facing'){const v=Number(input.value);if(C.finite(v))item.facing=C.normalizeAngle(v);}
   else if(field==='clearFacing')item.clearFacing=Boolean(input.checked);
   else if(field==='strength'&&['big','normal'].includes(input.value))item.strength=input.value;
  });
  return;
 }
 if(input.matches('[data-choreo-beat-input]')&&inspect.type==='choreo-fx'){
  const item=(q.stageEffects||[]).find(x=>x.id===inspect.id&&x.kind==='dance');
  const idx=+input.dataset.choreoBeatInput,v=Number(input.value);
  if(item&&Array.isArray(item.beats)&&C.finite(v)&&v>=0){
   mutate(()=>{
    item.beats[idx]=timeRound(v);
    item.beats.sort((x,y)=>x-y);
    if(v<item.start)item.start=timeRound(v);
    if(!C.finite(item.end)||v>item.end)item.end=timeRound(v);
   });
  }
  return;
 }
 if(input.matches('[data-choreo-entity]')&&inspect.type==='choreo-fx'){
  const item=(q.stageEffects||[]).find(x=>x.id===inspect.id);if(!item)return;
  const eid=input.dataset.choreoEntity;
  mutate(()=>{
   const cur=new Set(item.entityIds||[]);
   if(input.checked)cur.add(eid);else cur.delete(eid);
   item.entityIds=[...cur];
  });
 }
});
