/* Prop System v2: tailored workflows for Large Set Props (tables, chairs, risers)
   and Carried / Handheld Props (letters, glasses, weapons, handoffs, table placement).
   100% backwards-compatible with Stagebook v1 shows. */

const PROP_SET_PRESETS=[
 {key:'desk',name:'长桌',label:'桌',shape:'rect',width:18,height:9,color:'#8b6343',icon:'▭'},
 {key:'round',name:'圆桌',label:'圆',shape:'circle',width:12,height:12,color:'#936b47',icon:'◯'},
 {key:'chair',name:'椅子',label:'椅',shape:'chair',width:6,height:6,color:'#7b5b3e',icon:'🪑'},
 {key:'platform',name:'平台 / 台阶',label:'台',shape:'platform',width:26,height:11,color:'#696d75',icon:'▬'},
 {key:'crate',name:'箱子 / 酒桶',label:'箱',shape:'rect',width:8,height:8,color:'#876b4c',icon:'■'}
];

const PROP_HAND_PRESETS=[
 {key:'letter',name:'信件',label:'信',color:'#c79a43',icon:'✉'},
 {key:'glass',name:'酒杯',label:'杯',color:'#5b8ca3',icon:'🥂'},
 {key:'pistol',name:'手枪',label:'枪',color:'#5d6470',icon:'🔫'},
 {key:'quill',name:'羽笔 / 纸',label:'笔',color:'#7b628f',icon:'✒'},
 {key:'crown',name:'王冠',label:'冠',color:'#c48a28',icon:'👑'},
 {key:'bouquet',name:'花束',label:'花',color:'#b65d6e',icon:'💐'},
 {key:'case',name:'手提箱',label:'箱',color:'#855c3c',icon:'🧳'}
];

function isPropEntity(id){return Boolean(show()?.props?.some(p=>p.id===id));}
function isHandProp(en){return Boolean(en&&isPropEntity(en.id)&&C.propKind(en)==='hand');}
function isSetProp(en){return Boolean(en&&isPropEntity(en.id)&&C.propKind(en)==='set');}
function ensurePropEvents(q=song()){q.propEvents||=[];return q.propEvents;}
function propEditTime(){return typeof choreoViewTime==='function'?choreoViewTime():current;}
function propActionTime(){return typeof choreoActionStart==='function'?choreoActionStart():Math.max(0,timeRound(current));}
function propRound1(n){return Math.round(n*10)/10;}

function setPropDimensions(en,visualScale=4){
 const hasDims=C.finite(en?.width)||C.finite(en?.height);
 if(hasDims){
  return {w:Math.max(3,Math.min(200,C.finite(en.width)?en.width:10)),h:Math.max(3,Math.min(200,C.finite(en.height)?en.height:8)),hasDims:true};
 }
 const r=Math.max(3.3,11/Math.max(.2,visualScale));
 return {w:r*2,h:r*2,hasDims:false};
}

function propIconText(en){
 if(en?.icon)return en.icon;
 return isHandProp(en)?'✦':'';
}

function propStatusSummary(q,en,t=propEditTime()){
 const st=C.propState(show(),q,en.id,t);
 if(st.state==='carried'&&st.carrierId){
  return ui`${displayName(entity(st.carrierId))} 持有`;
 }
 if(st.state==='passing'){
  const from=st.fromActorId?displayName(entity(st.fromActorId)):tr('舞台');
  const to=st.toActorId?displayName(entity(st.toActorId)):tr('角色');
  return ui`${from} → ${to}`;
 }
 if(st.state==='hidden')return tr('已收起 / 在后台');
 if(st.onPropId){
  const host=entity(st.onPropId);
  return host?ui`在「${host.name}」上`:tr('放在大道具上');
 }
 return st.pos?ui`在舞台 · ${stageRegion(st.pos)}`:tr('放在舞台上');
}

// =========================================================================
// 1. Creation Dialog (keeps #nameForm & #newName contract intact!)
// =========================================================================

