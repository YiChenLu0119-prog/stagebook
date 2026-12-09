/* Timeline view state does not change the saved show unless a clip is edited. */
const TIMELINE_LABEL=120;
let timelineZoom=1,timelineDrag=null,timelineScrub=null;
let timelineSelectedOnly=false;
const timelineRanges=new Map();
let timelineGesture=null;
const timeRound=n=>Math.round(n*10)/10;
function timelineRange(){
 const key=showId+'/'+songId;let range=timelineRanges.get(key);
 if(!range){const span=!song().duration&&!audioDuration?Math.max(60,time()):time();range={span,end:span};timelineRanges.set(key,range);}
 return range;
}
function ensureTimelineRange(at){const range=timelineRange();if(at>Math.max(range.end,time()))range.end=Math.ceil((at+4)/30)*30;}
function timelineMetrics(){
 const viewport=$('#bottomContent'),range=timelineRange(),total=Math.max(range.end,time(),current),width=Math.max(240,viewport.clientWidth-TIMELINE_LABEL);
 return{total,pixelsPerSecond:timelineDrag?.pixelsPerSecond||width/range.span*timelineZoom};
}
function timelineRulerTicks(total,pixelsPerSecond,inset=0){
 const step=Math.max(total/2000,[.1,.2,.5,1,2,5,10,15,30,60,120,300,600,1800].find(n=>n*pixelsPerSecond>=65)||10**Math.ceil(Math.log10(65/pixelsPerSecond)));
 let html='';
 for(let t=0;t<=total;t+=step)html+=`<span class="tick" style="left:${inset+t*pixelsPerSecond}px">${fmt(t,step<1?1:0)}</span>`;
 return html;
}
function renderTimeline(){
 const viewport=$('#bottomContent'),scrollLeft=viewport.scrollLeft,scrollTop=viewport.scrollTop,{total,pixelsPerSecond}=timelineMetrics(),q=song();
 const width=TIMELINE_LABEL+total*pixelsPerSecond;
 let html=`<div class="timeline clip-timeline" style="width:${width}px"><div class="ruler" data-seek="true">${timelineRulerTicks(total,pixelsPerSecond)}`;
 html+='</div>'+timelineLoopMarkup(total,pixelsPerSecond);const events=C.events(q);
 const clip=(e,m,color)=>{const span=m?C.moveEvent(e,m):e,active=selectedCue===e.cue.id&&(!m||selected.includes(m.entityId)),name=m?displayName(entity(m.entityId)):e.cue.title;
  return ui`<div class="cuebar ${m?'actor-clip':'step-clip'} ${active?'active':''}" data-timeline-bar="${m?'move':'cue'}" data-cue="${esc(e.cue.id)}" ${m?`data-move="${esc(m.id)}"`:''} role="button" tabindex="0" aria-label="${esc(name)}，${fmt(span.start)}开始，持续${span.duration}秒" title="${esc(name)} · ${fmt(span.start)}–${fmt(span.end)}${rehearsal?'':tr(' · 拖动移动，拖两端调整时长')}" style="left:${span.start*pixelsPerSecond}px;width:${Math.max(14,span.duration*pixelsPerSecond)}px;background:${color}">${m||q.mode==='timed'?tr('<span class="clip-edge left-edge" data-timeline-edge="left" title="拖动调整开始时间"></span>'):''}<span class="clip-caption">${esc(m?m.notes||e.cue.title:e.cue.title)}</span><span class="clip-edge right-edge" data-timeline-edge="right" title="拖动调整结束时间"></span></div>`;
 };
 html+=tr('<div class="lane"><div class="lanename">走台步骤</div><div class="lanetrack" data-seek="true">')+events.map(e=>clip(e,null,'#8b7046')).join('')+'</div></div>';
 const entities=activeEntities().filter(en=>{
  if(!show().props.some(p=>p.id===en.id))return true;
  if(C.propKind(en)!=='hand')return true;
  return events.some(e=>e.cue.moves.some(m=>m.entityId===en.id));
 }),selection=!rehearsal&&timelineSelectedOnly?entities.filter(en=>selected.includes(en.id)):[];
 for(const en of selection.length?selection:entities){
  const isFocus=rehearsal?en.id===focusActor:selected.includes(en.id),isProp=show().props.some(p=>p.id===en.id);
  const moveEntries=events.flatMap(e=>e.cue.moves.filter(m=>m.entityId===en.id).map(m=>({e,m,span:C.moveEvent(e,m)})));
  const moveBars=moveEntries.map(({e,m})=>clip(e,m,safeColor(en.color))).join('');
  const detail=typeof choreoActorLaneClips==='function'?choreoActorLaneClips(q,en.id,pixelsPerSecond,moveEntries.map(x=>x.span)):{html:'',minHeight:0};
  const laneStyle=detail.minHeight?` style="min-height:${detail.minHeight}px"`:'';
  html+=`<div class="lane${isFocus?' focus-actor':''}"${laneStyle}><div class="lanename" data-entity="${esc(en.id)}" title="${esc(en.name)}"><span class="lane-dot${isProp?' prop':''}" style="background:${safeColor(en.color)}" aria-hidden="true"></span><span class="lane-title">${esc(en.label)} · ${esc(en.name)}</span></div><div class="lanetrack" data-seek="true"${laneStyle}>${moveBars}${detail.html}</div></div>`;
 }
 const scrubLabel=esc(tr('拖动播放指针'));
 html+=`<div class="playhead" id="playhead"><button type="button" class="playhead-handle" data-scrub-handle role="slider" aria-label="${scrubLabel}" title="${scrubLabel}" aria-valuemin="0"></button></div></div>`;
 viewport.innerHTML=html;viewport.scrollLeft=scrollLeft;viewport.scrollTop=scrollTop;
 const filter=$('#timelineSelectedOnly'),copy=$('#timelineCopyAtPlayhead');
 filter.classList.toggle('hidden',rehearsal);
 filter.classList.toggle('selected',timelineSelectedOnly);
 filter.setAttribute('aria-pressed',String(timelineSelectedOnly));
 copy.classList.toggle('hidden',rehearsal);
 copy.disabled=!events.length;
 $('#timelineZoom').value=Math.log2(timelineZoom);$('#timelineZoomLabel').textContent=(Math.round(timelineZoom*10)/10)+'×';updatePlayhead();
}
function setTimelineZoom(value,anchor){
 const viewport=$('#bottomContent'),old=timelineMetrics(),cursorX=TIMELINE_LABEL+current*old.pixelsPerSecond-viewport.scrollLeft,x=anchor??(cursorX>=TIMELINE_LABEL&&cursorX<=viewport.clientWidth?cursorX:viewport.clientWidth/2),at=anchor===undefined?current:(viewport.scrollLeft+x-TIMELINE_LABEL)/old.pixelsPerSecond;
 timelineZoom=Math.max(.125,Math.min(128,value));renderTimeline();const next=timelineMetrics();viewport.scrollLeft=Math.max(0,at*next.pixelsPerSecond+TIMELINE_LABEL-x);
}
function revealTimelineCursor(){
 if(bottomTab!=='timeline')return;const viewport=$('#bottomContent'),x=TIMELINE_LABEL+current*timelineMetrics().pixelsPerSecond;
 if(x<viewport.scrollLeft+TIMELINE_LABEL||x>viewport.scrollLeft+viewport.clientWidth-20)viewport.scrollLeft=Math.max(0,x-viewport.clientWidth/2);
}
function timelineAction(a){
 if(!a.startsWith('timeline-'))return false;
 if(a==='timeline-zoom-out')setTimelineZoom(timelineZoom/1.4);
 if(a==='timeline-zoom-in')setTimelineZoom(timelineZoom*1.4);
 if(a==='timeline-fit'){const range=timelineRange();range.span=range.end=Math.max(!song().duration&&!audioDuration?60:1,time(),current);setTimelineZoom(1);$('#bottomContent').scrollLeft=0;}
 if(a==='timeline-extend'){const range=timelineRange();range.end=Math.max(range.end,time())+30;renderTimeline();$('#bottomContent').scrollLeft=TIMELINE_LABEL+range.end*timelineMetrics().pixelsPerSecond-$('#bottomContent').clientWidth;}
 if(a==='timeline-selected-only'&&!rehearsal){timelineSelectedOnly=!timelineSelectedOnly;renderTimeline();}
 return true;
}
function timelineEditValues(base,edge,delta,isMove,mode){
 const start=base.start,duration=base.duration,end=start+duration;
 if(isMove){
  if(edge==='left'){const next=Math.max(base.cueStart,Math.min(end-.1,Math.max(base.cueStart,start+delta)));return{startOffset:timeRound(next-base.cueStart),duration:Math.max(.1,timeRound(end-next))};}
  if(edge==='right')return{startOffset:timeRound(start-base.cueStart),duration:Math.max(.1,timeRound(duration+delta))};
  return{startOffset:Math.max(0,timeRound(start-base.cueStart+delta)),duration};
 }
 if(edge==='right')return{duration:Math.max(.1,timeRound(duration+delta))};
 if(mode==='steps')return{};
 if(edge==='left'){const next=Math.max(0,Math.min(end-.1,Math.max(0,start+delta)));return{at:timeRound(next),duration:Math.max(.1,timeRound(end-next))};}
 return{at:Math.max(0,timeRound(start+delta))};
}
function moveTimingFields(en,event,move){
 const t=C.moveEvent(event,move||{}),custom=move&&(move.startOffset!==undefined||move.duration!==undefined);
 return ui`<section class="move-timing"><div class="move-timing-heading"><b>移动时间</b><button data-action="timeline-follow-step" id="moveTimingReset" ${custom?'':'disabled'}>跟随步骤</button></div><div class="two"><label class="field"><span>本步开始后（秒）</span><input aria-label="演员开始移动的延迟秒数" data-move-time="startOffset" type="number" min="0" step="0.1" value="${move?.startOffset??0}"></label><label class="field"><span>移动用时（秒）</span><input aria-label="演员移动时长秒数" data-move-time="duration" type="number" min="0" step="0.1" value="${t.duration}"></label></div><p id="moveTimingSummary" class="context-tip">${moveTimingSummary(event,move||{})}</p></section>`;
}
function moveTimingSummary(e,m){const t=C.moveEvent(e,m);return ui`时间轴 ${fmt(t.start)} → ${fmt(t.end)}${t.end>e.end+.01?tr(' · 延续到本步之后'):''}`;}
function focusTimelineBar(cueId,moveId){const bar=$$('[data-timeline-bar]').find(n=>n.dataset.cue===cueId&&(n.dataset.move||'')===(moveId||''));bar?.focus({preventScroll:true});}
function findTimelineSelection(bar){
 const e=C.events(song()).find(e=>e.cue.id===bar.dataset.cue);if(!e)return null;
 const move=bar.dataset.move?e.cue.moves.find(m=>m.id===bar.dataset.move):null;return{e,move};
}
$('#timelineZoom').addEventListener('input',e=>setTimelineZoom(2**Number(e.target.value)));
let timelinePointerX=null,timelineTouchPinch=null,nativePinchState=null;
const handledTimelineGestures=new WeakSet(),handledTouchPinches=new WeakSet();
function timelineAnchorX(clientX,rect){
 const raw=Number.isFinite(clientX)&&clientX>0?clientX:(Number.isFinite(timelinePointerX)?timelinePointerX:rect.left+rect.width/2);
 return Math.max(TIMELINE_LABEL,Math.min(rect.width,raw-rect.left));
}
function clearTimelineGesture(){
 if(timelineGesture?.cleanup)timelineGesture.cleanup();
 timelineGesture=null;
}
function handleTimelineGestureChange(e){
 if(!timelineGesture||(e&&handledTimelineGestures.has(e)))return;
 if(e)handledTimelineGestures.add(e);
 e.preventDefault?.();
 timelineGesture.at=performance.now();
 if(Number.isFinite(e.scale)&&e.scale>0)setTimelineZoom(timelineGesture.zoom*e.scale,timelineGesture.x);
}
function handleTimelineGestureEnd(e){
 if(!timelineGesture||(e&&handledTimelineGestures.has(e)))return;
 if(e){handledTimelineGestures.add(e);e.preventDefault?.();}
 clearTimelineGesture();
}
$('#bottomPanel').addEventListener('pointermove',e=>{if(Number.isFinite(e.clientX))timelinePointerX=e.clientX;},{passive:true});
$('#bottomPanel').addEventListener('wheel',e=>{
 if(bottomTab!=='timeline'||!(e.ctrlKey||e.metaKey))return;e.preventDefault();
 if(timelineGesture){
  if(performance.now()-timelineGesture.at<1500)return;
  clearTimelineGesture();
 }
 const rect=$('#bottomContent').getBoundingClientRect(),delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?rect.width:1);
 if(!delta)return;
 setTimelineZoom(timelineZoom*Math.exp(-Math.max(-100,Math.min(100,delta))*.008),Math.max(TIMELINE_LABEL,Math.min(rect.width,e.clientX-rect.left)));
},{passive:false});
$('#bottomPanel').addEventListener('gesturestart',e=>{
 if(bottomTab!=='timeline')return;e.preventDefault();
 clearTimelineGesture();
 const rect=$('#bottomContent').getBoundingClientRect(),target=e.target;
 const anchor=Number.isFinite(e.clientX)&&(e.clientX>0||!Number.isFinite(timelinePointerX))?Math.max(TIMELINE_LABEL,Math.min(rect.width,e.clientX-rect.left)):timelineAnchorX(e.clientX,rect);
 let cleanup=null;
 // WebKit dispatches gesturechange/gestureend to the gesturestart target;
 // rebuilding innerHTML during renderTimeline() detaches child targets so events stop bubbling!
 // Attach temporary listeners directly on the original target so pinch stays smooth across rebuilds.
 if(target&&target!==$('#bottomPanel')&&typeof target.addEventListener==='function'){
  target.addEventListener('gesturechange',handleTimelineGestureChange,{passive:false});
  target.addEventListener('gestureend',handleTimelineGestureEnd,{passive:false});
  target.addEventListener('gesturecancel',handleTimelineGestureEnd,{passive:false});
  cleanup=()=>{
   target.removeEventListener('gesturechange',handleTimelineGestureChange);
   target.removeEventListener('gestureend',handleTimelineGestureEnd);
   target.removeEventListener('gesturecancel',handleTimelineGestureEnd);
  };
 }
 timelineGesture={zoom:timelineZoom,x:anchor,at:performance.now(),cleanup};
},{passive:false});
$('#bottomPanel').addEventListener('gesturechange',handleTimelineGestureChange,{passive:false});
$('#bottomPanel').addEventListener('gestureend',handleTimelineGestureEnd,{passive:false});
$('#bottomPanel').addEventListener('gesturecancel',handleTimelineGestureEnd,{passive:false});
window.addEventListener?.('gestureend',handleTimelineGestureEnd,{passive:false});
window.addEventListener?.('gesturecancel',handleTimelineGestureEnd,{passive:false});
window.addEventListener?.('blur',()=>{clearTimelineGesture();nativePinchState=null;});
function clearTouchPinch(){
 if(timelineTouchPinch?.cleanup)timelineTouchPinch.cleanup();
 timelineTouchPinch=null;
}
function handleTouchPinchMove(e){
 if(!timelineTouchPinch||!e||handledTouchPinches.has(e)||!e.touches||e.touches.length<2)return;
 handledTouchPinches.add(e);
 e.preventDefault?.();
 const [t1,t2]=e.touches,dist=Math.hypot(t2.clientX-t1.clientX,t2.clientY-t1.clientY);
 if(dist>4&&timelineTouchPinch.dist>4){
  const rect=$('#bottomContent').getBoundingClientRect();
  const midX=(t1.clientX+t2.clientX)/2;
  setTimelineZoom(timelineTouchPinch.zoom*(dist/timelineTouchPinch.dist),Math.max(TIMELINE_LABEL,Math.min(rect.width,midX-rect.left)));
 }
}
function handleTouchPinchEnd(e){
 if(!timelineTouchPinch)return;
 if(!e?.touches||e.touches.length<2)clearTouchPinch();
}
$('#bottomPanel').addEventListener('touchstart',e=>{
 if(bottomTab!=='timeline'||!e.touches||e.touches.length!==2)return;
 clearTouchPinch();
 const [t1,t2]=e.touches,dist=Math.hypot(t2.clientX-t1.clientX,t2.clientY-t1.clientY);
 if(dist<=4)return;
 const target=e.target;
 let cleanup=null;
 if(target&&target!==$('#bottomPanel')&&typeof target.addEventListener==='function'){
  target.addEventListener('touchmove',handleTouchPinchMove,{passive:false});
  target.addEventListener('touchend',handleTouchPinchEnd,{passive:true});
  target.addEventListener('touchcancel',handleTouchPinchEnd,{passive:true});
  cleanup=()=>{
   target.removeEventListener('touchmove',handleTouchPinchMove);
   target.removeEventListener('touchend',handleTouchPinchEnd);
   target.removeEventListener('touchcancel',handleTouchPinchEnd);
  };
 }
 timelineTouchPinch={zoom:timelineZoom,dist,cleanup};
},{passive:true});
$('#bottomPanel').addEventListener('touchmove',handleTouchPinchMove,{passive:false});
$('#bottomPanel').addEventListener('touchend',handleTouchPinchEnd,{passive:true});
$('#bottomPanel').addEventListener('touchcancel',handleTouchPinchEnd,{passive:true});
window.__stagebookTrackpadPinch=(phase,magnification,clientX,clientY)=>{
 if(!Number.isFinite(magnification))return false;
 const now=performance.now();
 if(phase==='ended'||phase==='cancelled'){nativePinchState=null;return true;}
 if(phase==='began'||!nativePinchState||now-nativePinchState.at>1500){
  const hit=el=>{if(!el)return false;const r=el.getBoundingClientRect(),right=r.right??(r.left+r.width),bottom=r.bottom??(r.top+r.height);return r.width>0&&r.height>0&&clientX>=r.left&&clientX<=right&&clientY>=r.top&&clientY<=bottom;};
  if(bottomTab==='timeline'&&hit($('#bottomPanel'))){
   nativePinchState={kind:'timeline',at:now};
  }else if(typeof reminderOpen!=='undefined'&&reminderOpen&&hit($('#reminderRail'))){
   nativePinchState={kind:'reminder',at:now};
  }else if(hit($('#stageWrap'))){
   nativePinchState={kind:'stage',at:now};
  }else{
   nativePinchState=null;
   return false;
  }
 }
 nativePinchState.at=now;
 if(Math.abs(magnification)<1e-5)return true;
 const factor=Math.exp(Math.max(-.8,Math.min(.8,magnification))*1.6);
 if(nativePinchState.kind==='timeline'&&bottomTab==='timeline'){
  const rect=$('#bottomContent').getBoundingClientRect();
  const anchor=Math.max(TIMELINE_LABEL,Math.min(rect.width,clientX-rect.left));
  setTimelineZoom(timelineZoom*factor,anchor);
  return true;
 }
 if(nativePinchState.kind==='reminder'&&typeof setReminderRailZoom==='function'){
  const rect=$('#reminderRail').getBoundingClientRect();
  setReminderRailZoom(reminderRailZoom*factor,Math.max(0,Math.min(rect.width,clientX-rect.left)));
  return true;
 }
 if(nativePinchState.kind==='stage'&&typeof renderStage==='function'){
  zoom=Math.max(.5,Math.min(3,zoom*factor));
  renderStage();
  return true;
 }
 return false;
};
function timelineScrubTime(clientX,offset=0){
 const viewport=$('#bottomContent'),rect=viewport.getBoundingClientRect(),metrics=timelineMetrics();
 const x=Math.min(rect.right,Math.max(rect.left,clientX));
 return Math.max(0,Math.min(rehearsal?time():metrics.total,(x-rect.left+viewport.scrollLeft-TIMELINE_LABEL)/metrics.pixelsPerSecond+offset));
}
function finishTimelineScrub(ev){
 if(!timelineScrub||ev.pointerId!==timelineScrub.pointerId)return;
 const scrub=timelineScrub;
 timelineScrub=null;
 if(song()!==scrub.song||bottomTab!=='timeline')return;
 seek(ev.type==='pointerup'?timelineScrubTime(ev.clientX,scrub.offset):current);
 if(scrub.handle)$('#playhead [data-scrub-handle]')?.focus({preventScroll:true});
}
$('#bottomContent').addEventListener('pointerdown',ev=>{
 if(bottomTab!=='timeline'||ev.button!==0||timelineScrub||timelineDrag)return;
 const cBar=ev.target.closest('[data-choreo-bar]');
 if(cBar&&typeof choreoTimelinePointerDown==='function'&&choreoTimelinePointerDown(ev,cBar))return;
 const pBar=ev.target.closest('[data-prop-bar]');
 if(pBar&&typeof propTimelinePointerDown==='function'&&propTimelinePointerDown(ev,pBar))return;
 const bar=ev.target.closest('[data-timeline-bar]');
 if(!bar){
  const handle=ev.target.closest('[data-scrub-handle]');
  if(!handle&&!ev.target.closest('[data-seek]'))return;
  ev.preventDefault();pause();singleStepEnd=null;
  const at=timelineScrubTime(ev.clientX);
  timelineScrub={pointerId:ev.pointerId,song:song(),handle:!!handle,offset:handle?current-at:0};
  $('#bottomContent').setPointerCapture(ev.pointerId);
  seek(handle?current:at,{preview:true});
  return;
 }
 const found=findTimelineSelection(bar);if(!found)return;ev.preventDefault();const {e,move}=found;if(rehearsal){pause();selectedCue=e.cue.id;if(move&&song().castIds.includes(move.entityId))focusActor=move.entityId;seek(move?C.moveEvent(e,move).start:e.start);renderAll();return;}pause();selectedCue=e.cue.id;tool='select';stagePhase='end';
 selected=move?[move.entityId]:[];inspect={type:move?'entity':'cue',id:move?.entityId||e.cue.id};
 const viewport=$('#bottomContent'),metrics=timelineMetrics(),base=move?C.moveEvent(e,move):e;
 timelineDrag={pixelsPerSecond:metrics.pixelsPerSecond};const origin=ev.clientX,initialScroll=viewport.scrollLeft,edge=ev.target.closest('[data-timeline-edge]')?.dataset.timelineEdge,mode=song().mode;let started=false,notified=false;
 renderAll();
 const onMove=event=>{
  if(!started&&Math.abs(event.clientX-origin)<3)return;
  if(!move&&mode==='steps'&&edge!=='right'){if(!notified){toast(tr('顺序步骤通过调整时长或前后排序改变时间；演员的色条可独立拖动。'));notified=true;}return;}
  if(!started){snapshot();started=true;}
  const rect=viewport.getBoundingClientRect();if(event.clientX>rect.right-20)viewport.scrollLeft+=15;else if(event.clientX<rect.left+TIMELINE_LABEL+15)viewport.scrollLeft-=15;
  const delta=(event.clientX-origin+viewport.scrollLeft-initialScroll)/metrics.pixelsPerSecond,values=timelineEditValues(base,edge,delta,!!move,mode);
  Object.assign(move||e.cue,values);changed();renderTimeline();renderInspector();renderStage();updateTransport();
 };
 const finish=()=>{document.removeEventListener('pointermove',onMove);document.removeEventListener('pointerup',finish);document.removeEventListener('pointercancel',finish);timelineDrag=null;if(started)renderAll();focusTimelineBar(e.cue.id,move?.id);};
 document.addEventListener('pointermove',onMove);document.addEventListener('pointerup',finish,{once:true});document.addEventListener('pointercancel',finish,{once:true});
});
$('#bottomContent').addEventListener('pointermove',ev=>{
 if(!timelineScrub||timelineScrub.pointerId!==ev.pointerId||song()!==timelineScrub.song||bottomTab!=='timeline')return;
 seek(timelineScrubTime(ev.clientX,timelineScrub.offset),{preview:true});
});
for(const event of ['pointerup','pointercancel','lostpointercapture'])$('#bottomContent').addEventListener(event,finishTimelineScrub);
$('#bottomContent').addEventListener('keydown',ev=>{
 if(ev.target.closest('[data-scrub-handle]')&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(ev.key)){
  ev.preventDefault();ev.stopPropagation();pause();singleStepEnd=null;
  const end=rehearsal?time():timelineMetrics().total;
  const step=(ev.key==='ArrowLeft'||ev.key==='ArrowDown'?-1:1)*(ev.shiftKey?1:.1);
  seek(ev.key==='Home'?0:ev.key==='End'?end:Math.min(end,current+step));
  $('#playhead [data-scrub-handle]')?.focus({preventScroll:true});
  return;
 }
 const bar=ev.target.closest('[data-timeline-bar]');if(rehearsal||!bar||!['ArrowLeft','ArrowRight'].includes(ev.key))return;ev.preventDefault();ev.stopPropagation();const found=findTimelineSelection(bar);if(!found)return;
 const {e,move}=found,delta=(ev.key==='ArrowLeft'?-1:1)*(ev.shiftKey?1:.1),base=move?C.moveEvent(e,move):e;
 if(!move&&song().mode==='steps')return;mutate(()=>Object.assign(move||e.cue,timelineEditValues(base,null,delta,!!move,song().mode)));focusTimelineBar(e.cue.id,move?.id);
});
document.addEventListener('change',ev=>{
 const input=ev.target;if(!input.matches('[data-move-time]'))return;const e=selectedEvent(),id=selected[0];if(!e||selected.length!==1)return;
 const value=Number(input.value);if(input.value===''||!Number.isFinite(value)||value<0){toast(tr('请输入不小于 0 的秒数。'));renderInspector();return;}
 pause();stagePhase='end';
 mutate(()=>{let move=e.cue.moves.find(m=>m.entityId===id);if(!move){C.setDestinations(song(),e.cue.id,{[id]:C.beforeCue(song(),e.cue.id,id)},linkNext);move=e.cue.moves.find(m=>m.entityId===id);}move.startOffset??=0;move.duration??=e.duration;move[input.dataset.moveTime]=value;},false);
 const move=e.cue.moves.find(m=>m.entityId===id);renderEditorBar();$('#moveTimingSummary').textContent=moveTimingSummary(e,move);$('#moveTimingReset').disabled=false;
 issuesCache=C.issues(show(),song());$('#issuesButton').textContent=issuesCache.length?ui`${issuesCache.length} 处待检查`:tr('检查走台');$('#issuesButton').classList.toggle('warning',issuesCache.some(i=>i.level==='error'));renderBottom();renderStage();updateTransport();
});