function addPropDialog(defaultKind='set',preselectedActorId=null){
 pause();
 const q=song(),s=show();
 let kind=defaultKind==='hand'?'hand':'set';
 let selectedPreset=null;
 const actorOptions=(q?.castIds||[]).map(id=>`<option value="${esc(id)}" ${id===preselectedActorId?'selected':''}>${esc(displayName(entity(id)))}</option>`).join('');
 const setPropOptions=(q?.propIds||[]).map(id=>entity(id)).filter(en=>en&&isSetProp(en)).map(en=>`<option value="${esc(en.id)}">${esc(en.name)}</option>`).join('');
 const renderPresets=k=>{
  const list=k==='hand'?PROP_HAND_PRESETS:PROP_SET_PRESETS;
  return list.map(p=>`<button type="button" class="prop-preset-chip ${selectedPreset?.key===p.key?'selected':''}" data-prop-preset="${esc(p.key)}"><span class="prop-preset-icon" aria-hidden="true">${esc(p.icon)}</span><span>${esc(tr(p.name))}</span></button>`).join('');
 };
 modal(tr('添加道具'),ui`<form id="nameForm" class="stack prop-create-form">
  <div class="prop-kind-switch" role="group" aria-label="道具类型">
   <button type="button" id="propKindSet" class="${kind==='set'?'selected':''}" data-pick-kind="set"><b>🪑 大道具</b><small>桌椅、平台、景片 · 可调大小/角度/锁定</small></button>
   <button type="button" id="propKindHand" class="${kind==='hand'?'selected':''}" data-pick-kind="hand"><b>✉ 随身道具</b><small>信件、酒杯、手枪 · 跟随人物、支持递交</small></button>
  </div>
  <div class="prop-preset-section">
   <div class="prop-subhead"><span>快速预设（可选）</span></div>
   <div id="propPresetGrid" class="prop-preset-grid">${renderPresets(kind)}</div>
  </div>
  <label class="field"><span>道具名称</span><input id="newName" aria-label="道具名称" autocomplete="off" maxlength="160" placeholder="例如：书桌、信件、手枪、酒杯"></label>
  <div id="propSetFields" class="${kind==='set'?'':'hidden'}">
   <div class="three-col">
    <label class="field"><span>形状</span><select id="propCreateShape">
     <option value="rect">长桌 / 矩形</option>
     <option value="circle">圆桌</option>
     <option value="chair">椅子（带靠背）</option>
     <option value="platform">平台 / 台阶</option>
    </select></label>
    <label class="field"><span>宽 W</span><input id="propCreateW" type="number" min="3" max="120" step="1" value="16"></label>
    <label class="field"><span>深 H</span><input id="propCreateH" type="number" min="3" max="120" step="1" value="8"></label>
   </div>
   <label class="smallcheck"><input type="checkbox" id="propCreateLocked"> 创建后立即锁定位置（防止排演员时误拖）</label>
  </div>
  <div id="propHandFields" class="${kind==='hand'?'':'hidden'}">
   <label class="field"><span>开场归属</span><select id="propInitCarrier">
    <option value="">放在舞台上</option>
    ${actorOptions?`<optgroup label="${esc(tr('由演员拿着'))}">${actorOptions}</optgroup>`:''}
    ${setPropOptions?`<optgroup label="${esc(tr('放在大道具上'))}">${setPropOptions.replace(/value="/g,'value="set:')}</optgroup>`:''}
    <option value="__hide__">开场收起 / 在后台</option>
   </select></label>
  </div>
  <p id="nameError" class="warning" role="status"></p>
  <div class="dialogactions"><button type="button" id="nameCancel">取消</button><button type="submit" class="gold">创建</button></div>
 </form>`);
 const syncKind=nextKind=>{
  kind=nextKind;selectedPreset=null;
  $('#propKindSet').classList.toggle('selected',kind==='set');
  $('#propKindHand').classList.toggle('selected',kind==='hand');
  $('#propSetFields').classList.toggle('hidden',kind!=='set');
  $('#propHandFields').classList.toggle('hidden',kind!=='hand');
  $('#propPresetGrid').innerHTML=renderPresets(kind);
 };
 $('#propKindSet').onclick=()=>syncKind('set');
 $('#propKindHand').onclick=()=>syncKind('hand');
 $('#propPresetGrid').onclick=ev=>{
  const chip=ev.target.closest('[data-prop-preset]');if(!chip)return;
  const list=kind==='hand'?PROP_HAND_PRESETS:PROP_SET_PRESETS;
  const preset=list.find(p=>p.key===chip.dataset.propPreset);if(!preset)return;
  const prevName=selectedPreset?tr(selectedPreset.name):'';
  selectedPreset=preset;
  const input=$('#newName');
  if(!input.value.trim()||input.value.trim()===prevName)input.value=tr(preset.name);
  if(kind==='set'){
   $('#propCreateShape').value=preset.shape||'rect';
   $('#propCreateW').value=preset.width||16;
   $('#propCreateH').value=preset.height||8;
  }
  $('#propPresetGrid').innerHTML=renderPresets(kind);
  input.focus();
 };
 if($('#propCreateShape'))$('#propCreateShape').value='rect';
 if($('#propCreateW'))$('#propCreateW').value='16';
 if($('#propCreateH'))$('#propCreateH').value='8';
 if($('#propCreateLocked'))$('#propCreateLocked').checked=false;
 if($('#propInitCarrier'))$('#propInitCarrier').value=preselectedActorId||'';
 $('#nameCancel').onclick=closeModal;
 $('#nameForm').onsubmit=async event=>{
  event.preventDefault();
  const name=$('#newName').value.trim();
  if(!name){$('#nameError').textContent=tr('请输入名称。');$('#newName').focus();return;}
  const carrierChoice=$('#propInitCarrier')?.value||'';
  const shape=$('#propCreateShape')?.value||'rect';
  const width=Math.max(3,Math.min(200,Number($('#propCreateW')?.value)||16));
  const height=Math.max(3,Math.min(200,Number($('#propCreateH')?.value)||8));
  const locked=Boolean($('#propCreateLocked')?.checked);
  const preset=selectedPreset;
  closeModal();
  const color=preset?.color||palette[s.props.length%palette.length];
  const label=(preset?.label&&name===tr(preset.name))?preset.label:name.replace(/\s/g,'').slice(0,2);
  const en={id:C.id('prop'),name,label,color,notes:'',propKind:kind};
  if(kind==='set'){
   en.shape=shape;en.width=width;en.height=height;en.angle=0;
   if(locked)en.locked=true;
   if(preset?.icon)en.icon=preset.icon;
  }else{
   en.icon=preset?.icon||'✦';
  }
  mutate(()=>{
   let pos=nextInitialPosition();
   if(kind==='hand'&&carrierChoice&&carrierChoice!=='__hide__'){
    if(carrierChoice.startsWith('set:')){
     const hostId=carrierChoice.slice(4);
     if(C.point(q.initial?.[hostId]))pos={x:q.initial[hostId].x,y:q.initial[hostId].y};
    }else if(C.point(q.initial?.[carrierChoice])){
     pos={x:q.initial[carrierChoice].x,y:q.initial[carrierChoice].y};
    }
   }
   s.props.push(en);
   if(!q.propIds.includes(en.id))q.propIds.push(en.id);
   q.initial[en.id]=pos;
   if(kind==='hand'){
    const at=preselectedActorId?propActionTime():0;
    if(carrierChoice==='__hide__'){
     ensurePropEvents(q).push({id:C.id('pe'),propId:en.id,at,action:'hide'});
    }else if(carrierChoice.startsWith('set:')){
     ensurePropEvents(q).push({id:C.id('pe'),propId:en.id,at,action:'place',onPropId:carrierChoice.slice(4),x:0,y:0});
    }else if(carrierChoice){
     ensurePropEvents(q).push({id:C.id('pe'),propId:en.id,at,action:'carry',actorId:carrierChoice});
    }
    if(q.propEvents)q.propEvents.sort((a,b)=>a.at-b.at);
   }
  },false);
  leftTab='props';
  inspect={type:'entity',id:en.id};
  selected=[en.id];
  renderAll();
 };
 $('#newName').focus();
}

// =========================================================================
// 2. Stage SVG Rendering (Set Props Underlay + Handheld Props Overlay)
// =========================================================================

function setPropBodySVG(shape,w,h,color,selectedProp,locked){
 const hw=w/2,hh=h/2,stroke=selectedProp?'#d89b32':'#fff7e2',sw=selectedProp?.72:.45;
 const dash=locked?' stroke-dasharray="1.4 1"':'';
 if(shape==='circle'){
  return `<ellipse rx="${hw}" ry="${hh}" fill="${color}" fill-opacity=".86" stroke="${stroke}" stroke-width="${sw}"${dash} filter="url(#shadow)"/>`+
   `<ellipse rx="${Math.max(1,hw-1.1)}" ry="${Math.max(1,hh-1.1)}" fill="none" stroke="#fff9eb" stroke-opacity=".28" stroke-width=".3" pointer-events="none"/>`;
 }
 if(shape==='chair'){
  const backH=Math.max(1.2,h*.24);
  return `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx=".9" fill="${color}" fill-opacity=".86" stroke="${stroke}" stroke-width="${sw}"${dash} filter="url(#shadow)"/>`+
   `<rect x="${-hw+.35}" y="${-hh+.2}" width="${Math.max(1,w-.7)}" height="${backH}" rx=".55" fill="#1e1710" fill-opacity=".42" pointer-events="none"/>`;
 }
 if(shape==='platform'){
  const tread=Math.max(1.1,Math.min(2.6,h*.18));
  return `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx=".7" fill="${color}" fill-opacity=".78" stroke="${stroke}" stroke-width="${sw}"${dash} filter="url(#shadow)"/>`+
   `<rect x="${-hw+.9}" y="${-hh+.9}" width="${Math.max(1,w-1.8)}" height="${Math.max(1,h-1.8)}" rx=".4" fill="none" stroke="#fff8e8" stroke-opacity=".35" stroke-width=".32" stroke-dasharray="1.4 1" pointer-events="none"/>`+
   `<line x1="${-hw+.6}" y1="${hh-tread}" x2="${hw-.6}" y2="${hh-tread}" stroke="#1c1610" stroke-opacity=".32" stroke-width=".35" pointer-events="none"/>`;
 }
 return `<rect x="${-hw}" y="${-hh}" width="${w}" height="${h}" rx=".9" fill="${color}" fill-opacity=".86" stroke="${stroke}" stroke-width="${sw}"${dash} filter="url(#shadow)"/>`+
  (w>=8&&h>=6?`<rect x="${-hw+1}" y="${-hh+1}" width="${w-2}" height="${h-2}" rx=".4" fill="none" stroke="#fff8e8" stroke-opacity=".24" stroke-width=".28" pointer-events="none"/>`:'');
}

function propStageSetLayerHTML(q,visualScale){
 const s=show();if(!s||!q)return '';
 const t=propEditTime();
 const setProps=(q.propIds||[]).map(id=>s.props.find(p=>p.id===id)).filter(en=>en&&C.propKind(en)==='set');
 if(!setProps.length)return '';
 // Draw larger platforms/tables beneath smaller chairs/props
 setProps.sort((a,b)=>{
  const da=setPropDimensions(a,visualScale),db=setPropDimensions(b,visualScale);
  return (db.w*db.h)-(da.w*da.h);
 });
 let html='<g class="stage-set-props-layer">';
 for(const en of setProps){
  const p=viewPosition(en.id,q);if(!p)continue;
  const ang=C.propAngle(q,en,t);
  const {w,h,hasDims}=setPropDimensions(en,visualScale);
  const hw=w/2,hh=h/2;
  const chosenEnt=selected.includes(en.id);
  const singleSel=!rehearsal&&!playing&&selected.length===1&&selected[0]===en.id;
  const dim=rehearsal;
  const col=safeColor(en.color);
  const shape=en.shape||'rect';
  const label=hasDims?(en.name||en.label||'?'):String(en.label||en.name||'?');
  const maxFont=hasDims?Math.min(3.3,Math.max(2.1,Math.min(h*.44,w*1.35/Math.max(2,label.length)))):Math.min(hw*.98,hw*3.3/(label.length||1));
  const stem=Math.max(3.2,11/visualScale),hr=Math.max(1.5,5.2/visualScale);
  html+=`<g data-entity="${esc(en.id)}" data-prop-kind="set" role="button" aria-label="${esc(en.name)}" tabindex="0" transform="translate(${p.x} ${p.y}) rotate(${ang})" opacity="${dim?.62:1}" class="object-control set-prop-node${en.locked?' is-locked':''}">`;
  if(chosenEnt){
   html+=`<rect x="${-hw-1}" y="${-hh-1}" width="${w+2}" height="${h+2}" rx="1.4" fill="none" stroke="${en.locked?'#968a73':'#d89b32'}" stroke-width=".48" stroke-dasharray="1.3 1"/>`;
  }
  html+=setPropBodySVG(shape,w,h,col,chosenEnt,Boolean(en.locked));
  html+=`<text transform="rotate(${-(rotation+ang)})" y=".2" text-anchor="middle" dominant-baseline="middle" fill="#fffaf0" font-size="${maxFont.toFixed(2)}" font-weight="600" stroke="#231c14" stroke-opacity=".42" stroke-width="${(maxFont*.18).toFixed(2)}" paint-order="stroke" pointer-events="none">${esc(label)}</text>`;
  if(en.locked&&!rehearsal){
   const lx=hw-1.3,ly=-hh+1.5;
   html+=`<g transform="translate(${lx} ${ly}) rotate(${-(rotation+ang)})" pointer-events="none"><circle r="1.45" fill="#231c14" fill-opacity=".75"/><text y=".15" text-anchor="middle" dominant-baseline="middle" font-size="1.75" fill="#f3d286">🔒</text></g>`;
  }
  if(singleSel&&!en.locked){
   // Resize corner handle (bottom-right)
   html+=`<g data-prop-resize="${esc(en.id)}" class="prop-handle prop-resize-handle" role="button" aria-label="${esc(tr('拖动调整大道具尺寸'))}" style="cursor:nwse-resize"><circle cx="${hw}" cy="${hh}" r="${(hr*1.85).toFixed(2)}" fill="transparent"/><rect x="${(hw-hr*.9).toFixed(2)}" y="${(hh-hr*.9).toFixed(2)}" width="${(hr*1.8).toFixed(2)}" height="${(hr*1.8).toFixed(2)}" rx=".45" fill="#fff5d9" stroke="#9e6d1c" stroke-width=".55"/><title>${esc(tr('拖动缩放大小'))}</title></g>`;
   // Rotate handle (top stem)
   const ry=-hh-stem;
   html+=`<line x1="0" y1="${-hh}" x2="0" y2="${ry.toFixed(2)}" stroke="#d89b32" stroke-width=".42" stroke-dasharray=".9 .7" pointer-events="none"/>`;
   html+=`<g data-prop-rotate="${esc(en.id)}" class="prop-handle prop-rotate-handle" role="button" aria-label="${esc(tr('拖动旋转大道具角度'))}" style="cursor:grab"><circle cx="0" cy="${ry.toFixed(2)}" r="${(hr*1.85).toFixed(2)}" fill="transparent"/><circle cx="0" cy="${ry.toFixed(2)}" r="${(hr*.95).toFixed(2)}" fill="#fff5d9" stroke="#9e6d1c" stroke-width=".55"/><path d="M ${(-hr*.42).toFixed(2)} ${(ry-.1).toFixed(2)} A ${(hr*.42).toFixed(2)} ${(hr*.42).toFixed(2)} 0 1 1 ${(hr*.42).toFixed(2)} ${(ry-.1).toFixed(2)}" fill="none" stroke="#8c5a12" stroke-width=".4"/><title>${esc(tr('拖动旋转角度（每 15° 吸附）'))}</title></g>`;
  }
  html+='</g>';
 }
 html+='</g>';
 return html;
}

function propStageHandheldLayerHTML(q,visualScale,dragState=null){
 const s=show();if(!s||!q)return '';
 const t=propEditTime();
 const handProps=(q.propIds||[]).map(id=>s.props.find(p=>p.id===id)).filter(en=>en&&C.propKind(en)==='hand');
 if(!handProps.length&&!dragState?.dropTarget)return '';
 const actorR=Math.max(3.3,11/visualScale);
 const pillH=Math.max(2.9,9.6/visualScale);
 const fontSize=Math.max(1.85,6.2/visualScale);
 let html='<g class="stage-hand-props-layer">';

 // Highlight active drop target while dragging a handheld prop
 const dt=dragState?.kind==='hand-prop'?dragState.dropTarget:null;
 if(dt){
  if(dt.kind==='actor'){
   const ap=viewPosition(dt.id,q),targetActor=entity(dt.id);
   if(ap&&targetActor){
    html+=`<g pointer-events="none"><circle cx="${ap.x}" cy="${ap.y}" r="${(actorR+2.2).toFixed(2)}" fill="#f0b42926" stroke="#e09f24" stroke-width=".75" stroke-dasharray="1.6 1"/><g transform="translate(${ap.x} ${(ap.y-actorR-4.2).toFixed(2)}) rotate(${-rotation})"><rect x="-11" y="-2.1" width="22" height="4.2" rx="2.1" fill="#2c2214" stroke="#f0b429" stroke-width=".35"/><text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#ffe6a8" font-size="2.05" font-weight="600">${esc(ui`交给 ${displayName(targetActor)}`)}</text></g></g>`;
   }
  }else if(dt.kind==='set'){
   const sp=viewPosition(dt.id,q),host=entity(dt.id);
   if(sp&&host){
    const ang=C.propAngle(q,host,t),{w,h}=setPropDimensions(host,visualScale);
    html+=`<g pointer-events="none"><g transform="translate(${sp.x} ${sp.y}) rotate(${ang})"><rect x="${-w/2-1.2}" y="${-h/2-1.2}" width="${w+2.4}" height="${h+2.4}" rx="1.6" fill="#f0b42922" stroke="#e09f24" stroke-width=".75" stroke-dasharray="1.6 1"/></g><g transform="translate(${sp.x} ${(sp.y-h/2-3.8).toFixed(2)}) rotate(${-rotation})"><rect x="-13" y="-2.1" width="26" height="4.2" rx="2.1" fill="#2c2214" stroke="#f0b429" stroke-width=".35"/><text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#ffe6a8" font-size="2.05" font-weight="600">${esc(ui`放到「${host.name}」上`)}</text></g></g>`;
   }
  }
 }

 // Count how many props each actor is holding so badges orbit cleanly without overlapping
 const carrierCount=new Map();
 for(const en of handProps){
  const isDragged=dragState?.kind==='hand-prop'&&dragState.started&&dragState.id===en.id;
  const st=C.propState(s,q,en.id,t);
  if(st.state==='hidden'&&!isDragged)continue;
  const col=safeColor(en.color);
  const chosenEnt=selected.includes(en.id);
  const icon=propIconText(en);
  const shortText=(icon?icon+' ':'')+(en.label||en.name||'').slice(0,3);
  const pillW=Math.max(pillH*1.55,shortText.length*fontSize*.85+pillH*.65);
  const dim=rehearsal&&st.carrierId!==focusActor&&st.fromActorId!==focusActor&&st.toActorId!==focusActor;

  if(isDragged&&dragState.curPos){
   const pt=dragState.curPos;
   html+=`<g pointer-events="none" transform="translate(${pt.x} ${pt.y}) rotate(${-rotation})" opacity=".95">`+
    `<rect x="${(-pillW/2).toFixed(2)}" y="${(-pillH/2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="${(pillH/2).toFixed(2)}" fill="${col}" stroke="#ffe194" stroke-width=".7" filter="url(#shadow)"/>`+
    `<text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${fontSize.toFixed(2)}" font-weight="700">${esc(shortText)}</text></g>`;
   continue;
  }

  if(st.state==='carried'&&st.carrierId){
   const ap=viewPosition(st.carrierId,q);if(!ap)continue;
   const idx=carrierCount.get(st.carrierId)||0;
   carrierCount.set(st.carrierId,idx+1);
   const orbitAngles=[-38,-142,38,142,-90,90];
   const aRad=(orbitAngles[idx%orbitAngles.length]-rotation)*Math.PI/180;
   const dist=actorR+pillH*.68+Math.floor(idx/6)*pillH;
   const bx=ap.x+Math.cos(aRad)*dist,by=ap.y+Math.sin(aRad)*dist;
   html+=`<g data-prop-badge="${esc(en.id)}" data-entity="${esc(en.id)}" data-prop-kind="hand" role="button" tabindex="0" aria-label="${esc(ui`${en.name}（${displayName(entity(st.carrierId))} 持有）`)}" transform="translate(${bx.toFixed(2)} ${by.toFixed(2)}) rotate(${-rotation})" opacity="${dim?.42:1}" class="object-control hand-prop-badge" style="cursor:grab">`+
    `<rect x="${(-pillW/2).toFixed(2)}" y="${(-pillH/2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="${(pillH/2).toFixed(2)}" fill="${col}" stroke="${chosenEnt?'#ffd76b':'#fff9e8'}" stroke-width="${chosenEnt?.72:.42}" filter="url(#shadow)"/>`+
    `<text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${fontSize.toFixed(2)}" font-weight="700" pointer-events="none">${esc(shortText)}</text>`+
    `<title>${esc(ui`${en.name} · 拖动可递给其他演员或放到桌子上`)}</title></g>`;
  }else if(st.state==='passing'&&st.pos){
   const pFrom=st.fromActorId?viewPosition(st.fromActorId,q):null;
   const pTo=st.toActorId?viewPosition(st.toActorId,q):null;
   if(pFrom&&pTo){
    const mx=(pFrom.x+pTo.x)/2,my=(pFrom.y+pTo.y)/2,dx=pTo.x-pFrom.x,dy=pTo.y-pFrom.y,d=Math.hypot(dx,dy)||1;
    const lift=Math.min(5,d*.18),cx=mx+(-dy/d)*lift*1.4,cy=my+(dx/d)*lift*1.4;
    html+=`<path d="M ${pFrom.x} ${pFrom.y} Q ${cx.toFixed(2)} ${cy.toFixed(2)} ${pTo.x} ${pTo.y}" fill="none" stroke="#e5a62b" stroke-width=".6" stroke-dasharray="1.4 1" opacity="${dim?.3:.9}" pointer-events="none"/>`;
   }
   html+=`<g data-prop-badge="${esc(en.id)}" data-entity="${esc(en.id)}" data-prop-kind="hand" role="button" tabindex="0" aria-label="${esc(en.name)}" transform="translate(${st.pos.x.toFixed(2)} ${st.pos.y.toFixed(2)}) rotate(${-rotation})" opacity="${dim?.45:1}" class="object-control hand-prop-badge passing" style="cursor:grab">`+
    `<rect x="${(-pillW/2).toFixed(2)}" y="${(-pillH/2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="${(pillH/2).toFixed(2)}" fill="${col}" stroke="#ffe18c" stroke-width=".7" filter="url(#shadow)"/>`+
    `<text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${fontSize.toFixed(2)}" font-weight="700" pointer-events="none">${esc(shortText)}</text></g>`;
  }else if(st.pos){
   const pt=st.pos;
   html+=`<g data-prop-badge="${esc(en.id)}" data-entity="${esc(en.id)}" data-prop-kind="hand" role="button" tabindex="0" aria-label="${esc(en.name)}" transform="translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)}) rotate(${-rotation})" opacity="${dim?.42:1}" class="object-control hand-prop-token" style="cursor:grab">`+
    (chosenEnt?`<rect x="${(-pillW/2-1).toFixed(2)}" y="${(-pillH/2-1).toFixed(2)}" width="${(pillW+2).toFixed(2)}" height="${(pillH+2).toFixed(2)}" rx="${(pillH/2+1).toFixed(2)}" fill="none" stroke="#d89b32" stroke-width=".5" stroke-dasharray="1.2 1"/>`:'')+
    `<rect x="${(-pillW/2).toFixed(2)}" y="${(-pillH/2).toFixed(2)}" width="${pillW.toFixed(2)}" height="${pillH.toFixed(2)}" rx="${(pillH*.35).toFixed(2)}" fill="${col}" stroke="${st.onPropId?'#ffe5a3':'#fff9e8'}" stroke-width=".48" filter="url(#shadow)"/>`+
    `<text y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${fontSize.toFixed(2)}" font-weight="700" pointer-events="none">${esc(shortText)}</text>`+
    `<title>${esc(ui`${en.name} · 拖到演员身上交给 TA，或拖到大道具上摆放`)}</title></g>`;
  }
 }
 html+='</g>';
 return html;
}

// =========================================================================
// 3. Drop-Target Hit Testing & Prop Mutations
// =========================================================================

function findPropDropTarget(q,propId,pt,t=propEditTime(),visualScale=4){
 if(!q||!C.point(pt))return null;
 // 1. Actors take priority (generous radius so dropping onto an actor feels effortless)
 const hitR=Math.max(6.2,17/Math.max(.3,visualScale));
 let bestActor=null,bestDist=hitR;
 for(const aid of q.castIds||[]){
  const ap=viewPosition(aid,q);if(!ap)continue;
  const d=Math.hypot(pt.x-ap.x,pt.y-ap.y);
  if(d<bestDist){bestDist=d;bestActor={kind:'actor',id:aid,pos:ap};}
 }
 if(bestActor)return bestActor;

 // 2. Large Set Props (rotated local bounding box hit-test)
 const s=show();
 const setProps=(q.propIds||[]).filter(id=>id!==propId).map(id=>s.props.find(p=>p.id===id)).filter(en=>en&&C.propKind(en)==='set');
 // Prefer smallest enclosing set prop (e.g., chair on top of a platform)
 setProps.sort((a,b)=>{
  const da=setPropDimensions(a,visualScale),db=setPropDimensions(b,visualScale);
  return (da.w*da.h)-(db.w*db.h);
 });
 for(const sp of setProps){
  const pos=viewPosition(sp.id,q);if(!pos)continue;
  const ang=C.propAngle(q,sp,t)*Math.PI/180,c=Math.cos(-ang),sn=Math.sin(-ang);
  const dx=pt.x-pos.x,dy=pt.y-pos.y;
  const lx=dx*c-dy*sn,ly=dx*sn+dy*c;
  const {w,h}=setPropDimensions(sp,visualScale);
  const inside=(sp.shape==='circle')
   ? ((lx/(w/2+1.2))**2+(ly/(h/2+1.2))**2<=1)
   : (Math.abs(lx)<=w/2+1.2&&Math.abs(ly)<=h/2+1.2);
  if(inside)return {kind:'set',id:sp.id,localX:propRound1(lx),localY:propRound1(ly)};
 }
 return null;
}

function setPropEventAt(q,propId,at,payload,{recordUndo=true}={}){
 const t=Math.max(0,timeRound(C.finite(at)?at:0));
 const apply=()=>{
  const list=ensurePropEvents(q);
  const existing=list.find(ev=>ev.propId===propId&&Math.abs(ev.at-t)<.15);
  if(existing){
   const keepId=existing.id;
   for(const k of Object.keys(existing))delete existing[k];
   Object.assign(existing,{id:keepId,propId,at:t,...payload});
  }else{
   list.push({id:C.id('pe'),propId,at:t,...payload});
  }
  list.sort((a,b)=>a.at-b.at);
  if(t===0&&payload.action==='place'&&!payload.onPropId&&C.point(payload)){
   q.initial[propId]={x:payload.x,y:payload.y};
  }
 };
 if(recordUndo)mutate(apply,false);
 else{apply();changed();}
}

function commitHandPropDrop(propId,pt,dropTarget,at=propActionTime()){
 const q=song(),s=show(),en=entity(propId);if(!q||!en)return;
 const prevState=C.propState(s,q,propId,Math.max(0,at-.01));
 if(dropTarget?.kind==='actor'){
  const toId=dropTarget.id;
  if(prevState.state==='carried'&&prevState.carrierId&&prevState.carrierId!==toId&&at>0){
   setPropEventAt(q,propId,at,{action:'pass',fromActorId:prevState.carrierId,actorId:toId,duration:.6},{recordUndo:false});
   toast(ui`已安排 ${fmt(at)}：${displayName(entity(prevState.carrierId))} 将「${en.name}」递给 ${displayName(entity(toId))}。`);
  }else{
   setPropEventAt(q,propId,at,{action:'carry',actorId:toId},{recordUndo:false});
   toast(ui`已将「${en.name}」交给 ${displayName(entity(toId))}（${fmt(at)} 起跟随）。`);
  }
 }else if(dropTarget?.kind==='set'){
  const host=entity(dropTarget.id);
  setPropEventAt(q,propId,at,{action:'place',onPropId:dropTarget.id,x:dropTarget.localX,y:dropTarget.localY},{recordUndo:false});
  toast(ui`已将「${en.name}」放到「${host?.name||''}」上（会跟随它移动与旋转）。`);
 }else{
  const x=propRound1(pt.x),y=propRound1(pt.y);
  setPropEventAt(q,propId,at,{action:'place',x,y},{recordUndo:false});
  toast(ui`已于 ${fmt(at)} 将「${en.name}」放在舞台 ${stageRegion({x,y})}。`);
 }
}

function togglePropLock(propId){
 if(!canEdit())return;
 const en=show()?.props?.find(p=>p.id===propId);if(!en)return;
 mutate(()=>{en.locked=!en.locked;if(!en.locked)delete en.locked;},false);
 renderAll();
 toast(en.locked?ui`已锁定「${en.name}」位置，排演员时不会误拖。`:ui`已解锁「${en.name}」，可直接拖动、缩放和旋转。`);
}

function setSetPropAngle(propId,deg){
 if(!canEdit())return;
 const q=song(),en=show()?.props?.find(p=>p.id===propId);if(!q||!en)return;
 const norm=Math.round(C.normalizeAngle(deg));
 mutate(()=>{
  if(tool==='initial'||!selectedEvent()){
   en.angle=norm;
   if(q.initialFacing)q.initialFacing[propId]=norm;
  }else{
   const e=selectedEvent();
   let m=e.cue.moves.find(x=>x.entityId===propId);
   if(!m){
    const from=C.beforeCue(q,e.cue.id,propId);
    if(from){C.setDestinations(q,e.cue.id,{[propId]:from},linkNext);m=e.cue.moves.find(x=>x.entityId===propId);}
   }
   if(m)m.facing=norm;
   else en.angle=norm;
  }
 },false);
 renderAll();
}

function switchPropKind(propId,nextKind){
 if(!canEdit()||!['set','hand'].includes(nextKind))return;
 const en=show()?.props?.find(p=>p.id===propId);if(!en||C.propKind(en)===nextKind)return;
 mutate(()=>{
  en.propKind=nextKind;
  if(nextKind==='set'){
   en.shape||='rect';en.width||=14;en.height||=8;en.angle??=0;
  }else{
   en.icon||='✦';
   delete en.locked;
  }
 },false);
 renderAll();
 toast(nextKind==='hand'?ui`「${en.name}」已切换为随身道具，可直接拖给演员或放到大道具上。`:ui`「${en.name}」已切换为大道具，可调整尺寸、角度与锁定。`);
}

function deletePropEventById(evId){
 if(!canEdit())return;
 const q=song();if(!q?.propEvents)return;
 mutate(()=>{
  q.propEvents=q.propEvents.filter(ev=>ev.id!==evId);
  if(!q.propEvents.length)delete q.propEvents;
 },false);
 renderAll();
 toast(tr('已删除该条道具流转记录；⌘ / Ctrl + Z 可撤销。'));
}

// =========================================================================
// 4. Left Sidebar Props Tab (Grouped Large Set Props + Handheld Props)
// =========================================================================

function renderPropsSidebarHTML(s,q){
 const t=propEditTime();
 const setProps=s.props.filter(p=>C.propKind(p)==='set');
 const handProps=s.props.filter(p=>C.propKind(p)==='hand');
 const rowHTML=(en,kind)=>{
  const inSong=q.propIds.includes(en.id);
  const active=!rehearsal&&selected.includes(en.id);
  const dims=kind==='set'&&(C.finite(en.width)||C.finite(en.height))?`${Math.round(en.width||10)}×${Math.round(en.height||8)}`:'';
  const subtitle=inSong?(kind==='hand'?propStatusSummary(q,en,t):(dims?ui`${dims} · 本曲使用`:tr('本曲目参演'))):tr('未参与本曲目');
  const lockBtn=kind==='set'&&!rehearsal?`<button type="button" class="tiny prop-lock-btn ${en.locked?'locked':''}" data-action="prop-lock:${esc(en.id)}" title="${esc(tr(en.locked?'点击解锁大道具':'锁定位置防误拖'))}" aria-label="${esc(tr(en.locked?'解锁大道具':'锁定大道具'))}">${en.locked?'🔒':'🔓'}</button>`:'';
  const badge=kind==='hand'&&en.icon?esc(en.icon):esc(en.label);
  return `<div class="listitem prop-list-row ${active?'active':''}" data-entity="${esc(en.id)}"><input type="checkbox" data-participation="${esc(en.id)}" ${inSong?'checked':''} ${rehearsal?'disabled':''} aria-label="${esc(ui`${en.name}参与本曲目`)}"><span class="entitydot ${kind==='set'?'prop':'prop-hand-dot'}" style="background:${safeColor(en.color)}">${badge}</span><div class="label"><b title="${esc(en.name)}">${esc(en.name)}</b><span class="listitem-meta"><small class="${inSong?'in-song':''}">${esc(subtitle)}</small>${lockBtn}</span></div></div>`;
 };
 const topBtns=rehearsal?'':`<div class="prop-sidebar-actions"><button type="button" class="tiny" data-action="prop-add-set">＋ ${esc(tr('大道具'))}</button><button type="button" class="tiny" data-action="prop-add-hand">＋ ${esc(tr('随身道具'))}</button></div>`;
 return `<div class="sectionlabel"><span>${esc(tr('全场道具'))} / ${s.props.length}</span></div>${topBtns}<p class="muted ${rehearsal?'hidden':''}" style="font-size:10px">${esc(tr('大道具支持尺寸/角度/锁定；随身道具可直接拖给演员或放到桌子上。'))}</p>`+
  `<div class="prop-group-heading"><span>🪑 ${esc(tr('大道具（桌椅 / 景片）'))}</span><small>${setProps.length}</small></div>`+
  (setProps.length?setProps.map(en=>rowHTML(en,'set')).join(''):`<p class="muted prop-empty-hint">${esc(tr('暂无大道具，点上方「＋ 大道具」添加桌椅或平台。'))}</p>`)+
  `<div class="prop-group-heading"><span>✉ ${esc(tr('随身道具（人物携带）'))}</span><small>${handProps.length}</small></div>`+
  (handProps.length?handProps.map(en=>rowHTML(en,'hand')).join(''):`<p class="muted prop-empty-hint">${esc(tr('暂无随身道具，点上方「＋ 随身道具」添加信件、酒杯等。'))}</p>`);
}

// =========================================================================
// 5. Dual-Entry Inspectors (Prop Inspector + Actor's Handheld Props Card)
// =========================================================================

function propEventDescription(ev){
 if(ev.action==='carry')return ui`${displayName(entity(ev.actorId))} 持有`;
 if(ev.action==='pass'){
  const from=ev.fromActorId?displayName(entity(ev.fromActorId)):tr('舞台');
  return ui`${from} 递给 ${displayName(entity(ev.actorId))}`+(ev.duration?` (${ev.duration}s)`:'');
 }
 if(ev.action==='hide')return tr('收起 / 退到后台');
 if(ev.onPropId){
  const host=entity(ev.onPropId);
  return host?ui`放到「${host.name}」上`:tr('放到大道具上');
 }
 return C.point(ev)?ui`放到舞台 · ${stageRegion(ev)}`:tr('放到舞台');
}

function propEventIcon(action){
 return ({carry:'✋',pass:'⇄',place:'📍',hide:'👁'})[action]||'✦';
}

function renderPropInspector(en,e,initial){
 const q=song(),s=show(),kind=C.propKind(en),t=propEditTime();
 const isHand=kind==='hand';
 $('#inspectorTitle').textContent=tr(isHand?'随身道具流转':'大道具设置');
 const kindSwitch=ui`<div class="prop-inspector-kind" role="group" aria-label="道具类型">
  <button type="button" data-action="prop-kind-set:${esc(en.id)}" class="${!isHand?'selected':''}">🪑 大道具</button>
  <button type="button" data-action="prop-kind-hand:${esc(en.id)}" class="${isHand?'selected':''}">✉ 随身道具</button>
 </div>`;

 let body='';
 if(!isHand){
  // --- Large Set Prop Inspector ---
  const {w,h}=setPropDimensions(en,4);
  const ang=Math.round(C.propAngle(q,en,t));
  const shape=en.shape||'rect';
  const resting=C.propsOnSetProp(s,q,en.id,t);
  const p=initial?q.initial[en.id]:e?C.cuePosition(q,e.cue.id,en.id):viewPosition(en.id);
  const m=e?.cue.moves.find(x=>x.entityId===en.id);
  body+=`<div class="prop-lock-banner ${en.locked?'locked':''}">
   <div><b>${esc(en.locked?tr('位置已锁定'):tr('可自由拖动、缩放与旋转'))}</b><small>${esc(en.locked?tr('排演员走位时不会被误碰；解锁后可调整'):tr('拖舞台右下角方点改大小，拖上方圆点旋转角度'))}</small></div>
   <button type="button" class="${en.locked?'gold':''}" data-action="prop-lock:${esc(en.id)}">${esc(en.locked?tr('🔓 解锁'):tr('🔒 锁定'))}</button>
  </div>`;
  body+=`<div class="prop-card">
   <div class="prop-subhead"><span>${esc(tr('外形与尺寸'))}</span><small>${Math.round(w)} × ${Math.round(h)}</small></div>
   <div class="prop-shape-row">
    ${[['rect','长桌/矩形'],['circle','圆桌'],['chair','椅子'],['platform','平台']].map(([k,lbl])=>`<button type="button" data-action="prop-shape:${esc(en.id)}:${k}" class="${shape===k?'selected':''}">${esc(tr(lbl))}</button>`).join('')}
   </div>
   <div class="two">
    <label class="field"><span>${esc(tr('宽 W'))}</span><input type="number" min="3" max="200" step="1" data-prop-dim="width" data-prop-id="${esc(en.id)}" value="${Math.round(w)}"></label>
    <label class="field"><span>${esc(tr('深 H'))}</span><input type="number" min="3" max="200" step="1" data-prop-dim="height" data-prop-id="${esc(en.id)}" value="${Math.round(h)}"></label>
   </div>
   <div class="prop-quick-sizes">
    <span>${esc(tr('快捷尺寸'))}</span>
    <button type="button" class="tiny" data-action="prop-size:${esc(en.id)}:6:6">${esc(tr('小 6×6'))}</button>
    <button type="button" class="tiny" data-action="prop-size:${esc(en.id)}:14:8">${esc(tr('中 14×8'))}</button>
    <button type="button" class="tiny" data-action="prop-size:${esc(en.id)}:22:10">${esc(tr('大 22×10'))}</button>
    <button type="button" class="tiny" data-action="prop-size:${esc(en.id)}:32:12">${esc(tr('宽台 32×12'))}</button>
   </div>
   <div class="prop-angle-row">
    <label class="field"><span>${esc(tr('摆放角度（°）'))}</span><input type="number" step="15" data-prop-angle="${esc(en.id)}" value="${ang}"></label>
    <div class="prop-angle-btns">
     <button type="button" class="tiny" data-action="prop-rot:${esc(en.id)}:-90">-90°</button>
     <button type="button" class="tiny" data-action="prop-rot:${esc(en.id)}:-15">-15°</button>
     <button type="button" class="tiny" data-action="prop-rot-set:${esc(en.id)}:0">0°</button>
     <button type="button" class="tiny" data-action="prop-rot:${esc(en.id)}:15">+15°</button>
     <button type="button" class="tiny" data-action="prop-rot:${esc(en.id)}:90">+90°</button>
    </div>
   </div>
  </div>`;
  if(resting.length){
   body+=`<div class="prop-card"><div class="prop-subhead"><span>${esc(ui`放在上面的随身道具 · ${resting.length}`)}</span></div><div class="prop-resting-list">`+
    resting.map(({prop})=>`<button type="button" class="prop-mini-pill" data-inspect="entity" data-id="${esc(prop.id)}"><span class="entitydot prop-hand-dot" style="background:${safeColor(prop.color)}">${esc(propIconText(prop)||prop.label)}</span><span>${esc(prop.name)}</span></button>`).join('')+`</div></div>`;
  }
  if(initial||e){
   const moveBody=initial
    ? ui`<p class="context-tip">解锁后可直接在舞台上拖动这个大道具，设定开场位置。</p>${humanPositionFields(p)}`
    : (()=>{
     const isCurve=Boolean(m?.points.some(pt=>pt.c1)),isPoly=Boolean(m&&m.points.length>2&&!isCurve),isStraight=Boolean(m&&m.points.length===2&&!isCurve);
     return ui`<div class="route-choice"><button data-action="human-straight" class="${isStraight?'selected':''}">直走</button><button data-action="human-polyline" class="${isPoly?'selected':''}">折线</button><button data-action="human-curve" class="${isCurve?'selected':''}">绕弯</button><button data-action="human-route" ${!m?'disabled':''}>路径节点</button></div><label class="field"><span>迁景 / 移动备注</span><textarea aria-label="本步动作备注" data-human-note="${esc(en.id)}" data-human-cue="${esc(e.cue.id)}" placeholder="例如：换场时由两位黑衣人推到台左。">${esc(m?.notes||'')}</textarea></label>${moveTimingFields(en,e,m)}${humanPositionFields(p)}`;
    })();
   body+=inspectorDisclosure('set-prop-move',initial?tr('开场位置与精确坐标'):tr('本步迁景移动（可选）'),moveBody);
  }
 }else{
  // --- Handheld / Carried Prop Inspector ---
  const st=C.propState(s,q,en.id,t);
  const evs=C.propEventsFor(q,en.id);
  const at=propActionTime();
  const actors=(q.castIds||[]).map(id=>entity(id)).filter(Boolean);
  const setProps=(q.propIds||[]).filter(id=>id!==en.id).map(id=>entity(id)).filter(x=>x&&isSetProp(x));
  const actorOpts=actors.map(a=>`<option value="${esc(a.id)}" ${st.carrierId===a.id?'selected':''}>${esc(displayName(a))}</option>`).join('');
  const otherActorOpts=actors.filter(a=>a.id!==st.carrierId).map(a=>`<option value="${esc(a.id)}">${esc(displayName(a))}</option>`).join('');
  const setOpts=setProps.map(sp=>`<option value="${esc(sp.id)}" ${st.onPropId===sp.id?'selected':''}>${esc(sp.name)}</option>`).join('');

  body+=`<div class="prop-status-banner">
   <span class="prop-status-icon" style="background:${safeColor(en.color)}">${esc(propIconText(en)||en.label)}</span>
   <div><small>${esc(ui`当前时间 ${fmt(t)} 状态`)}</small><b>${esc(propStatusSummary(q,en,t))}</b></div>
  </div>`;

  body+=`<div class="prop-card">
   <div class="prop-subhead"><span>${esc(ui`在 ${fmt(at)} 安排归属 / 递交`)}</span></div>
   <p class="context-tip">${esc(tr('也可直接在舞台上把道具徽章拖到另一位演员身上，或拖到桌子上。'))}</p>
   ${actors.length?`<div class="prop-action-row"><select id="propTargetActor" aria-label="${esc(tr('选择持有演员'))}">${actorOpts}</select><button type="button" class="gold" data-action="prop-assign-actor:${esc(en.id)}">${esc(tr('交给 TA'))}</button></div>`:`<p class="muted" style="font-size:11.5px">${esc(tr('本曲目还没有参演角色。'))}</p>`}
   ${st.state==='carried'&&st.carrierId&&otherActorOpts?`<div class="prop-action-row"><select id="propPassActor" aria-label="${esc(tr('递给哪位演员'))}">${otherActorOpts}</select><button type="button" class="outline" data-action="prop-pass-actor:${esc(en.id)}">${esc(tr('⇄ 递给 TA'))}</button></div>`:''}
   ${setOpts?`<div class="prop-action-row"><select id="propTargetSet" aria-label="${esc(tr('放到哪个大道具上'))}">${setOpts}</select><button type="button" data-action="prop-place-set:${esc(en.id)}">${esc(tr('放到上面'))}</button></div>`:''}
   <div class="row wrap prop-quick-actions">
    <button type="button" data-action="prop-place-stage:${esc(en.id)}">${esc(tr('📍 放到舞台'))}</button>
    <button type="button" data-action="prop-hide-now:${esc(en.id)}">${esc(tr('👁 收起 / 退后台'))}</button>
   </div>
  </div>`;

  const cueRows=evs.map(ev=>`<div class="prop-cue-row ${st.event?.id===ev.id?'active':''}">
   <button type="button" class="prop-cue-jump" data-action="prop-event-jump:${ev.at}" title="${esc(tr('跳到这个时间点'))}"><span>${propEventIcon(ev.action)}</span><b>${fmt(ev.at)}</b><small>${esc(propEventDescription(ev))}</small></button>
   <input type="number" class="prop-cue-time" min="0" step="0.1" value="${ev.at}" data-prop-event-time="${esc(ev.id)}" aria-label="${esc(tr('流转时间秒数'))}">
   <button type="button" class="tiny danger" data-action="prop-event-del:${esc(ev.id)}" aria-label="${esc(tr('删除这条道具流转'))}">×</button>
  </div>`).join('');
  body+=`<div class="prop-card">
   <div class="prop-subhead"><span>${esc(ui`流转时间表 · ${evs.length}`)}</span></div>
   <div class="prop-cue-list">${cueRows||`<p class="muted" style="font-size:11.5px;margin:2px 0">${esc(tr('暂无流转节点；当前一直停留在舞台开场位置。用上方按钮或直接拖动道具徽章即可安排归属与交接。'))}</p>`}</div>
  </div>`;
 }

 const iconField=isHand?`<div class="prop-icon-picker"><span>${esc(tr('图标'))}</span><div class="row wrap">${['✉','🥂','🔫','✒','👑','💐','🧳','📜','🕯','⚔','💼','✦'].map(ic=>`<button type="button" class="tiny ${en.icon===ic?'selected':''}" data-action="prop-set-icon:${esc(en.id)}:${esc(ic)}">${ic}</button>`).join('')}</div></div>`:'';
 const profile=field(tr('角色／道具名称'),'name',en.name)+ui`<div class="two">${field(tr('短标签'),'label',en.label)}${field(tr('颜色'),'color',en.color,'color')}</div>${iconField}<div class="two">${field(tr('起始 X'),'initial.x',q.initial[en.id]?.x,'number','step="0.1"')}${field(tr('起始 Y'),'initial.y',q.initial[en.id]?.y,'number','step="0.1"')}</div>${notesField(en)}<button class="full" data-action="entity-records">${tr('查看这个道具的全部记录')}</button><button class="danger full" data-action="delete-entity">从演出删除对象</button>`;
 const header=`<div class="human-inspector-title"><span class="entitydot ${isHand?'prop-hand-dot':'prop'}" style="background:${safeColor(en.color)}">${esc(isHand?(propIconText(en)||en.label):en.label)}</span><h2>${esc(en.name)}</h2><p>${esc(isHand?tr('随身道具 · 跟随人物流转'):tr('大道具 · 舞台陈设'))}</p></div>`;
 const html=header+kindSwitch+body+inspectorDisclosure('actor-profile',tr('道具资料与长期备注'),profile);
 paintInspector(html);
 return true;
}

function actorPropsInspectorHTML(en,e,initial){
 const q=song(),s=show();if(!q||!s||!en)return '';
 const t=propEditTime(),at=propActionTime();
 const held=C.actorPropsAt(s,q,en.id,t);
 const allHand=(q.propIds||[]).map(id=>s.props.find(p=>p.id===id)).filter(p=>p&&C.propKind(p)==='hand');
 const heldIds=new Set(held.map(x=>x.prop.id));
 const available=allHand.filter(p=>!heldIds.has(p.id));
 const otherActors=(q.castIds||[]).filter(id=>id!==en.id).map(id=>entity(id)).filter(Boolean);
 const setProps=(q.propIds||[]).map(id=>s.props.find(p=>p.id===id)).filter(p=>p&&C.propKind(p)==='set');

 const heldRows=held.map(({prop,propState})=>{
  const isPassing=propState.state==='passing';
  const passOpts=otherActors.map(a=>`<option value="${esc(a.id)}">${esc(displayName(a))}</option>`).join('');
  return `<div class="actor-prop-item">
   <div class="actor-prop-head">
    <button type="button" class="actor-prop-link" data-inspect="entity" data-id="${esc(prop.id)}"><span class="entitydot prop-hand-dot" style="background:${safeColor(prop.color)}">${esc(propIconText(prop)||prop.label)}</span><b>${esc(prop.name)}</b></button>
    <small>${esc(isPassing?tr('交接中'):tr('持有中'))}</small>
   </div>
   <div class="actor-prop-actions">
    ${otherActors.length?`<select class="tiny-select" data-actor-pass-target="${esc(prop.id)}" aria-label="${esc(tr('递给另一位演员'))}">${passOpts}</select><button type="button" class="tiny" data-action="prop-actor-pass:${esc(en.id)}:${esc(prop.id)}">${esc(tr('递给'))}</button>`:''}
    ${setProps.length?`<button type="button" class="tiny" data-action="prop-actor-on-set:${esc(en.id)}:${esc(prop.id)}">${esc(ui`放「${setProps[0].name}」`)}</button>`:''}
    <button type="button" class="tiny" data-action="prop-actor-drop:${esc(en.id)}:${esc(prop.id)}">${esc(tr('放下'))}</button>
    <button type="button" class="tiny" data-action="prop-actor-hide:${esc(en.id)}:${esc(prop.id)}">${esc(tr('收起'))}</button>
   </div>
  </div>`;
 }).join('');

 const pickupRow=available.length
  ? `<div class="prop-action-row"><select id="actorPickupProp" aria-label="${esc(tr('选择要拿起的随身道具'))}">${available.map(p=>`<option value="${esc(p.id)}">${esc((propIconText(p)?propIconText(p)+' ':'')+p.name)}</option>`).join('')}</select><button type="button" class="outline" data-action="prop-actor-pickup:${esc(en.id)}">${esc(tr('✋ 拿起'))}</button></div>`
  : '';

 const inner=(heldRows||`<p class="muted" style="font-size:11.5px;margin:0 0 6px">${esc(ui`在 ${fmt(t)} 未手持道具。`)}</p>`)+pickupRow+`<button type="button" class="full tiny" data-action="prop-quick-add-hand:${esc(en.id)}">${esc(ui`＋ 新建随身道具交给 ${displayName(en)}`)}</button>`;
 const title=held.length?ui`随身道具 · ${held.length}`:tr('随身道具');
 if(held.length){
  return `<details class="advanced-details inspector-fold" data-inspector-fold="actor-props" open><summary>${title}</summary><div class="inspector-fold-body">${inner}</div></details>`;
 }
 return inspectorDisclosure('actor-props',title,inner);
}

// Formation bar helper: if user selects 1 Actor + 1 Handheld Prop -> 1-click "让 A 拿起 B"!
function propFormationBarHTML(){
 if(selected.length!==2)return '';
 const q=song();if(!q)return '';
 const actorId=selected.find(id=>q.castIds.includes(id));
 const handId=selected.find(id=>isHandProp(entity(id)));
 if(!actorId||!handId)return '';
 const actor=entity(actorId),prop=entity(handId);
 return `<span class="formation-sep" aria-hidden="true"></span><button type="button" class="gold" data-action="prop-pair-carry:${esc(actorId)}:${esc(handId)}">${esc(ui`✋ 让 ${displayName(actor)} 拿起「${prop.name}」`)}</button>`;
}

// =========================================================================
// 6. Actor-Bound Timeline Chips & Dragging for Handheld Props
// =========================================================================

function propActorLaneItems(q,actorId,pixelsPerSecond,songEnd,minVisualSec){
 const s=show();if(!s||!q||!Array.isArray(q.propEvents)||!q.propEvents.length)return [];
 const out=[];
 for(const pid of q.propIds||[]){
  const prop=s.props.find(p=>p.id===pid);
  if(!prop||C.propKind(prop)!=='hand')continue;
  const evs=C.propEventsFor(q,pid);
  for(let i=0;i<evs.length;i++){
   const ev=evs[i],nextEv=evs[i+1];
   const nextAt=nextEv?nextEv.at:songEnd;
   if(ev.action==='carry'&&ev.actorId===actorId){
    out.push({kind:'prop',role:'carry',obj:ev,prop,start:ev.at,end:Math.max(ev.at+minVisualSec,nextAt)});
   }else if(ev.action==='pass'&&ev.actorId===actorId){
    out.push({kind:'prop',role:'receive',obj:ev,prop,start:ev.at,end:Math.max(ev.at+minVisualSec,nextAt)});
   }else if(ev.action==='pass'&&ev.fromActorId===actorId){
    const dur=C.finite(ev.duration)&&ev.duration>0?ev.duration:.6;
    out.push({kind:'prop',role:'give',obj:ev,prop,start:ev.at,end:Math.max(ev.at+minVisualSec,ev.at+dur)});
   }
  }
 }
 return out;
}

function propTimelineClipHTML(it,top,pixelsPerSecond,actorId){
 const ev=it.obj,prop=it.prop,icon=propIconText(prop)||'✦';
 const active=inspect.type==='entity'&&inspect.id===prop.id;
 const dur=Math.max(.35,it.end-it.start);
 let caption='';
 if(it.role==='give')caption=`${icon} → ${displayName(entity(ev.actorId))}`;
 else if(it.role==='receive')caption=`${icon} ← ${prop.name}`;
 else caption=`${icon} ${prop.name}`;
 const tip=`${prop.name} · ${propEventDescription(ev)} · ${fmt(ev.at)}`;
 return `<div class="cuebar prop-clip ${it.role==='give'?'prop-give':''} ${active?'active':''}" data-prop-bar="${esc(ev.id)}" data-prop-id="${esc(prop.id)}" data-prop-actor="${esc(actorId)}" role="button" tabindex="0" title="${esc(tip)}" style="top:${top}px;height:26px;left:${ev.at*pixelsPerSecond}px;width:${Math.max(58,dur*pixelsPerSecond)}px;--prop-col:${safeColor(prop.color)}"><span class="clip-caption">${esc(caption)}</span></div>`;
}

function propTimelinePointerDown(ev,bar){
 const evId=bar.dataset.propBar,propId=bar.dataset.propId,q=song();
 const item=(q?.propEvents||[]).find(x=>x.id===evId);
 if(!item)return false;
 ev.preventDefault();
 if(rehearsal){
  pause();
  const aid=bar.dataset.propActor;
  if(aid&&q.castIds.includes(aid))focusActor=aid;
  seek(item.at);renderAll();return true;
 }
 pause();
 selected=[propId];inspect={type:'entity',id:propId};
 const viewport=$('#bottomContent'),metrics=timelineMetrics(),origin=ev.clientX,initialScroll=viewport.scrollLeft;
 const origAt=item.at;
 let started=false;
 renderAll();
 const onMove=event=>{
  if(!started&&Math.abs(event.clientX-origin)<3)return;
  if(!started){snapshot();started=true;}
  const delta=(event.clientX-origin+viewport.scrollLeft-initialScroll)/metrics.pixelsPerSecond;
  item.at=Math.max(0,timeRound(origAt+delta));
  q.propEvents.sort((a,b)=>a.at-b.at);
  changed();renderTimeline();renderInspector();renderStage();updateTransport();
 };
 const finish=()=>{
  document.removeEventListener('pointermove',onMove);
  document.removeEventListener('pointerup',finish);
  document.removeEventListener('pointercancel',finish);
  if(started)renderAll();
 };
 document.addEventListener('pointermove',onMove);
 document.addEventListener('pointerup',finish,{once:true});
 document.addEventListener('pointercancel',finish,{once:true});
 return true;
}

// =========================================================================
// 7. Walkthrough Rehearsal HUD (Actor's Held Props & Upcoming Handoff Cue)
// =========================================================================

function rehearsalActorPropsHTML(q,actorId,t){
 const s=show();if(!s||!q||!actorId)return '';
 const held=C.actorPropsAt(s,q,actorId,t);
 const upcoming=C.actorPropEvents(q,actorId).find(ev=>ev.at>t+.05);
 if(!held.length&&!upcoming)return '';
 const heldPills=held.map(({prop})=>`<span class="rehearsal-prop-pill" style="--prop-col:${safeColor(prop.color)}">${esc((propIconText(prop)?propIconText(prop)+' ':'')+prop.name)}</span>`).join('');
 let nextLine='';
 if(upcoming){
  const prop=entity(upcoming.propId);
  const rem=(upcoming.at-t).toFixed(1);
  let desc='';
  if(upcoming.action==='pass'&&upcoming.fromActorId===actorId)desc=ui`将「${prop?.name||''}」递给 ${displayName(entity(upcoming.actorId))}`;
  else if(upcoming.action==='pass'&&upcoming.actorId===actorId)desc=ui`从 ${displayName(entity(upcoming.fromActorId))} 接过「${prop?.name||''}」`;
  else desc=ui`拿起「${prop?.name||''}」`;
  nextLine=`<div class="rehearsal-prop-next"><b>${rem} ${esc(tr('秒后'))}</b> · ${esc(desc)}</div>`;
 }
 return `<div class="rehearsal-props-card"><div class="rehearsal-props-head"><span>${esc(tr('随身道具'))}</span>${held.length?`<small>${held.length}</small>`:''}</div>${held.length?`<div class="rehearsal-prop-pills">${heldPills}</div>`:`<div class="muted" style="font-size:11.5px">${esc(tr('当前空手'))}</div>`}${nextLine}</div>`;
}

// =========================================================================
// 8. Action Dispatcher & Input Listeners
// =========================================================================

async function propsAction(a){
 if(!a.startsWith('prop-'))return false;
 const q=song(),s=show();
 if(a==='prop-add-set'){if(canEdit())addPropDialog('set');return true;}
 if(a==='prop-add-hand'){if(canEdit())addPropDialog('hand');return true;}
 if(a.startsWith('prop-quick-add-hand:')){if(canEdit())addPropDialog('hand',a.slice('prop-quick-add-hand:'.length));return true;}
 if(a.startsWith('prop-event-jump:')){const at=Number(a.slice('prop-event-jump:'.length));if(C.finite(at)){pause();seek(at);renderAll();}return true;}
 if(!canEdit())return true;

 if(a.startsWith('prop-lock:')){togglePropLock(a.slice('prop-lock:'.length));return true;}
 if(a.startsWith('prop-kind-set:')){switchPropKind(a.slice('prop-kind-set:'.length),'set');return true;}
 if(a.startsWith('prop-kind-hand:')){switchPropKind(a.slice('prop-kind-hand:'.length),'hand');return true;}
 if(a.startsWith('prop-shape:')){
  const [,pid,shape]=a.split(':');const en=s.props.find(p=>p.id===pid);
  if(en&&['rect','circle','chair','platform'].includes(shape)){
   mutate(()=>{
    en.shape=shape;
    if(!C.finite(en.width)||!C.finite(en.height)){
     const def=PROP_SET_PRESETS.find(p=>p.shape===shape)||PROP_SET_PRESETS[0];
     en.width=def.width;en.height=def.height;
    }
   },false);renderAll();
  }
  return true;
 }
 if(a.startsWith('prop-size:')){
  const [,pid,rw,rh]=a.split(':');const en=s.props.find(p=>p.id===pid);
  if(en){mutate(()=>{en.width=Math.max(3,Number(rw)||12);en.height=Math.max(3,Number(rh)||8);},false);renderAll();}
  return true;
 }
 if(a.startsWith('prop-rot:')){
  const [,pid,delta]=a.split(':');const en=s.props.find(p=>p.id===pid);
  if(en)setSetPropAngle(pid,C.propAngle(q,en,propEditTime())+(Number(delta)||0));
  return true;
 }
 if(a.startsWith('prop-rot-set:')){
  const [,pid,val]=a.split(':');setSetPropAngle(pid,Number(val)||0);return true;
 }
 if(a.startsWith('prop-set-icon:')){
  const rest=a.slice('prop-set-icon:'.length),idx=rest.indexOf(':');
  const pid=rest.slice(0,idx),icon=rest.slice(idx+1),en=s.props.find(p=>p.id===pid);
  if(en){mutate(()=>{en.icon=icon;},false);renderAll();}
  return true;
 }
 if(a.startsWith('prop-assign-actor:')){
  const pid=a.slice('prop-assign-actor:'.length),aid=$('#propTargetActor')?.value;
  if(aid){setPropEventAt(q,pid,propActionTime(),{action:'carry',actorId:aid});renderAll();toast(ui`已交给 ${displayName(entity(aid))}。`);}
  return true;
 }
 if(a.startsWith('prop-pass-actor:')){
  const pid=a.slice('prop-pass-actor:'.length),toId=$('#propPassActor')?.value;
  const st=C.propState(s,q,pid,propEditTime());
  if(toId){setPropEventAt(q,pid,propActionTime(),{action:'pass',fromActorId:st.carrierId||undefined,actorId:toId,duration:.6});renderAll();toast(ui`已安排递给 ${displayName(entity(toId))}。`);}
  return true;
 }
 if(a.startsWith('prop-place-set:')){
  const pid=a.slice('prop-place-set:'.length),hostId=$('#propTargetSet')?.value;
  if(hostId){setPropEventAt(q,pid,propActionTime(),{action:'place',onPropId:hostId,x:0,y:0});renderAll();toast(ui`已放到「${entity(hostId)?.name||''}」上。`);}
  return true;
 }
 if(a.startsWith('prop-place-stage:')){
  const pid=a.slice('prop-place-stage:'.length);
  const st=C.propState(s,q,pid,propEditTime()),pt=st.pos||q.initial[pid]||{x:0,y:0};
  setPropEventAt(q,pid,propActionTime(),{action:'place',x:propRound1(pt.x),y:propRound1(pt.y)});
  renderAll();toast(tr('已放到舞台当前位置，可直接拖动调整。'));
  return true;
 }
 if(a.startsWith('prop-hide-now:')){
  const pid=a.slice('prop-hide-now:'.length);
  setPropEventAt(q,pid,propActionTime(),{action:'hide'});
  renderAll();toast(tr('已在此时间点收起道具。'));
  return true;
 }
 if(a.startsWith('prop-event-del:')){deletePropEventById(a.slice('prop-event-del:'.length));return true;}
 if(a.startsWith('prop-pair-carry:')){
  const [,aid,pid]=a.split(':');
  setPropEventAt(q,pid,propActionTime(),{action:'carry',actorId:aid});
  selected=[aid];inspect={type:'entity',id:aid};renderAll();
  toast(ui`已让 ${displayName(entity(aid))} 拿起「${entity(pid)?.name||''}」。`);
  return true;
 }
 if(a.startsWith('prop-actor-pickup:')){
  const aid=a.slice('prop-actor-pickup:'.length),pid=$('#actorPickupProp')?.value;
  if(pid){setPropEventAt(q,pid,propActionTime(),{action:'carry',actorId:aid});renderAll();toast(ui`${displayName(entity(aid))} 已拿起「${entity(pid)?.name||''}」。`);}
  return true;
 }
 if(a.startsWith('prop-actor-pass:')){
  const [,fromId,pid]=a.split(':');
  const escapedPid=typeof CSS!=='undefined'&&CSS.escape?CSS.escape(pid):pid;
  const sel=document.querySelector(`[data-actor-pass-target="${escapedPid}"]`);
  const toId=sel?.value;
  if(toId){setPropEventAt(q,pid,propActionTime(),{action:'pass',fromActorId:fromId,actorId:toId,duration:.6});renderAll();toast(ui`已安排递给 ${displayName(entity(toId))}。`);}
  return true;
 }
 if(a.startsWith('prop-actor-on-set:')){
  const [,aid,pid]=a.split(':');
  const sp=(q.propIds||[]).map(id=>s.props.find(p=>p.id===id)).find(p=>p&&C.propKind(p)==='set');
  if(sp){setPropEventAt(q,pid,propActionTime(),{action:'place',onPropId:sp.id,x:0,y:0});renderAll();toast(ui`已放到「${sp.name}」上。`);}
  return true;
 }
 if(a.startsWith('prop-actor-drop:')){
  const [,aid,pid]=a.split(':');
  const ap=viewPosition(aid,q)||{x:0,y:0};
  setPropEventAt(q,pid,propActionTime(),{action:'place',x:propRound1(ap.x+4),y:propRound1(ap.y)});
  renderAll();toast(tr('已将道具放到演员身旁舞台上。'));
  return true;
 }
 if(a.startsWith('prop-actor-hide:')){
  const [,aid,pid]=a.split(':');
  setPropEventAt(q,pid,propActionTime(),{action:'hide'});
  renderAll();toast(tr('已收起道具。'));
  return true;
 }
 return false;
}

document.addEventListener('change',ev=>{
 const input=ev.target;
 if(input.matches('[data-prop-dim]')){
  const pid=input.dataset.propId,key=input.dataset.propDim,val=Number(input.value);
  const en=show()?.props?.find(p=>p.id===pid);
  if(en&&C.finite(val)&&val>=3&&val<=200){mutate(()=>{en[key]=Math.round(val*10)/10;},false);renderAll();}
 }else if(input.matches('[data-prop-angle]')){
  const pid=input.dataset.propAngle,val=Number(input.value);
  if(C.finite(val))setSetPropAngle(pid,val);
 }else if(input.matches('[data-prop-event-time]')){
  const evId=input.dataset.propEventTime,val=Number(input.value);
  const item=(song()?.propEvents||[]).find(x=>x.id===evId);
  if(item&&C.finite(val)&&val>=0){mutate(()=>{item.at=timeRound(val);song().propEvents.sort((a,b)=>a.at-b.at);},false);renderAll();}
 }
});
