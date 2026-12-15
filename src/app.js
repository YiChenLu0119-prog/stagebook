'use strict';
const tr=StageI18n.translate, ui=StageI18n.html;
StageI18n.applyStatic(document);
const C=StageCore, $=s=>document.querySelector(s), $$=s=>[...document.querySelectorAll(s)];
const escapeHTML=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function captureAppTemplate(){
 const template=document.documentElement.cloneNode(true);
 // Keep one live copy of large assets; exports insert their current media separately.
 for(const node of template.querySelectorAll('#embedded-library, #embedded-audio, #embedded-media, #embedded-asset-index'))node.remove();
 return '<!doctype html>\n'+template.outerHTML;
}
const esc=escapeHTML,appHTML=captureAppTemplate();
function setText(el,val){const s=String(val??'');if(el&&el.textContent!==s)el.textContent=s;}
function blurActiveButton(){const ae=document.activeElement;if(ae&&String(ae.tagName||'').toUpperCase()==='BUTTON')ae.blur?.();}
const palette=['#376f7b','#a96c52','#8a718e','#72845a','#c19b4b','#5c7fac','#aa6078','#6e8a83'];
let lib=C.clone(PAYLOAD.demo),showId=lib.shows[0]?.id,songId=lib.shows[0]?.songs[0]?.id;
let current=0,playing=false,playStarting=false,rate=1,audio=new Audio(),audioURL=null,audioDuration=0,lastClock=0,frame=0,countdownTimer=null;
let leftTab='songs',bottomTab='timeline',rehearsal=false,singing=false,lastCastMode='rehearse',focusActor='',tool='select',rotation=0,zoom=1,selected=[],inspect={type:'song',id:songId},selectedCue=null;
let editVersion=0;
let dirty=false,history=[],future=[],historyFiles=[],futureFiles=[],rootDir=null,diskSnapshots=new Map(),resources=new Map(),pendingAssets=new Map(),issuesCache=[],loop=null,lastNoteKey='',restoring=false;
const show=()=>lib.shows.find(s=>s.id===showId), song=()=>show()?.songs.find(s=>s.id===songId), entity=id=>[...(show()?.actors||[]),...(show()?.props||[])].find(e=>e.id===id);
const activeEntities=()=>[...(song()?.castIds||[]),...(song()?.propIds||[])].map(entity).filter(Boolean);
const fmt=(v,dec=1)=>{v=Math.max(0,Number(v)||0);return `${String(Math.floor(v/60)).padStart(2,'0')}:${(v%60).toFixed(dec).padStart(dec?4:2,'0')}`;};
const time=()=>C.total(song()||{cues:[],lyrics:[]},Math.max(audioDuration,typeof StagebookMixer!=='undefined'&&StagebookMixer.isStemsActive()?StagebookMixer.stemDuration():0));
const playbackEnd=()=>reminderOpen?reminderPlaybackEnd():time();
const stepPausesEnabled=()=>show()?.pauseAtSteps!==false;
const displayName=e=>e?.name||e?.label||e?.id||tr('未知对象');
const field=(label,key,value,type='text',extra='')=>`<label class="field"><span>${esc(label)}</span><input data-field="${esc(key)}" type="${type}" value="${esc(value??'')}" ${extra}></label>`;
const notesField=(obj,key='notes')=>ui`<label class="field"><span>自由备注</span><textarea aria-label="自由备注" data-field="${key}" placeholder="动作、眼神、道具去向、排练提醒……">${esc(obj?.[key]||'')}</textarea></label>`;
function toast(s){$('#toast').textContent=s;$('#toast').classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').classList.add('hidden'),4200);}
function modal(title,body){$('#dialog').classList.remove('faq-dialog');$('#dialogTitle').textContent=title;$('#dialogBody').innerHTML=body;if(!$('#dialog').open)$('#dialog').showModal();if(tutorialIndex>=0)positionTutorial();}
function closeModal(){$('#dialog').classList.remove('faq-dialog');$('#dialog').close();}
function confirmAction(message){
 pause();return new Promise(resolve=>{
  const dialog=$('#dialog');let settled=false;
  const finish=value=>{if(settled)return;settled=true;dialog.removeEventListener('cancel',cancel);dialog.removeEventListener('close',closed);dialog.close();resolve(value);};
  const cancel=event=>{event.preventDefault();finish(false);},closed=()=>finish(false);
  modal(tr('请确认'),ui`<p>${esc(message)}</p><div class="dialogactions"><button id="confirmCancel">取消</button><button id="confirmContinue" class="gold">继续</button></div>`);
  $('#confirmCancel').onclick=()=>finish(false);$('#confirmContinue').onclick=()=>finish(true);dialog.addEventListener('cancel',cancel);dialog.addEventListener('close',closed);$('#confirmCancel').focus();
 });
}
function nameDialog(title,label,onCreate,example=''){
 pause();modal(title,ui`<form id="nameForm"><label class="field"><span>${esc(label)}</span><input id="newName" aria-label="${esc(label)}" ${example?'aria-describedby="nameExample"':''} autocomplete="off" maxlength="160"></label>
 ${example?`<p id="nameExample" class="muted">${esc(tr(example))}</p>`:''}<p id="nameError" class="warning" role="status"></p><div class="dialogactions"><button type="button" id="nameCancel">取消</button><button type="submit" class="gold">创建</button></div></form>`);
 $('#nameCancel').onclick=closeModal;$('#nameForm').onsubmit=async event=>{event.preventDefault();const name=$('#newName').value.trim();if(!name){$('#nameError').textContent=tr('请输入名称。');$('#newName').focus();return;}closeModal();try{await onCreate(name);}catch(error){toast(error.message);}};$('#newName').focus();
}
const modeGuideEntries=[
 ['edit','编排','改站位和路线','先摆起始站位，再把播放指针移到要加动作的位置。'],
 ['rehearse','走位排练','看我的走位','选择自己的角色，跟着倒计时和舞台预演下一次移动。'],
 ['sing','练歌','练歌词和声部','选角色标出自己的词，点歌词旁的「我的备注」记进句。'],
 ['song-video','排练视频','看录像复盘','选择曲目，再添加或打开该曲的排练视频。'],
 ['reminder','灯光提示','排提示和倒计时','在时间轴或歌词上定位，再点「＋ 添加提醒」。'],
 ['show','全场联排','串场连播与控台','把全剧所有曲目串成连续时间轴，支持开演体检、试听转场与灯光提词。']
];
function modeGuideDialog(){
 const rows=modeGuideEntries.map(([id,mode,goal,step])=>
  `<li><button data-action="guide-mode:${id}"><strong>${esc(tr(goal))}</strong><span>${esc(tr(mode))}</span><small>${esc(tr(step))}</small></button></li>`
 ).join('');
 modal(tr('从哪里开始'),ui`<ul class="mode-guide-list">${rows}</ul><div class="mode-guide-footer">
  <button class="gold" data-action="faq">常见问题（图文）</button><button data-action="tutorial-start">开始新手教程</button><button data-action="guide-import">打开演出包</button><button data-action="guide-edit-details">详细编排指南</button>
 </div>`);
 $('#dialogBody').querySelector('button')?.focus();
}
function setInterfaceLanguage(language){
 const previous=StageI18n.language;if(language===previous)return;
 const savedStatus=$('#saveState').textContent,savedToast=$('#toast').textContent;
 const scrolls=['#leftContent','#rightPanel','#inspector','#bottomContent','#lyricsList'].map(id=>({id,top:$(id).scrollTop,left:$(id).scrollLeft}));
 if(!StageI18n.setLanguage(language))return;
 audioError=StageI18n.retranslateStatus(audioError,previous);
 closeContextMenu(false);StageI18n.applyStatic(document);renderAll();
 $('#saveState').textContent=StageI18n.retranslateStatus(savedStatus,previous);
 $('#saveState').title=dirty?tr('有未保存修改'):rootDir?tr('保存到')+' '+rootDir.name:tr('已打开');
 $$('[data-action=save]').forEach(button=>{button.textContent=tr(dirty?'保存 ·':'保存');button.title=dirty?tr('有未保存修改'):rootDir?tr('保存到')+' '+rootDir.name:tr('下载演出包');});
 for(const item of scrolls){$(item.id).scrollTop=item.top;$(item.id).scrollLeft=item.left;}
 if(savedToast)$('#toast').textContent=StageI18n.retranslateStatus(savedToast,previous);
 refreshOnboardingLanguage();
 toast(tr('界面语言已切换'));
}
$('#interfaceLanguage').addEventListener('change',event=>setInterfaceLanguage(event.target.value));
function fastClone(v){return typeof structuredClone==='function'?structuredClone(v):C.clone(v);}
function cloneLibraryForUndo(source,full=false){
 if(!source||!Array.isArray(source.shows))return C.clone(source);
 if(full)return fastClone(source);
 return {
  version:source.version,
  ...(source.workspace?{workspace:{...source.workspace}}:{}),
  shows:source.shows.map(s=>{
   if(s.id!==showId)return s;
   const copy={...s};
   if(s.stage)copy.stage=fastClone(s.stage);
   if(s.actors)copy.actors=fastClone(s.actors);
   if(s.props)copy.props=fastClone(s.props);
   if(s.lightingScenes)copy.lightingScenes=fastClone(s.lightingScenes);
   if(s.rehearsalList)copy.rehearsalList=fastClone(s.rehearsalList);
   if(s.handoff)copy.handoff=fastClone(s.handoff);
   if(Array.isArray(s.versions))copy.versions=[...s.versions];
   if(Array.isArray(s.songs))copy.songs=s.songs.map(q=>q.id===songId?fastClone(q):q);
   return copy;
  })
 };
}
function fileSnapshot(){return{resources:new Map(resources),pending:new Map(pendingAssets),root:rootDir,snapshots:new Map(diskSnapshots),parent:typeof appRootDir==='undefined'?null:appRootDir};}
function snapshot(full=false){history.push(cloneLibraryForUndo(lib,full));historyFiles.push(fileSnapshot());if(history.length>45){history.shift();historyFiles.shift();}future=[];futureFiles=[];$$('[data-action=undo]').forEach(b=>b.disabled=false);$$('[data-action=redo]').forEach(b=>b.disabled=true);}
function mutate(fn,render=true,full=false){snapshot(full);fn();changed();if(render)renderAll();}
function changed(){editVersion++;dirty=true;$('#saveState').textContent=tr('未保存');$('#saveState').classList.add('dirty');$$('[data-action=save]').forEach(b=>{b.textContent=tr('保存 ·');b.title=tr('有未保存修改');});clearTimeout(changed.timer);changed.timer=setTimeout(saveDraft,650);if(typeof StagebookStorage!=='undefined')StagebookStorage.scheduleAutoSave?.();renderHandoff();if(typeof StagebookDesktopBridge!=='undefined')StagebookDesktopBridge.syncDesktopState();}
function clean(){dirty=false;$('#saveState').textContent=rootDir?tr('已保存到文件夹'):tr('已下载演出包');$('#saveState').classList.remove('dirty');$$('[data-action=save]').forEach(b=>{b.textContent=tr('保存');b.title=rootDir?tr('保存到 ')+rootDir.name:tr('下载演出包');});saveDraft();if(typeof StagebookDesktopBridge!=='undefined')StagebookDesktopBridge.syncDesktopState();}
function undo(redo=false){
 const geometryContext=['stage','wall','backstage','anchor'].includes(inspect.type)?{...inspect}:null;const routeContext=inspect.type==='move'?{id:inspect.id,node:selectedRouteNode&&{...selectedRouteNode}}:null;closeContextMenu(false);selectedRouteNode=null;lyricEditId=null;pause();const src=redo?future:history,dst=redo?history:future,srcFiles=redo?futureFiles:historyFiles,dstFiles=redo?historyFiles:futureFiles;if(!src.length)return;
 const oldTime=current,oldSong=showId+'/'+songId;
 const oldKey=showId+'/'+songId+'/'+(song()?.audio?.file||''),assetKey=song()?.audio?keyPath()+song().audio.file:null,oldAsset=assetKey&&(pendingAssets.get(assetKey)||resources.get(assetKey));
 dst.push(cloneLibraryForUndo(lib,true));dstFiles.push(fileSnapshot());lib=src.pop();const files=srcFiles.pop();if(files){resources=files.resources;pendingAssets=files.pending;if(rootDir!==files.root)diskSnapshots=files.snapshots;rootDir=files.root;if(typeof appRootDir!=='undefined')appRootDir=files.parent;}
 repairSelection();if(geometryContext){inspect=geometryContext;if(!target())inspect={type:'song',id:songId};selected=[];}if(routeContext&&oldSong===showId+'/'+songId){const cue=song().cues.find(c=>c.moves.some(m=>m.id===routeContext.id)),move=cue?.moves.find(m=>m.id===routeContext.id);if(move){selectedCue=cue.id;selected=[move.entityId];inspect={type:'move',id:move.id};tool='select';stagePhase='end';if(routeContext.node){const index=Math.min(routeContext.node.index,move.points.length-1),key=routeContext.node.key;selectedRouteNode={...routeContext.node,index,key:key==='point'||C.point(move.points[index][key])?key:'point'};}}}if(oldSong===showId+'/'+songId)positionMusicCursor(oldTime);changed();renderAll();const newAssetKey=song()?.audio?keyPath()+song().audio.file:null,newAsset=newAssetKey&&(pendingAssets.get(newAssetKey)||resources.get(newAssetKey));if(oldKey!==showId+'/'+songId+'/'+(song()?.audio?.file||'')||oldAsset!==newAsset||audioState==='loading'||audioImportBusy)loadAudio().then(()=>renderAll());
}

function repairSelection(){if(!show())showId=lib.shows[0]?.id;if(!song())songId=show()?.songs[0]?.id;selected=selected.filter(id=>activeEntities().some(e=>e.id===id));const keepChoreo=(inspect.type==='choreo-fx'&&(song().stageEffects||[]).some(x=>x.id===inspect.id))||(inspect.type==='choreo-link'&&(song().partnerLinks||[]).some(x=>x.id===inspect.id));if(!song().cues.some(c=>c.id===selectedCue)){if(!keepChoreo)prepareHumanScene();}else{stagePhase='end';if(!keepChoreo)inspect=selected.length>1?{type:'group'}:selected.length===1?{type:'entity',id:selected[0]}:{type:'cue',id:selectedCue};}}
function target(){const s=show(),q=song();if(!s||!q)return null;switch(inspect.type){case 'show':return s;case 'stage':return s.stage;case 'song':case 'song-settings':return q;case 'entity':return entity(inspect.id);case 'cue':return q.cues.find(x=>x.id===inspect.id);case 'move':return q.cues.flatMap(x=>x.moves).find(x=>x.id===inspect.id);case 'lyric':return q.lyrics.find(x=>x.id===inspect.id);case 'annotation':return q.annotations.find(x=>x.id===inspect.id);case 'anchor':return s.stage.anchors.find(x=>x.id===inspect.id);case 'wall':return s.stage.walls.find(x=>x.id===inspect.id);case 'backstage':return s.stage.backstage.find(x=>x.id===inspect.id);}}
function inspectObject(type,id){
 if(!rehearsal&&['show','stage','song-settings'].includes(type)&&$('#workspace').classList.contains('stage-focus'))toggleStageFocus();
 if(type!=='move')selectedRouteNode=null;if(['stage','wall','backstage','anchor'].includes(type))selected=[];inspect={type,id};if(type==='entity'){pause();singleStepEnd=null;selected=[id];syncPlaybackContext();inspect={type,id};}if(type==='cue'){selectedCue=id;}if(type==='move'){const c=song().cues.find(c=>c.moves.some(m=>m.id===id));selectedCue=c?.id;selected=[target()?.entityId].filter(Boolean);}if(['cue','move'].includes(type)&&!rehearsal){pause();singleStepEnd=null;stagePhase='end';tool='select';}renderInspector();renderStage();renderBottom();renderEditorBar();updateTransport();renderLyricsDock();if(leftTab!=='songs')renderLeft();}
async function switchSong(id,{continueShow=false}={}){
 if(id===songId)return;
 const previousActor=focusActor;
 saveSongVisit();if(singing)singingSongWillChange();
 if(typeof releaseRefPipUrl==='function')releaseRefPipUrl();
 songId=id;pause({continueShow});resetTransportLoop();selected=[];prepareHumanScene();beginSongVisit(previousActor);
 renderAll();await loadAudio();renderAll();
}
async function switchShow(id){
 if(id===showId)return;
 saveSongVisit();if(singing)singingSongWillChange();
 if(typeof releaseRefPipUrl==='function')releaseRefPipUrl();
 showId=id;songId=show()?.songs[0]?.id;pause();resetTransportLoop();selected=[];prepareHumanScene();beginSongVisit();
 renderAll();await loadAudio();renderAll();
}
function renderAll(){
 if(!song())return;
 syncRouteSelection();if(!playing&&stagePhase==='live')syncPlaybackContext();
 $('#showButton').textContent=(show().title||tr('未命名演出'))+' ▾';$('#songTitle').textContent=song().title;
 $('#songEyebrow').textContent=ui`曲目 ${String(show().songs.indexOf(song())+1).padStart(2,'0')}`;
 $('#songSubtitle').textContent=ui`${song().cues.length} 个步骤`;
 renderSongResume();
 $('#workspace').classList.toggle('rehearsing',rehearsal);$('#reloadButton').disabled=!rootDir;
 $('#reloadButton').title=rootDir?tr('读取 ')+rootDir.name+tr(' 的最新文件'):tr('先通过导入走台连接演出文件夹');
 $$('[data-action=undo]').forEach(b=>b.disabled=!history.length);$$('[data-action=redo]').forEach(b=>b.disabled=!future.length);
 $('#castSummary').textContent=ui`${song().castIds.length} 位角色 · ${song().propIds.length} 件道具`;
 $('#selectedSummary').textContent=selected.length?ui`已选 ${selected.length} 个对象`:tr('自由单位 · 俯视图');
 const isShowOpen=typeof showModeOpen!=='undefined'&&showModeOpen;
 const stageMode=!singing&&!songVideoOpen&&!reminderOpen&&!isShowOpen;
 const castActive=(rehearsal||singing||songVideoOpen)&&!reminderOpen&&!isShowOpen;
 if(singing)lastCastMode='sing';
 else if(songVideoOpen)lastCastMode='song-video';
 else if(rehearsal&&!reminderOpen)lastCastMode='rehearse';
 document.body.classList.toggle('cast-mode-active',castActive);
 $('#castSubBar')?.classList.toggle('hidden',!castActive);
 if($('#castModeTab')){$('#castModeTab').classList.toggle('selected',castActive);$('#castModeTab').setAttribute('aria-pressed',String(castActive));}
 for(const [id,active] of [['editMode',stageMode&&!rehearsal],['rehearseMode',stageMode&&rehearsal]]){
  $('#'+id).classList.toggle('selected',active);
  $('#'+id).setAttribute('aria-pressed',String(active));
 }
 const rolePicker=$('#stageRehearsalRole'),roleVisible=stageMode&&rehearsal&&song().castIds.length>0;
 const rightToggle=$('.workspacebar .right-toggle');
 rightToggle.textContent=tr(rehearsal?'下一次移动':'动作 / 笔记');
 rightToggle.setAttribute('aria-expanded',String($('#workspace').classList.contains('show-right')));
 $('#stageRehearsalRoleField').classList.toggle('hidden',!roleVisible);
 if(roleVisible){
  const options=song().castIds.map(id=>`<option value="${esc(id)}">${esc(displayName(entity(id)))}</option>`).join('');
  if(rolePicker.innerHTML!==options)rolePicker.innerHTML=options;
  if(!song().castIds.includes(focusActor))focusActor=song().castIds[0];
  rolePicker.value=focusActor;
 }
 $('#toolInitial').classList.toggle('selected',tool==='initial');$('#toolSelect').classList.toggle('selected',tool==='select');
 $('#stageHint').textContent=inspect.type==='move'&&!rehearsal?tr('点选经过点后按 Delete 删除 · 右键添加节点'):rehearsal?tr('选择你的角色，跟着音乐排练'):tool==='initial'?tr('拖动演员，摆好开场位置'):stagePhase==='start'?tr('正在查看起点 · 切到「落点」继续编排'):selected.length?tr('拖演员改位置 · 拖路线圆点改弯度'):tr('拖动演员摆位 · Shift 多选');
 issuesCache=C.issues(show(),song());$('#issuesButton').textContent=issuesCache.length?ui`${issuesCache.length} 处待检查`:tr('检查走台');$('#issuesButton').classList.toggle('warning',issuesCache.some(i=>i.level==='error'));
 renderLeft();renderStage();renderInspector();renderBottom();updateTransport();renderEditorBar();renderLyricsDock();renderHandoff();renderSinging();renderSongVideo();renderReminder();if(typeof renderShowMode==='function')renderShowMode();if(typeof StagebookMixer!=='undefined')StagebookMixer.renderMixerStatus();if(typeof renderRefPip==='function')renderRefPip();if(typeof renderStageFormationBar==='function')renderStageFormationBar();if(typeof renderEmptySongCoach==='function')renderEmptySongCoach();if(typeof renderTapEditBar==='function')renderTapEditBar();if(typeof syncWorkspaceViewTransitions==='function')syncWorkspaceViewTransitions();if(typeof StagebookDesktopBridge!=='undefined')StagebookDesktopBridge.syncDesktopState();if(typeof StagebookStorage!=='undefined')StagebookStorage.updateStorageBadge();
}
function renderLeft(){
 const leftContent=$('#leftContent'),leftScroll=leftContent.scrollTop;
 $('#leftTabs').innerHTML=[['songs',tr('曲目')],['actors',tr('角色')],['props',tr('道具')]].map(([k,v])=>`<button data-action="left-${k}" class="${leftTab===k?'selected':''}">${v}</button>`).join('');
 const s=show(),q=song();
 if(leftTab==='songs')leftContent.innerHTML=ui`<div class="sectionlabel">曲目 <span>${s.songs.length}</span><button class="tiny ${rehearsal?'hidden':''}" data-action="add-song">＋ 新建</button></div>`+s.songs.map((q,i)=>`<button class="songcard ${q.id===songId?'active':''}" data-song="${esc(q.id)}" title="${esc(q.title)}" aria-current="${q.id===songId?'true':'false'}"><span class="number">${String(i+1).padStart(2,'0')}</span><span class="songcard-copy"><strong class="song-title-window"><span class="song-title-text">${esc(q.title)}</span></strong><small>${q.cues.length?ui`${q.cues.length} 个步骤`:tr('待编排')}${q.audio?' · ♫':''}</small></span></button>`).join('')+ui`<button class="full muted show-settings" data-action="show-settings">演出设置</button>`;

 else if(leftTab==='props'&&typeof renderPropsSidebarHTML==='function'){
  leftContent.innerHTML=renderPropsSidebarHTML(s,q);
 }else {
 const isActor=leftTab==='actors',list=isActor?s.actors:s.props,ids=isActor?q.castIds:q.propIds;
 leftContent.innerHTML=ui`<div class="sectionlabel">${isActor?tr('全场角色名单'):tr('全场道具')} / ${list.length}<button class="tiny ${rehearsal?'hidden':''}" data-action="add-${isActor?'actor':'prop'}">＋ 添加</button></div><p class="muted ${rehearsal?'hidden':''}" style="font-size:10px">勾选本曲目使用的对象；未勾选者只保留在名单。</p>`+list.map(e=>{
  const deleteLabel=esc(ui`从演出删除 ${e.name}`);
  const remove=isActor&&!rehearsal?`<button class="tiny cast-delete" data-action="delete-actor:${esc(e.id)}" aria-label="${deleteLabel}" title="${deleteLabel}">${tr('删除')}</button>`:'';
  const isActive=rehearsal?e.id===focusActor:selected.includes(e.id);
  return ui`<div class="listitem ${isActive?'active':''}" data-entity="${esc(e.id)}"><input type="checkbox" data-participation="${esc(e.id)}" ${ids.includes(e.id)?'checked':''} ${rehearsal?'disabled':''} aria-label="${esc(e.name)}参与本曲目"><span class="entitydot ${isActor?'':'prop'}" style="background:${safeColor(e.color)}">${esc(e.label)}</span><div class="label"><b title="${esc(e.name)}">${esc(e.name)}</b><span class="listitem-meta"><small class="${ids.includes(e.id)?'in-song':''}">${ids.includes(e.id)?tr('本曲目参演'):tr('未参与本曲目')}</small>${remove}</span></div></div>`;
 }).join('');
 }
 leftContent.scrollTop=leftScroll;
 requestAnimationFrame(updateSongTitleOverflow);
}
function safeColor(s){return /^#[0-9a-f]{3,8}$/i.test(s||'')?s:'#7b8367';}
function stageViewBounds(stage){
 const bounds=[...C.flatten(stage.boundary),...stage.backstage.flatMap(z=>z.points)];
 const width=Math.max(180,...bounds.map(p=>Math.abs(p.x)*2+28)),height=Math.max(115,...bounds.map(p=>Math.abs(p.y)*2+35));
 return {width,height};
}
function stageBackdrop(stage,visualScale,grid=false){
 let html='';
 const labelSize=Math.max(2.1,Math.min(3.0,8.4/visualScale)),halo=Math.max(.52,labelSize*.25);
 const textHalo=`stroke="#f4eee0" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke"`;
 for(const z of stage.backstage)html+=`<path d="${C.path(z.points,true)}" fill="#b7a68728" stroke="#998a6b" stroke-width=".38" stroke-dasharray="1.1 1.1" data-obj="backstage" data-id="${esc(z.id)}"/>`;
 html+=`<path d="${C.path(stage.boundary,true)}" fill="#f6f0e2" stroke="#927d55" stroke-width=".68" data-obj="stage"/>`;
 for(const z of stage.backstage)html+=`<text x="${(Math.min(...z.points.map(p=>p.x))+Math.max(...z.points.map(p=>p.x)))/2}" y="${Math.min(...z.points.map(p=>p.y))-2.4}" text-anchor="middle" fill="#635845" font-size="${labelSize}" font-weight="500" ${textHalo} pointer-events="none">${esc(z.name)}</text>`;
 if(grid)html+=`<path d="${C.path(stage.boundary,true)}" fill="url(#grid)" pointer-events="none"/>`;
 html+=`<path d="M -3.2 0 H 3.2 M 0 -3.2 V 3.2" stroke="#9a8254" stroke-width=".32" opacity=".55" pointer-events="none"/>`;
 for(const w of stage.walls)html+=`<path d="${C.path(w.points)}" fill="none" stroke="#5e503b" stroke-width="1.5" stroke-linecap="round" data-obj="wall" data-id="${esc(w.id)}" style="cursor:pointer"/>`;
 for(const a of stage.anchors)if(C.point(a)){
  const gate=a.kind==='gate',dx=gate?(a.x<0?-2.2:2.2):0,dy=gate?-2:3.6,anchor=gate?(a.x<0?'end':'start'):'middle';
  html+=`<g data-obj="anchor" data-id="${esc(a.id)}" style="cursor:pointer"><path d="M ${a.x-1.2} ${a.y} h 2.4 M ${a.x} ${a.y-1.2} v 2.4" stroke="#8a7043" stroke-width=".42"/><text x="${a.x+dx}" y="${a.y+dy}" text-anchor="${anchor}" fill="#635845" font-size="${labelSize}" font-weight="500" ${textHalo}>${esc(a.name)}</text></g>`;
 }
 return html;
}
function stageAudience(stage,width,height,visualScale){
 const audience=stage.audience||'south';const ax=audience==='west'?-width/2+7:audience==='east'?width/2-7:0,ay=audience==='north'?-height/2+7:audience==='south'?height/2-7:0;
 const labelSize=Math.max(2.1,Math.min(3.1,8.2/visualScale)),halo=Math.max(.52,labelSize*.25);
 return ui`<g transform="translate(${ax} ${ay}) rotate(${-rotation})"><text text-anchor="middle" font-size="${labelSize}" font-weight="600" fill="#685d4a" letter-spacing=".55" stroke="#e8e0cf" stroke-width="${halo}" stroke-linejoin="round" paint-order="stroke">— 观 众 侧 —</text></g>`;
}
function stageRouteControls(visualScale,projection=null){
 const project=pos=>projection?project25DWith(pos.x,pos.y,0,projection):pos;
 let html='';
 if(!rehearsal&&!playing&&stagePhase==='end'&&tool!=='initial'&&$('#showRoutes').checked&&inspect.type!=='move'){
  const e=selectedEvent();for(const move of e?.cue.moves||[]){if(!selected.includes(move.entityId))continue;const cr=Math.max(1.6,6.4/visualScale);for(let i=1;i<move.points.length;i++){
   const a=move.points[i-1],b=move.points[i];if(Math.hypot(b.x-a.x,b.y-a.y)<.2)continue;const mid=project(C.segment(a,b,.5)),r=Math.max(1.5,6/visualScale);
   html+=ui`<path d="${projection?path25DFlatWith(C.flatten([a,b]),0,projection):C.path([a,b])}" fill="none" stroke="transparent" stroke-width="${Math.max(3,14/visualScale)}" data-bend="${esc(move.id)}" data-segment="${i}" style="cursor:grab"/><g data-bend="${esc(move.id)}" data-segment="${i}" role="button" aria-label="拖动调整${esc(displayName(entity(move.entityId)))}的路线" class="bend-handle" style="cursor:grab"><circle cx="${mid.x}" cy="${mid.y}" r="${r*1.8}" fill="transparent"/><circle cx="${mid.x}" cy="${mid.y}" r="${r}" fill="#fff4d3" stroke="#8e6c30" stroke-width=".5"/><circle cx="${mid.x}" cy="${mid.y}" r="${r*.28}" fill="#8e6c30"/></g>`;
  }
  for(let i=1;i<move.points.length-1;i++){
   const p=project(move.points[i]);
   html+=ui`<g data-corner="${esc(move.id)}:${i}" role="button" tabindex="0" aria-label="拖动折线拐点 ${i}，双击删除" class="corner-handle object-control" style="cursor:move"><circle cx="${p.x}" cy="${p.y}" r="${cr*1.9}" fill="transparent"/><polygon points="${p.x},${p.y-cr} ${p.x+cr},${p.y} ${p.x},${p.y+cr} ${p.x-cr},${p.y}" fill="#e6b95c" stroke="#3b2811" stroke-width=".55"/><title>拖动调整折线锐角拐点 · 双击删除拐点</title></g>`;
  }}
 }
 const m=inspect.type==='move'?target():null;
 if(m&&!rehearsal&&!playing&&stagePhase==='end'&&tool!=='initial'){
  const points=m.points.map(pos=>{
   const p=project(pos);
   return {...p,c1:pos.c1&&project(pos.c1),c2:pos.c2&&project(pos.c2)};
  });
  html+=routeHandlesHTML({...m,points},visualScale);
 }
 return html;
}
function renderStage(){
 const s=show(),q=song();if(!q)return;
 if(typeof stage25DAnimFrame!=='undefined'&&stage25DAnimFrame&&!stage25DAnimInternal&&typeof cancelStage25DAnim==='function')cancelStage25DAnim();
 const svg=$('#stage'),bounds=stageViewBounds(s.stage),{width,height}=bounds;
 const p25d=stage25DProgress;
 const frozen=drag?.viewBox?.split(' ').map(Number);
 const [vw,vh]=frozen?frozen.slice(2):p25d?stageCamera(s.stage,bounds)(p25d):[(rotation%180?height:width)/zoom,(rotation%180?width:height)/zoom];
 const visualScale=Math.max(.2,Math.min(svg.clientWidth/vw,svg.clientHeight/vh));
 setStageViewport(svg,vw,vh,p25d);
 svg.classList.toggle('can-pan',zoom>1);
 $('#stageZoomReset').title=zoom>1?tr('拖动平移舞台')+' · '+tr('适配'):tr('适配');
 $('#stageZoomReset').classList.toggle('hidden',Math.abs(zoom-1)<.001);
 setText($('#stageZoomReset'),Math.round(zoom*100)+'%');
 $('#rotationLabel').textContent=rotation+'°';
 if(p25d>0.001&&typeof renderStage25DHTML==='function'){
  svg.innerHTML=renderStage25DHTML(s,q,visualScale,vw,vh,p25d);
  const eventList=C.events(q),chosen=!rehearsal&&!playing&&stagePhase!=='live'&&tool!=='initial'&&eventList.find(e=>e.cue.id===selectedCue),currentEvent=eventList.filter(e=>e.start<=current).at(-1);
  setText($('#currentCue'),tool==='initial'?tr('起始站位'):(!playing&&stagePhase!=='live'&&chosen?chosen:currentEvent)?.cue.title||tr('起始站位'));
  if(typeof renderStageFormationBar==='function')renderStageFormationBar();
  if(typeof renderEmptySongCoach==='function')renderEmptySongCoach();
  return;
 }
 let html=`<defs><marker id="routeArrow" markerWidth="5" markerHeight="5" refX="4" refY="2.5" orient="auto-start-reverse"><path d="M 0 0 L 5 2.5 L 0 5 Z" fill="context-stroke"/></marker><pattern id="grid" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M 10 0 L 0 0 0 10" fill="none" stroke="#8c7a55" stroke-opacity=".16" stroke-width=".2"/></pattern><filter id="shadow"><feDropShadow dx="0" dy=".6" stdDeviation=".5" flood-opacity=".19"/></filter></defs><g id="scene" transform="rotate(${rotation})">`;
 html+=stageBackdrop(s.stage,visualScale,$('#showGrid').checked);
 if(typeof stageLightingPreview!=='undefined'&&stageLightingPreview&&typeof stageLightingSVG==='function'){
  html+=stageLightingSVG(s,q,typeof choreoViewTime==='function'?choreoViewTime():current,null,'stageMainLightClip');
 }
 const eventList=C.events(q),chosen=!rehearsal&&!playing&&stagePhase!=='live'&&tool!=='initial'&&eventList.find(e=>e.cue.id===selectedCue),currentEvent=eventList.filter(e=>e.start<=current).at(-1);
 if($('#showRoutes').checked){
 const routeEvents=chosen?[chosen]:eventList.filter(e=>e.cue.moves.some(m=>{const t=C.moveEvent(e,m);return current>=t.start&&current<=t.end||(rehearsal&&t.start>current&&m.entityId===focusActor);})).slice(0,2);
 for(const e of routeEvents)for(const m of e.cue.moves){if(!rehearsal&&!$('#allRoutes').checked&&!selected.includes(m.entityId))continue;const ent=entity(m.entityId);if(!ent)continue;const error=issuesCache.some(i=>i.type==='move'&&i.id===m.id&&i.level==='error');const color=error?'#bc4937':safeColor(ent.color);const dim=rehearsal?m.entityId!==focusActor:selected.length>0&&!selected.includes(m.entityId);html+=`<path d="${C.path(m.points)}" fill="none" stroke="${color}" stroke-width="${dim?.4:.7}" stroke-linejoin="miter" stroke-miterlimit="6" stroke-dasharray="1.5 1" marker-end="url(#routeArrow)" opacity="${dim?.18:.8}" data-obj="move" data-id="${esc(m.id)}" style="cursor:pointer"/>`;}
 }
 if(showGhosts&&chosen&&!playing&&!rehearsal&&tool!=='initial'&&stagePhase==='end')for(const m of chosen.cue.moves){const p=m.points[0],end=m.points.at(-1),ent=entity(m.entityId);if(!$('#allRoutes').checked&&!selected.includes(m.entityId))continue;if(ent&&C.point(p)&&Math.hypot(end.x-p.x,end.y-p.y)>.2)html+=`<g pointer-events="none" opacity="${selected.length&&!selected.includes(m.entityId)?.2:.6}"><circle cx="${p.x}" cy="${p.y}" r="${Math.max(2.6,8/visualScale)}" fill="none" stroke="${safeColor(ent.color)}" stroke-dasharray="1 1" stroke-width=".55"/></g>`;}
 if(typeof propStageSetLayerHTML==='function')html+=propStageSetLayerHTML(q,visualScale);
 if(typeof choreoStageUnderlayHTML==='function')html+=choreoStageUnderlayHTML(q,visualScale);
 const propIdSet=new Set(s.props.map(p=>p.id));
 const rawActorItems=activeEntities().filter(en=>!propIdSet.has(en.id)).sort((a,b)=>Number(selected.includes(a.id)||rehearsal&&a.id===focusActor)-Number(selected.includes(b.id)||rehearsal&&b.id===focusActor)).map(ent=>({ent,pos:viewPosition(ent.id)})).filter(item=>item.pos);
 const actorLayouts=typeof computeActorDisplayLayout==='function'
  ?computeActorDisplayLayout(s.stage,rawActorItems,{selectedIds:selected,focusId:rehearsal?focusActor:'',draggingIds:drag?.kind==='entities'?drag.ids:[],visualScale})
  :rawActorItems.map(item=>({ent:item.ent,realPos:item.pos,pos:item.pos,isOffstage:false,queued:false,crowded:false,showNamePill:false}));
 const poseViewTime=typeof choreoViewTime==='function'?choreoViewTime():current;
 let namePillLayer='';
 for(const item of actorLayouts){
 const ent=item.ent,p=item.pos;const chosenEnt=selected.includes(ent.id),highlight=rehearsal&&focusActor===ent.id,dim=rehearsal&&!highlight;const r=Math.max(3.3,11/visualScale)*(highlight?1.12:1);const label=String(ent.label||ent.name||'?');
 const pose=C.poseAt(q,ent.id,poseViewTime);
 if(item.queued&&chosenEnt)html+=`<line x1="${item.realPos.x}" y1="${item.realPos.y}" x2="${p.x}" y2="${p.y}" stroke="${safeColor(ent.color)}" stroke-width=".35" stroke-dasharray="1 1" opacity=".6" pointer-events="none"/>`;
 html+=`<g data-entity="${esc(ent.id)}" role="button" aria-label="${esc(ent.name)}" tabindex="0" transform="translate(${p.x} ${p.y})" opacity="${dim?.38:1}" class="object-control">${highlight||chosenEnt?`<circle r="${r+1.1}" fill="none" stroke="${highlight?'#9d7832':'#4a473e'}" stroke-width=".45" stroke-dasharray="${highlight?'':'1 1'}"/>`:''}<circle r="${r}" fill="${safeColor(ent.color)}" stroke="#fffae8" stroke-width=".45" filter="url(#shadow)"/><text transform="rotate(${-rotation})" y=".15" text-anchor="middle" dominant-baseline="middle" fill="#fff" font-size="${Math.min(r*.98,r*3.3/(label.length||1))}" font-weight="600" pointer-events="none">${esc(label)}</text>${typeof stagePoseBadgeSVG==='function'?stagePoseBadgeSVG(pose,r,visualScale):''}</g>`;
 if(item.showNamePill&&typeof actorNamePillSVG==='function')namePillLayer+=actorNamePillSVG(ent,p,r,visualScale,dim);
 if(typeof choreoActorOverlayHTML==='function')html+=choreoActorOverlayHTML(q,ent,p,r,visualScale,dim,selected.length===1&&selected[0]===ent.id);
 }
 if(namePillLayer)html+=namePillLayer;
 if(typeof propStageHandheldLayerHTML==='function')html+=propStageHandheldLayerHTML(q,visualScale,drag);
 html+=stageRouteControls(visualScale);
 if(!rehearsal&&['wall','backstage'].includes(inspect.type)){
  const object=target(),radius=Math.max(1.4,6/visualScale);if(object){html+=`<path d="${C.path(object.points,inspect.type==='backstage')}" fill="none" stroke="#bb7c2d" stroke-width=".8" data-obj="${inspect.type}" data-id="${esc(object.id)}" style="cursor:move"/>`;object.points.forEach((p,i)=>{html+=ui`<g data-stage-point="${i}" role="button" tabindex="0" aria-label="拖动${esc(object.name)}的第 ${i+1} 个点" class="object-control"><circle cx="${p.x}" cy="${p.y}" r="${radius*1.8}" fill="transparent"/><rect x="${p.x-radius}" y="${p.y-radius}" width="${radius*2}" height="${radius*2}" fill="#fff4d3" stroke="#9b651f" stroke-width=".6"/></g>`;});}
 }
 if(inspect.type==='stage'&&!rehearsal)s.stage.boundary.forEach((p,i)=>{html+=`<circle cx="${p.x}" cy="${p.y}" r="1.1" fill="#d9b777" stroke="#735d34" stroke-width=".4" data-boundary="${i}:point" class="object-control"/>`;for(const k of ['c1','c2'])if(p[k])html+=`<circle cx="${p[k].x}" cy="${p[k].y}" r=".9" fill="#bd7b57" data-boundary="${i}:${k}" class="object-control"/>`;});
 html+=stageAudience(s.stage,width,height,visualScale)+'</g>';
 svg.innerHTML=html;$('#currentCue').textContent=tool==='initial'?tr('起始站位'):(!playing&&stagePhase!=='live'&&chosen?chosen:currentEvent)?.cue.title||tr('起始站位');
 if(typeof renderStageFormationBar==='function')renderStageFormationBar();
 if(typeof renderEmptySongCoach==='function')renderEmptySongCoach();
}
let inspectorPaintKey='';
function inspectorDisclosure(id,label,html){
 return `<details class="advanced-details inspector-fold" data-inspector-fold="${id}"><summary>${label}</summary><div class="inspector-fold-body">${html}</div></details>`;
}
function paintInspector(html,key=JSON.stringify([showId,songId,tool,inspect.type,inspect.id,selected])){
 const panel=$('#inspector'),same=key===inspectorPaintKey;
 const folds=()=>$$('#inspector [data-inspector-fold]');
 const open=same?new Set(folds().filter(node=>node.open).map(node=>node.dataset.inspectorFold)):new Set();
 const focused=document.activeElement;
 const summary=same&&focused?.tagName==='SUMMARY'?focused.parentElement?.dataset.inspectorFold:null;
 const roleFocused=same&&focused?.id==='focusActor';
 const top=panel.scrollTop;
 inspectorPaintKey=key;
 panel.innerHTML=html;
 for(const node of folds()){
  node.open=open.has(node.dataset.inspectorFold);
  if(summary===node.dataset.inspectorFold)node.querySelector('summary')?.focus({preventScroll:true});
 }
 if(roleFocused)$('#focusActor')?.focus({preventScroll:true});
 panel.scrollTop=same?top:0;
 hydrateStepMedia();
}
function renderInspector(){
 $('#inspectorTitle').textContent=rehearsal?tr('演员排练'):tr('详情与笔记');
 if(rehearsal){renderRehearsal();return;}
 $('#stageBeatStrip')?.classList.add('hidden');
 if(typeof renderChoreoInspector==='function'&&renderChoreoInspector())return;
 if(renderHumanInspector())return;
 const t=target()||song();if(!target())inspect={type:'song',id:songId};const type=inspect.type==='song-settings'?'song':inspect.type,q=song();
 const titles={show:'演出设置',stage:'舞台布局',song:'曲目设置',entity:'角色／道具名称',cue:'本步笔记',move:'路径节点',lyric:'歌词',annotation:'排练记录',anchor:'标记与出入口',wall:'舞台布局',backstage:'舞台布局'};
 $('#inspectorTitle').textContent=tr(titles[type]||'详情与笔记');
 let html='';
 if(type==='show')html+=field(tr('演出名称'),'title',t.title)+notesField(t)+inspectorDisclosure('production-actions',tr('更多操作'),ui`<button class="danger full" data-action="delete-show">删除这场演出</button>`);
 else if(type==='song'){
 html+=field(tr('曲目名称'),'title',t.title)+ui`<label class="field"><span>演示方式</span><select data-field="mode"><option value="steps" ${t.mode==='steps'?'selected':''}>按步骤（可无音乐）</option><option value="timed" ${t.mode==='timed'?'selected':''}>按时间（可静音计时）</option></select></label>`+field(tr('演示总时长（秒，可留空自动计算）'),'duration',t.duration,'number','min="0" step="0.1"')+notesField(t)+inspectorDisclosure('song-actions',tr('更多操作'),ui`<div class="row wrap"><button data-action="duplicate-song">复制曲目</button><button data-action="shift-times">整体调整时间</button></div><button class="full" data-action="remove-audio">移除音乐引用</button><button class="danger full" data-action="delete-song">删除曲目</button>`);
 }else if(type==='entity'){
 const p=q.initial[t.id]||{x:0,y:0};html+=field(tr('角色／道具名称'),'name',t.name)+ui`<div class="two">${field(tr('舞台短标签'),'label',t.label)}${field(tr('颜色'),'color',t.color,'color')}</div><h3>本曲目起始位置</h3><div class="two">${field('X','initial.x',p.x,'number','step="0.1"')}${field('Y','initial.y',p.y,'number','step="0.1"')}</div>`+notesField(t)+inspectorDisclosure('entity-actions',tr('更多操作'),ui`<button class="full" data-action="entity-records">查看本曲目全部记录</button><button class="danger full" data-action="delete-entity">从演出删除对象</button>`);
 }else if(type==='cue'){
 const timing=(q.mode==='timed'?field(tr('开始秒数'),'at',t.at,'number','min="0" step="0.1"'):'')+
  field(tr('移动时长（秒）'),'duration',t.duration,'number','min="0" step="0.1"');
 const actions=t.moves.map(m=>`<button class="routeitem full" data-inspect="entity" data-id="${esc(m.entityId)}">${esc(displayName(entity(m.entityId)))}</button>`).join('');
 html=field(tr('步骤名称'),'title',t.title,'text','placeholder="'+esc(tr('例如：Burr 从左后入场'))+'"')+
  ui`<label class="field inspector-blocking-note"><span>这一步的安排</span><textarea aria-label="本步安排" data-field="notes" placeholder="例如：所有人面向观众，Burr 向前两步。">${esc(t.notes||'')}</textarea></label>
  <section class="inspector-step-timing"><div class="two">${timing}</div><label class="smallcheck"><input type="checkbox" data-field="stopAfter" ${t.stopAfter?'checked':''}>到达后暂停</label>${!stepPausesEnabled()?tr('<p class="footer-note">当前为连续播放，暂停标记暂不生效。</p>'):''}</section>`;
 if(actions)html+=inspectorDisclosure('cue-cast',ui`本步行动 · ${t.moves.length}`,actions);
 html+=inspectorDisclosure('cue-media',tr('本步图片与视频'),stepMediaSection(t));
 html+=inspectorDisclosure('cue-actions',tr(q.mode==='steps'?'复制、排序与删除':'复制与删除'),
  ui`<div class="row wrap">${q.mode==='steps'?tr('<button data-action="cue-up">↑ 前移</button><button data-action="cue-down">↓ 后移</button>'):''}<button data-action="duplicate-cue">复制步骤</button><button class="danger" data-action="delete-cue">删除步骤</button></div>`);

 }else if(type==='move'){
 html=pathInspectorHTML(t);
 }else if(type==='lyric')html+=ui`<label class="field"><span>歌词文字</span><textarea data-field="text">${esc(t.text)}</textarea></label><div class="two">${field(tr('开始秒数'),'start',t.start,'number','min="0" step="0.1"')}${field(tr('结束秒数'),'end',t.end,'number','min="0" step="0.1"')}</div>`+notesField(t)+ui`<button class="danger full" data-action="delete-lyric">删除这句歌词</button>`;
 else if(type==='annotation')html+=annotationInspector(t);

 else if(type==='stage'){
 html+=ui`<label class="field"><span>观众所在方向</span><select data-field="audience">${[['south',tr('下侧')],['north',tr('上侧')],['west',tr('左侧')],['east',tr('右侧')]].map(([v,l])=>`<option value="${v}" ${t.audience===v?'selected':''}>${l}</option>`).join('')}</select></label>`+field(tr('舞台实际宽度（米，用于步速换算）'),'physicalWidthM',t.physicalWidthM??12,'number','min="2" max="100" step="0.5"')+ui`<p class="context-tip">拖动舞台边界点改变外形。选中墙线、后台或标记后，可直接在舞台上拖动调整。</p><div class="row wrap"><button data-action="add-anchor">＋ 标记／入口</button><button data-action="add-wall">＋ 墙</button><button data-action="add-backstage">＋ 后台</button></div>`+['anchors','walls','backstage'].map(k=>`<h3>${({anchors:tr('标记与出入口'),walls:tr('墙'),backstage:tr('后台区域')})[k]}</h3>`+t[k].map(x=>`<div class="routeitem" data-inspect="${({anchors:'anchor',walls:'wall',backstage:'backstage'})[k]}" data-id="${esc(x.id)}">${esc(x.name)}</div>`).join('')).join('')+notesField(t)+ui`<details class="advanced-details"><summary>高级舞台数据</summary><button class="full" data-action="stage-json">编辑舞台坐标文本</button></details>`;
 }else {
 html+=field(tr('名称'),'name',t.name);if(type==='anchor')html+=ui`<p class="context-tip">拖动舞台上的标记改变位置。</p><details class="advanced-details"><summary>高级坐标数据</summary><div class="two">${field('X','x',t.x,'number','step="0.1"')}${field('Y','y',t.y,'number','step="0.1"')}</div></details><label class="field"><span>类型</span><select data-field="kind"><option value="mark" ${t.kind==='mark'?'selected':''}>位置标记</option><option value="gate" ${t.kind==='gate'?'selected':''}>上下场口</option></select></label>`;else html+=ui`<p class="context-tip">拖动舞台上的方点改变形状；拖动轮廓整体移动。</p><details class="advanced-details"><summary>高级坐标数据</summary><label class="field"><span>坐标点（JSON）</span><textarea data-field="points" class="importarea">${esc(JSON.stringify(t.points,null,2))}</textarea></label></details>`;
 html+=notesField(t)+ui`<button class="danger full" data-action="delete-stage-object">删除对象</button>`;
 }
 const relevant=issuesCache.filter(i=>i.type===type&&i.id===inspect.id);html+=relevant.map(i=>`<p class="warning">${esc(i.text)}</p>`).join('');
 paintInspector(html);
}
function currentLyric(){return song().lyrics.find(l=>l.start<=current&&l.end>current);}
function triggerLyricForTime(t){
 const list=[...(song()?.lyrics||[])].sort((a,b)=>a.start-b.start||a.end-b.end);
 if(!list.length)return null;
 const direct=list.find(l=>l.start<=t&&l.end>t);
 if(direct)return direct;
 const recent=list.filter(l=>l.start<=t&&t-l.start<=6).at(-1);
 return recent||null;
}
function jumpActorMove(direction){
 const q=song(),moves=C.moveEvents(q).filter(entry=>entry.move.entityId===focusActor);
 if(!moves.length){toast(tr('这个角色在本曲目还没有移动安排。'));return;}
 pause();singleStepEnd=null;
 const targetMove=direction>0
  ? moves.find(entry=>entry.start>current+.05)
  : moves.filter(entry=>entry.start<current-.05).at(-1);
 if(!targetMove){toast(tr(direction>0?'已经是本曲目最后一次移动。':'已经是本曲目第一次移动。'));return;}
 selectedCue=targetMove.cue.id;
 seek(targetMove.start);
}
function renderRehearsal(){
 const q=song(),moves=C.moveEvents(q).filter(entry=>entry.move.entityId===focusActor);
 const active=moves.filter(entry=>entry.start<=current&&entry.end>=current);
 const next=moves.find(entry=>entry.start>current+.02);
 if(!q.castIds.length){
  paintInspector(tr('<div class="empty">本曲目还没有角色。在「排戏」中添加参演角色。</div>'),'rehearsal:'+showId+'/'+songId);
  return;
 }
 const lyric=currentLyric(),en=entity(focusActor),cue=eventAtCursor()?.cue;
 const nextTrigger=next?triggerLyricForTime(next.start):null;
 const activeIndex=active.length?moves.indexOf(active[0]):(next?moves.indexOf(next):moves.length-1);
 const moveNav=moves.length?ui`<div class="rehearsal-move-nav"><span>我的移动 ${Math.max(1,activeIndex+1)} / ${moves.length}</span><div class="row"><button type="button" data-action="rehearsal-prev-move" aria-label="上一次我的移动" title="跳到上一次我的移动">←</button><button type="button" data-action="rehearsal-next-move" aria-label="下一次我的移动" title="跳到下一次我的移动">→</button></div></div>`:'';
 const visibleLyrics=lyric&&!lyricDockVisible?ui`<h3>当前歌词</h3><div class="rehearsal-lyric">${esc(lyric.text)}</div>${lyric.notes?`<div class="notecard">${esc(lyric.notes)}</div>`:''}`:'';
 const notes=q.annotations.filter(a=>annotationVisibleForActor(a,focusActor,current)).map(a=>
  `<div class="notecard"><small>${esc(a.title)}</small>${esc(a.notes)}</div>`
 ).join('');
 const instructions=active.map(entry=>{
  const {cue,move}=entry, personal=move.notes||cue.notes||tr('沿舞台路线移动');
  const shared=move.notes&&cue.notes&&move.notes!==cue.notes?`<p class="rehearsal-shared-note">${esc(cue.notes)}</p>`:'';
  return `<div class="notecard rehearsal-action-note"><small>${fmt(entry.start)} → ${fmt(entry.end)} · ${esc(cue.title)}</small><p>${esc(personal)}</p>${shared}</div>`;
 }).join('');
 const references=(en?.notes?ui`<div class="notecard"><small>角色提醒</small>${esc(en.notes)}</div>`:'')+
  (q.notes?ui`<div class="notecard"><small>曲目说明与参考资料</small>${esc(q.notes)}</div>`:'')+
  (cue?.attachments?.length?stepMediaSection(cue):'')+
  ui`<button data-action="actor-records" class="full">查看我的全部记录</button><button data-action="session-actor" class="full">我的排练提示单</button>`;
 const role=ui`<label class="field inspector-role"><span>这首曲目，我是</span><select id="focusActor">${q.castIds.map(id=>`<option value="${esc(id)}" ${id===focusActor?'selected':''}>${esc(displayName(entity(id)))}</option>`).join('')}</select></label>`;
 const near=!!next&&next.start-current<=3;
 const beatHUD=typeof rehearsalBeatHUDHTML==='function'?rehearsalBeatHUDHTML(q,focusActor,current):'';
 const propHUD=typeof rehearsalActorPropsHTML==='function'?rehearsalActorPropsHTML(q,focusActor,current):'';
 const poseHUD=typeof rehearsalActorPoseHTML==='function'?rehearsalActorPoseHTML(q,focusActor,current):'';
 const html=ui`<div class="inspector-rehearsal"><div class="rehearsal-card ${near?'urgent':''}"><div class="rehearsal-card-head">${en?`<span class="rehearsal-actor-dot" style="background:${safeColor(en.color)}" aria-hidden="true">${esc(en.label)}</span>`:''}<div class="eyebrow">下一次移动</div></div><div class="big" id="nextCountdown">${next?(next.start-current).toFixed(1)+tr(' 秒'):'—'}</div><div class="inspector-next-action">${esc(next?.cue.title||tr('本曲目没有后续移动'))}</div>${nextTrigger?`<div class="rehearsal-trigger-lyric">♪ “${esc(nextTrigger.text)}”</div>`:''}${moveNav}</div>
 ${beatHUD}${poseHUD}${propHUD}
 <section class="rehearsal-notes"><h3>当前行动</h3>${instructions||tr('<p class="context-tip">这一步保持站位，等待下一次行动。</p>')}${notes}${visibleLyrics}</section>
 ${role}${inspectorDisclosure('rehearsal-records',tr('排练记录'),references)}</div>`;
 paintInspector(html,'rehearsal:'+showId+'/'+songId);
 if(typeof updateRehearsalBeatHUD==='function')updateRehearsalBeatHUD();
}
function renderBottom(){
 $('#timelineZoomBar').classList.toggle('hidden',bottomTab!=='timeline');
 for(const t of ['steps','timeline','lyrics','notes'])$('#'+t+'Tab').classList.toggle('selected',bottomTab===t);
 if(bottomTab==='steps'){renderStepCards();return;}
 $('#timelineHint').textContent=song().mode==='steps'?tr('顺序演示 · 拖动步骤可查看详情'):tr('点击空白跳转 · 拖动色条调整时间');
 if(bottomTab==='timeline'){renderTimeline();
 }else if(bottomTab==='lyrics')$('#bottomContent').innerHTML=ui`<div class="lyricslist"><div class="row"><button data-action="lyrics">导入逐句歌词</button><button data-action="add-lyric">＋ 手动添加</button></div>`+(song().lyrics.length?song().lyrics.map(l=>ui`<div class="lyricrow ${l.start<=current&&l.end>current?'active':''}" data-lyric="${esc(l.id)}"><span class="lyrictime">${fmt(l.start)}–${fmt(l.end)}</span><span class="lyrictext">${esc(l.text)}</span><button class="tiny" data-inspect="lyric" data-id="${esc(l.id)}">编辑</button></div>`).join(''):tr('<div class="empty">没有歌词也可以完整编排。<br>以后导入 AI 对好的逐句秒数即可。</div>'))+'</div>';
 else $('#bottomContent').innerHTML=ui`<div class="noteslist"><div class="row"><button data-action="add-annotation">＋ 自由记录</button><button data-action="session-list">本次排练清单</button><button data-action="search">检索整个演出库</button></div>`+records().filter(r=>r.showId===showId&&(!r.songId||r.songId===songId)).map(recordHTML).join('')+'</div>';
}
function records(){
 const out=[];for(const s of lib.shows){const add=(o,type,label,songId=null,time=null,entityIds=[])=>{if(o.notes)out.push({showId:s.id,songId,type,id:o.id||s.id,label,notes:o.notes,time,entityIds});};add(s,'show',s.title);add(s.stage,'stage',s.title+tr(' / 舞台'));for(const en of [...s.actors,...s.props])add(en,'entity',en.name,null,null,[en.id]);for(const [key,type]of [['anchors','anchor'],['walls','wall'],['backstage','backstage']])for(const a of s.stage[key])add(a,type,a.name);for(const q of s.songs){add(q,'song',q.title,q.id);for(const e of C.events(q)){add(e.cue,'cue',q.title+' / '+e.cue.title,q.id,e.start,e.cue.moves.map(m=>m.entityId));for(const m of e.cue.moves)add(m,'move',q.title+' / '+e.cue.title+' / '+(s.actors.concat(s.props).find(x=>x.id===m.entityId)?.name||m.entityId),q.id,C.moveEvent(e,m).start,[m.entityId]);}for(const l of q.lyrics)add(l,'lyric',l.text,q.id,l.start);for(const a of q.annotations)add(a,'annotation',a.title,q.id,C.annotationRange(s,q,a).start,a.entityIds);}}return out;
}
function recordHTML(r){return `<div class="searchresult" data-record='${esc(JSON.stringify({showId:r.showId,songId:r.songId,type:r.type,id:r.id,time:r.time}))}'><small>${esc(r.label)}${r.time!=null?' · '+fmt(r.time):''}</small><p>${esc(r.notes)}</p><button class="tiny" data-session-source='${esc(JSON.stringify(sessionSourceRef(r)))}'>${tr('加入排练清单')}</button></div>`;}

function updatePlayhead(){
 const head=$('#playhead');if(!head||bottomTab!=='timeline')return;
 const metrics=timelineMetrics(),handle=$('#playhead [data-scrub-handle]');
 head.style.left=(TIMELINE_LABEL+current*metrics.pixelsPerSecond)+'px';
 handle?.setAttribute('aria-valuemax',String(rehearsal?time():metrics.total));
 handle?.setAttribute('aria-valuenow',String(+current.toFixed(2)));
 handle?.setAttribute('aria-valuetext',fmt(current));
}
function updateTransport(){
 const activePlay=playing||playStarting||!!countdownTimer;
 setText($('#currentTime'),fmt(current));setText($('#totalTime'),'/ '+fmt(time()));setText($('#playButton'),activePlay?'Ⅱ':'▶');
 const pauses=stepPausesEnabled(),pauseButton=$('#stepPauseButton');setText(pauseButton,pauses?tr('逐步暂停'):tr('连续播放'));pauseButton.classList.toggle('selected',!pauses);pauseButton.setAttribute('aria-pressed',String(pauses));pauseButton.title=pauses?tr('点击统一关闭本场全部曲目的步骤结束暂停'):tr('点击恢复各步骤原有的暂停设置');
 renderAudioStatus();
 updateStageFullscreenControls();$('#loopButton').classList.toggle('selected',!!loop);updatePlayhead();updateLyricsFocus();updateSingingFocus();updateReminder();if(typeof updateShowModeLive==='function')updateShowModeLive();updateLoopControls();
 if(typeof StagebookMixer!=='undefined')StagebookMixer.renderMixerStatus();
 if(typeof updateRefPipTransport==='function')updateRefPipTransport();
 if(songResumeOffer&&(current>.05||playing))renderSongResume();
}
function setStepPauses(enabled){
 if(stepPausesEnabled()===enabled)return;
 mutate(()=>show().pauseAtSteps=enabled,false);updateTransport();renderInspector();toast(enabled?tr('已恢复各步骤原有的暂停设置。'):tr('本场全部曲目已切为连续播放；预览本步仍会在结束时停止。'));
}
function pause({continueShow=false}={}){
 audioPlayGeneration++;playing=false;playStarting=false;singleStepEnd=null;if(!continueShow&&typeof cancelShowPendingPlayback==='function')cancelShowPendingPlayback();audio.pause();if(typeof StagebookMixer!=='undefined')StagebookMixer.stopPlayback();cancelAnimationFrame(frame);clearInterval(countdownTimer);countdownTimer=null;$('#countdownOverlay').classList.add('hidden');if(typeof stopLiveTapDance==='function')stopLiveTapDance();if(typeof syncRefPipVideo==='function')syncRefPipVideo();updateTransport();if(song())renderEditorBar();}
function positionMusicCursor(t){const value=Number.isFinite(t)?t:0;current=Math.max(0,Math.min(rehearsal||playing||reminderOpen||(typeof showModeOpen!=='undefined'&&showModeOpen)?playbackEnd():86400,value));if(!rehearsal&&!playing&&!reminderOpen&&!(typeof showModeOpen!=='undefined'&&showModeOpen))ensureTimelineRange(current);const stemsActive=typeof StagebookMixer!=='undefined'&&StagebookMixer.isStemsActive();if(stemsActive&&!audioSilentMode){if(playing)void StagebookMixer.startPlayback(current,rate);}else if(audioPlayable()&&!audioSilentMode)try{audio.currentTime=Math.min(current,audioDuration||current);if(playing&&audio.paused&&current<audioDuration){const gen=audioPlayGeneration,player=audio;Promise.resolve(player.play()).then(()=>{if(gen!==audioPlayGeneration||player!==audio||!playing)player.pause();}).catch(()=>{if(gen===audioPlayGeneration&&playing){pause();toast(tr('音乐未能继续播放，请重新点播放。'));}});}}catch{}if(typeof syncRefPipVideo==='function')syncRefPipVideo(true);lastClock=performance.now();}
function seek(t,{preview=false}={}){
 if(!rehearsal&&tool==='initial'&&t>0){tool='select';selected=[];inspect={type:'song',id:songId};}
 stagePhase='live';positionMusicCursor(t);syncPlaybackContext();
 if(!preview){renderInspector();renderBottom();}
 if(!singing&&!reminderOpen&&!(typeof showModeOpen!=='undefined'&&showModeOpen))renderStage();
 updateTransport();
 if(!preview){renderEditorBar();if(rehearsal)renderRehearsal();}
 else if(rehearsal&&typeof updateRehearsalBeatHUD==='function')updateRehearsalBeatHUD();
}
async function play(immediate=false,silent=false){
 if(playing||countdownTimer||playStarting){pause();return;}const request=++audioPlayGeneration,identity=song();
 playStarting=true;updateTransport();
 const useStems=typeof StagebookMixer!=='undefined'&&StagebookMixer.isStemsActive(identity);
 if(!useStems&&identity.audio&&!silent){if(audioState==='loading')await audioReady;if(request!==audioPlayGeneration||identity!==song())return;if(!audioPlayable()){playStarting=false;updateTransport();toast(tr('音乐未连接，请连接音乐或点「静音走台」。'));return;}}
 stagePhase='live';tool='select';audioSilentMode=silent;const range=singleStepEnd===null?activeTransportLoop():null;if(range&&(current<range.start||current>=range.end))seek(range.start);if(syncPlaybackContext()){renderInspector();renderBottom();}renderEditorBar();if(current>=playbackEnd()-.01)seek(loop?.start||0);
 const count=+$('#leadIn').value;if(count&&!immediate){playStarting=false;let n=count;$('#countdownOverlay').textContent=n;$('#countdownOverlay').classList.remove('hidden');countdownTimer=setInterval(()=>{n--;if(n<=0){clearInterval(countdownTimer);countdownTimer=null;$('#countdownOverlay').classList.add('hidden');play(true,silent);}else $('#countdownOverlay').textContent=n;},1000);updateTransport();return;}
 playing=true;playStarting=false;lastClock=performance.now();updateTransport();
 if(useStems&&!silent){
  audio.pause();
  await StagebookMixer.startPlayback(current,rate);
  if(request!==audioPlayGeneration||!playing){StagebookMixer.stopPlayback();return;}
 }else if(audioPlayable()&&!silent&&current<audioDuration){const player=audio;player.currentTime=current;player.playbackRate=rate;player.preservesPitch=true;try{await startAudioPlayback(player);if(request!==audioPlayGeneration||player!==audio||!playing){player.pause();return;}beginAudioProgress(player);}catch(e){if(request!==audioPlayGeneration)return;playing=false;playStarting=false;if(e.name==='TimeoutError'){player.pause();audioState='error';audioError=tr('音乐启动超时，请重新连接 MP3。');}updateTransport();toast(e.name==='NotAllowedError'?tr('浏览器尚未允许播放音乐，请再点一次播放。'):tr('音乐播放失败，请重新连接音乐。'));return;}}
 if(request!==audioPlayGeneration||!playing)return;lastClock=performance.now();if(typeof syncRefPipVideo==='function')syncRefPipVideo(true);updateTransport();renderEditorBar();cancelAnimationFrame(frame);frame=requestAnimationFrame(tick);
}

function tick(now){
 if(!playing)return;const stemsActive=typeof StagebookMixer!=='undefined'&&StagebookMixer.isStemsActive();if(!stemsActive&&!checkAudioProgress(now))return;const before=current;current+=(Math.max(0,now-lastClock)/1000)*rate;lastClock=Math.max(lastClock,now);if(stemsActive&&!audioSilentMode){const stPos=StagebookMixer.currentPlaybackTime();if(stPos!=null&&stPos<StagebookMixer.stemDuration()-.05)current=stPos;}else if(audioPlayable()&&!audioSilentMode&&!audio.paused&&audio.currentTime<audioDuration-.05)current=audio.currentTime;
 const transportRange=singleStepEnd===null?activeTransportLoop():null;
 const inShow=typeof showModeOpen!=='undefined'&&showModeOpen;
 let stop=singleStepEnd===null&&!transportRange&&!singing&&!reminderOpen&&!inShow&&stepPausesEnabled()?C.events(song()).map(e=>({...e,end:C.cuePlaybackEnd(e)})).sort((a,b)=>a.end-b.end).find(e=>e.cue.stopAfter&&e.end>before+.001&&e.end<=current):null;
 if(stop){seek(stop.end);pause();if(!rehearsal)chooseStep(stop.cue.id,'end',true,true);return;}
 if(!inShow&&loop&&current>=loop.end&&!(loop.transport&&!transportRange)){if(transportRange&&!operationPrefs.repeatLoop){pause();seek(loop.start);return;}seek(loop.start);if(stemsActive&&!audioSilentMode)void StagebookMixer.startPlayback(current,rate);else if(audioPlayable()&&!audioSilentMode&&current<audioDuration){const gen=audioPlayGeneration,player=audio;Promise.resolve(player.play()).then(()=>{if(gen!==audioPlayGeneration||player!==audio||!playing)player.pause();}).catch(()=>{if(gen===audioPlayGeneration&&playing){pause();toast(tr('音乐未能继续播放，请重新点播放。'));}});}}else if(current>=playbackEnd()){if(inShow&&typeof advanceShowToNextSong==='function'){void advanceShowToNextSong();return;}seek(playbackEnd());pause();return;}
 if(syncPlaybackContext()&&!inShow&&!singing&&!reminderOpen){renderInspector();renderEditorBar();renderBottom();}
 if(typeof tapDanceId!=='undefined'&&tapDanceId){const liveFx=(song()?.stageEffects||[]).find(f=>f.id===tapDanceId);if(liveFx&&current>liveFx.start)liveFx.end=Math.max(timeRound(liveFx.start+.4),timeRound(current));}
 if(!tick.lastRender||now-tick.lastRender>(rehearsal?20:33)){if(!reminderOpen&&!inShow&&!singing&&!stage25DAnimFrame)renderStage();updateTransport();if(typeof syncRefPipVideo==='function')syncRefPipVideo();if(rehearsal&&!singing&&!inShow&&!reminderOpen&&typeof updateRehearsalBeatHUD==='function')updateRehearsalBeatHUD();tick.lastRender=now;}
 if(inShow||singing||reminderOpen){frame=requestAnimationFrame(tick);return;}
 const key=C.moveEvents(song()).filter(e=>e.start<=current&&e.end>=current).map(e=>e.move.id).join('|')+'|'+currentLyric()?.id;
 if(rehearsal&&key!==lastNoteKey){renderRehearsal();lastNoteKey=key;}else if(rehearsal){const next=C.moveEvents(song()).find(e=>e.start>current+.02&&e.move.entityId===focusActor);if($('#nextCountdown')){setText($('#nextCountdown'),next?(next.start-current).toFixed(1)+tr(' 秒'):'—');$('#nextCountdown').closest('.rehearsal-card')?.classList.toggle('urgent',!!next&&next.start-current<=3);}}
 if(bottomTab==='lyrics'&&key!==tick.lyricKey){renderBottom();tick.lyricKey=key;}
 frame=requestAnimationFrame(tick);
}
function nextStep(direction){
 if(!rehearsal){humanAction(direction<0?'human-prev':'human-next');return;}
 pause();const ev=C.events(song());const index=ev.findIndex(e=>e.cue.id===selectedCue),next=ev[index+direction];
 if(next){selectedCue=next.cue.id;seek(next.start);renderAll();}
}

let singleStepEnd=null;
const originalTick=tick;
tick=function(now){if(singleStepEnd!==null&&playing&&current+Math.max(0,now-lastClock)/1000*rate>=singleStepEnd-.001){const end=singleStepEnd,cueId=selectedCue;singleStepEnd=null;seek(end);pause();if(!rehearsal&&cueId)chooseStep(cueId,'end',true,true);return;}originalTick(now);};
function keyPath(){return `shows/${showId}/songs/${songId}/`;}
async function resourceFile(key){const r=pendingAssets.get(key)||resources.get(key);return r?.getFile?await r.getFile():r||embeddedAudioFile(key)||embeddedStepMediaFile(key)||await linkedEmbeddedAssetFile(key);}
function prepareHumanSceneAfterDelete(){const at=current;if(selectedCue){chooseStep(selectedCue,'end',false,true);}else{prepareHumanScene();positionMusicCursor(at);renderAll();}}
function addCue(){return createStepAt(current);}
function nextInitialPosition(q=song()){
 const boundary=C.flatten(show().stage.boundary),xs=boundary.map(p=>p.x),ys=boundary.map(p=>p.y),cx=(Math.min(...xs)+Math.max(...xs))/2,cy=(Math.min(...ys)+Math.max(...ys))/2;
 const gap=Math.max(2,Math.min(14,(Math.max(...xs)-Math.min(...xs))/8,(Math.max(...ys)-Math.min(...ys))/6)),used=[...q.castIds,...q.propIds].map(id=>q.initial[id]).filter(C.point),candidates=[];
 for(let row=-8;row<=8;row++)for(let col=-8;col<=8;col++){const p={x:prettyCoordinate(cx+col*gap),y:prettyCoordinate(cy+row*gap)};if(C.inside(p,boundary)&&C.allowed(p,show().stage))candidates.push(p);}
 candidates.sort((a,b)=>Math.hypot(a.x-cx,a.y-cy)-Math.hypot(b.x-cx,b.y-cy));return candidates.find(p=>used.every(q=>Math.hypot(p.x-q.x,p.y-q.y)>=gap*.9))||candidates[used.length%candidates.length]||{x:cx,y:cy};
}
function addEntity(isProp){if(isProp&&typeof addPropDialog==='function'){addPropDialog('set');return;}nameDialog(tr(isProp?'添加道具':'添加角色'),tr(isProp?'道具名称':'剧中角色名'),name=>{const list=isProp?show().props:show().actors,en={id:C.id(isProp?'prop':'actor'),name,label:name.replace(/\s/g,'').slice(0,2),color:palette[list.length%palette.length],notes:''};mutate(()=>{const p=nextInitialPosition();list.push(en);(isProp?song().propIds:song().castIds).push(en.id);song().initial[en.id]=p;},false);leftTab=isProp?'props':'actors';inspect={type:'entity',id:en.id};selected=[en.id];renderAll();});}
const liveEditedFields=new WeakSet();
document.addEventListener('input',ev=>{
 const input=ev.target,key=input.dataset?.field;
 if(!key||!['notes','text','name','title','label'].includes(key))return;
 const obj=target();if(!obj)return;
 if(!liveEditedFields.has(input)){snapshot();liveEditedFields.add(input);}
 obj[key]=input.value;changed();
});
document.addEventListener('change',async ev=>{
 const input=ev.target;if(input.matches('[data-field]')){
  const obj=target();if(!obj)return;const key=input.dataset.field;let value=input.type==='checkbox'?input.checked:input.type==='number'?(input.value===''?null:Number(input.value)):input.value;
  try{if(key==='points'){value=JSON.parse(value);if(!Array.isArray(value)||!value.every(C.point))throw Error(tr('请使用有效的坐标点数组。'));}if(key==='entityIds')value=value.split(/[,，]/).map(s=>s.trim()).filter(Boolean);
   const apply=()=>{if(key.startsWith('initial.')){song().initial[obj.id]||={x:0,y:0};song().initial[obj.id][key.split('.')[1]]=value;}else {if(key==='mode'&&obj.mode==='steps'&&value==='timed')for(const e of C.events(obj))e.cue.at=e.start;const keys=key.split('.');let ref=obj;for(const p of keys.slice(0,-1))ref=ref[p];ref[keys.at(-1)]=value;}};
   if(liveEditedFields.has(input)){liveEditedFields.delete(input);apply();changed();}else mutate(apply,false);renderAll();
  }catch(e){toast(e.message);renderInspector();}
 }else if(input.matches('[data-note-entity]')){const t=target();if(inspect.type==='annotation')mutate(()=>t.entityIds=input.checked?[...new Set([...t.entityIds,input.dataset.noteEntity])]:t.entityIds.filter(id=>id!==input.dataset.noteEntity));
 }else if(input.matches('[data-participation]')){
  if(rehearsal)return;
  const id=input.dataset.participation;mutate(()=>{const key=show().actors.some(a=>a.id===id)?'castIds':'propIds';if(input.checked){song().initial[id]||=nextInitialPosition();if(!song()[key].includes(id))song()[key].push(id);}else song()[key]=song()[key].filter(x=>x!==id);});
 }else if(input.id==='focusActor'||input.id==='stageRehearsalRole'){focusActor=input.value;if($('#stageRehearsalRole'))$('#stageRehearsalRole').value=focusActor;if(typeof syncCastRoleToSinging==='function')syncCastRoleToSinging(focusActor);renderStage();renderRehearsal();if($('#focusActor'))$('#focusActor').value=focusActor;if(bottomTab==='timeline')renderTimeline();if(leftTab!=='songs')renderLeft();}
 else if(input.id==='speed'){rate=Number(input.value);audio.playbackRate=rate;audio.preservesPitch=true;if(typeof StagebookMixer!=='undefined')StagebookMixer.updateRate(rate);if(typeof syncRefPipVideo==='function')syncRefPipVideo();}
 else if(input.id==='showRoutes'||input.id==='showGrid'||input.id==='allRoutes')renderStage();
 else if(input.id==='wingQueueToggle'){if(typeof wingAutoQueue!=='undefined')wingAutoQueue=input.checked;renderStage();}
 else if(input.id==='stageLightingToggle'){if(typeof stageLightingPreview!=='undefined')stageLightingPreview=input.checked;renderStage();}
 else if(input.id==='stemAudioInput'){if(typeof StagebookMixer!=='undefined')StagebookMixer.handleStemFileInput(input.files?.[0]);input.value='';}
});
document.addEventListener('click',async ev=>{
 const el=ev.target.closest('[data-action],[data-song],[data-inspect],[data-entity],[data-lyric],[data-record],[data-issue],[data-session-source]');if(!el)return;
 if(ev.target.matches('input,select,textarea'))return;
 if(el.dataset.sessionSource){addSessionRef(JSON.parse(el.dataset.sessionSource));return;}
 if(el.dataset.action){if(!el.closest('[data-menu-keep-open]'))closeWorkspaceMenus();try{await action(el.dataset.action);}catch(e){console.error(e);toast(e.message||tr('操作失败'));}return;}
 if(el.dataset.song){await switchSong(el.dataset.song);return;}
 if(el.dataset.inspect){inspectObject(el.dataset.inspect,el.dataset.id);return;}
 if(el.dataset.entity&&!el.closest('#stage')){if(rehearsal){if(song().castIds.includes(el.dataset.entity)){focusActor=el.dataset.entity;if($('#stageRehearsalRole'))$('#stageRehearsalRole').value=focusActor;if(typeof syncCastRoleToSinging==='function')syncCastRoleToSinging(focusActor);renderStage();renderRehearsal();if($('#focusActor'))$('#focusActor').value=focusActor;if(bottomTab==='timeline')renderTimeline();if(leftTab!=='songs')renderLeft();}}else inspectObject('entity',el.dataset.entity);return;}
 if(el.dataset.lyric){seekToLyric(el.dataset.lyric);return;}
 if(el.dataset.record){const r=JSON.parse(el.dataset.record);closeModal();if(r.showId!==showId)await switchShow(r.showId);if(r.songId&&r.songId!==songId)await switchSong(r.songId);rehearsal=false;if(r.time!=null)seek(r.time);inspectObject(r.type,r.id);renderAll();}
 if(el.dataset.issue!==undefined)locateIssue(+el.dataset.issue);
});
$('#closeDialog').onclick=closeModal;
$('#dialog').addEventListener('close',()=>{restoring=false;$('#dialog').classList.remove('faq-dialog');});
function svgPoint(e){
 const p25d=typeof stage25DProgress==='number'?stage25DProgress:(typeof stageView25D!=='undefined'&&stageView25D?1:0);
 if(p25d>0.001&&typeof unproject25D==='function'){
  const g=$('#scene25d');if(!g)return {x:0,y:0};
  const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(g.getScreenCTM().inverse());
  return unproject25D(p.x,p.y,show().stage,p25d);
 }
 const g=$('#scene');if(!g)return {x:0,y:0};const p=new DOMPoint(e.clientX,e.clientY).matrixTransform(g.getScreenCTM().inverse());return{x:Math.round(p.x*10)/10,y:Math.round(p.y*10)/10};
}
let drag=null,lastStageTap=null;
$('#stage').addEventListener('pointerdown',ev=>{
 if(stage25DAnimFrame){cancelStage25DAnim();renderStage();return;}
 if(zoom>1&&!drag&&(ev.button===1||(ev.button===0&&!ev.shiftKey&&(ev.target===$('#stage')||ev.target.dataset.obj==='stage')))){
  beginStagePan(ev);return;
 }
 if(ev.button!==0)return;pause();const propResize=ev.target.closest('[data-prop-resize]'),propRotate=ev.target.closest('[data-prop-rotate]'),propBadge=ev.target.closest('[data-prop-badge]'),item=ev.target.closest('[data-entity]'),obj=ev.target.closest('[data-obj]'),handle=ev.target.closest('[data-handle]'),corner=ev.target.closest('[data-corner]'),facingHandle=ev.target.closest('[data-facing-handle]'),choreoHit=ev.target.closest('[data-choreo-inspect]'),boundary=ev.target.closest('[data-boundary]'),geometry=ev.target.closest('[data-stage-point]'),bend=ev.target.closest('[data-bend]');
 if(propResize&&!rehearsal&&!playing){
  const pid=propResize.dataset.propResize,en=show().props.find(p=>p.id===pid),pos=viewPosition(pid);
  if(en&&pos&&!en.locked){
   const ang=C.propAngle(song(),en,typeof propEditTime==='function'?propEditTime():current);
   drag={kind:'prop-resize',id:pid,origin:svgPoint(ev),center:pos,angle:ang,started:false};
   drag.viewBox=$('#stage').getAttribute('viewBox');$('#stage').focus({preventScroll:true});$('#stage').setPointerCapture(ev.pointerId);
   return;
  }
 }
 if(propRotate&&!rehearsal&&!playing){
  const pid=propRotate.dataset.propRotate,en=show().props.find(p=>p.id===pid),pos=viewPosition(pid);
  if(en&&pos&&!en.locked){
   drag={kind:'prop-rotate',id:pid,origin:svgPoint(ev),center:pos,started:false};
   drag.viewBox=$('#stage').getAttribute('viewBox');$('#stage').focus({preventScroll:true});$('#stage').setPointerCapture(ev.pointerId);
   return;
  }
 }
 if((propBadge||(item&&typeof isHandProp==='function'&&isHandProp(entity(item.dataset.entity))))&&!rehearsal){
  const pid=propBadge?propBadge.dataset.propBadge:item.dataset.entity;
  singleStepEnd=null;
  if(ev.shiftKey)selected=selected.includes(pid)?selected.filter(x=>x!==pid):[...selected,pid];
  else if(!selected.includes(pid))selected=[pid];
  inspect={type:selected.length>1?'group':'entity',id:pid};
  const svg=$('#stage'),vb=(svg.getAttribute('viewBox')||'').split(' ').map(Number);
  const visualScale=vb.length===4&&vb[2]>0&&vb[3]>0?Math.max(.2,Math.min(svg.clientWidth/vb[2],svg.clientHeight/vb[3])):4;
  const pt=svgPoint(ev);
  drag={kind:'hand-prop',id:pid,origin:pt,curPos:pt,dropTarget:null,visualScale,started:false};
  drag.viewBox=svg.getAttribute('viewBox');svg.focus({preventScroll:true});svg.setPointerCapture(ev.pointerId);
  renderInspector();renderStage();
  return;
 }
 if(choreoHit&&!rehearsal){
  const [kind,cid]=choreoHit.dataset.choreoInspect.split(':');
  inspect={type:kind==='link'?'choreo-link':'choreo-fx',id:cid};
  renderInspector();renderStage();if(bottomTab==='timeline')renderTimeline();
  return;
 }
 if(facingHandle&&!rehearsal&&!playing){
  const eid=facingHandle.dataset.facingHandle,originPos=viewPosition(eid);
  if(originPos){
   drag={kind:'facing',id:eid,origin:svgPoint(ev),actorPos:originPos,started:false};
   drag.viewBox=$('#stage').getAttribute('viewBox');$('#stage').focus({preventScroll:true});$('#stage').setPointerCapture(ev.pointerId);
   return;
  }
 }
 const nowTap=Date.now();
 if(corner&&!rehearsal&&!playing&&tool!=='initial'){
  const tapKey='corner:'+corner.dataset.corner;
  if(lastStageTap&&lastStageTap.key===tapKey&&nowTap-lastStageTap.at<380){
   lastStageTap=null;
   const [moveId,rawIdx]=corner.dataset.corner.split(':'),idx=+rawIdx,move=selectedEvent()?.cue.moves.find(m=>m.id===moveId);
   if(move&&idx>0&&idx<move.points.length-1){
    mutate(()=>C.removeRoutePoint(move.points,idx),false);
    renderAll();toast(tr('已删除折线拐点；⌘ / Ctrl + Z 可撤销。'));
   }
   return;
  }
  lastStageTap={key:tapKey,at:nowTap};
 }else if((bend||(obj&&obj.dataset.obj==='move'))&&!rehearsal&&!playing&&tool!=='initial'&&!ev.altKey){
  const moveId=bend?bend.dataset.bend:obj.dataset.id;
  const tapKey='route:'+moveId+':'+(bend?bend.dataset.segment:'any');
  if(lastStageTap&&lastStageTap.key===tapKey&&nowTap-lastStageTap.at<380){
   lastStageTap=null;
   const move=selectedEvent()?.cue.moves.find(m=>m.id===moveId);
   if(move){
    const clickPt=svgPoint(ev);
    const segIdx=bend?+bend.dataset.segment:nearestRoutePoint(move,clickPt).segment;
    mutate(()=>C.insertSharpCorner(move.points,segIdx,clickPt,show().stage),false);
    selected=[move.entityId];inspect={type:'entity',id:move.entityId};stagePhase='end';
    renderAll();toast(tr('已添加锐角拐点；拖动舞台菱形点调整拐角，双击拐点可删除。'));
    return;
   }
  }
  lastStageTap={key:tapKey,at:nowTap};
 }else{lastStageTap=null;}
 if(item){const id=item.dataset.entity;singleStepEnd=null;if(rehearsal){if(song().castIds.includes(id)){focusActor=id;if(typeof syncCastRoleToSinging==='function')syncCastRoleToSinging(focusActor);renderAll();}return;}if(ev.shiftKey)selected=selected.includes(id)?selected.filter(x=>x!==id):[...selected,id];else if(!selected.includes(id))selected=[id];inspect={type:selected.length>1?'group':'entity',id};syncPlaybackContext();let dragIds=[...selected].filter(sid=>!show().props.some(p=>p.id===sid&&p.locked));const lockedHit=selected.length===1&&show().props.some(p=>p.id===id&&p.locked);let syncedHold=false;if(!ev.altKey&&typeof choreoViewTime==='function'){const t=choreoViewTime();for(const sid of [...dragIds]){for(const partner of C.heldPartners(song(),sid,t)){if(!dragIds.includes(partner)){dragIds.push(partner);syncedHold=true;}}}}const positions={};for(const did of dragIds)positions[did]=C.clone(viewPosition(did));drag={kind:'entities',origin:svgPoint(ev),ids:dragIds,lockedName:lockedHit?entity(id)?.name:null,positions,syncedHold,base:C.clone(song()),started:false,readOnly:tool!=='initial'&&!selectedCue};}
 else if(corner&&!rehearsal){const [moveId,rawIdx]=corner.dataset.corner.split(':'),index=+rawIdx,move=selectedEvent()?.cue.moves.find(m=>m.id===moveId);if(!move||index<=0||index>=move.points.length-1)return;inspect={type:'entity',id:move.entityId};selected=[move.entityId];drag={kind:'corner',id:move.id,index,origin:svgPoint(ev),base:C.clone(move.points),started:false};}
 else if(bend&&!rehearsal){const move=selectedEvent()?.cue.moves.find(m=>m.id===bend.dataset.bend);if(!move)return;const index=+bend.dataset.segment,origin=svgPoint(ev);let t=.5,d=Infinity;for(let i=1;i<20;i++){const q=C.segment(move.points[index-1],move.points[index],i/20),distance=Math.hypot(q.x-origin.x,q.y-origin.y);if(distance<d){d=distance;t=i/20;}}inspect={type:'entity',id:move.entityId};selected=[move.entityId];if(ev.altKey){drag={kind:'alt-corner',origin,id:move.id,index,base:C.clone(move.points),started:false};}else{drag={kind:'bend',origin,id:move.id,index,t,base:C.clone(move.points),started:false};}}
 else if(handle&&!rehearsal){selectRouteHandle(handle.dataset.handle,false);drag={kind:'handle',origin:svgPoint(ev),handle:handle.dataset.handle,started:false};}
 else if(boundary&&!rehearsal)drag={kind:'boundary',origin:svgPoint(ev),handle:boundary.dataset.boundary,started:false};
 else if(geometry&&!rehearsal){drag={kind:'geometry',origin:svgPoint(ev),index:+geometry.dataset.stagePoint,base:C.clone(target().points),started:false};}
 else if(obj&&!rehearsal&&['wall','backstage','anchor'].includes(obj.dataset.obj)){inspectObject(obj.dataset.obj,obj.dataset.id);const object=target();drag={kind:inspect.type==='anchor'?'anchor':'shape',origin:svgPoint(ev),base:C.clone(inspect.type==='anchor'?{x:object.x,y:object.y}:object.points),started:false};}
 else if(obj&&obj.dataset.obj!=='stage'){inspectObject(obj.dataset.obj,obj.dataset.id);return;}
 else{if(rehearsal)return;drag={kind:'box',origin:svgPoint(ev),started:false,previous:ev.shiftKey?[...selected]:[]};if(!ev.shiftKey){selected=[];inspect={type:selectedCue?'cue':'song',id:selectedCue||songId};}}
 if(drag?.kind==='entities'&&stage25DProgress&&drag.positions[item.dataset.entity]){
  // Preserve the pointer-to-foot offset in screen space, including grabs on the head.
  const foot=drag.positions[item.dataset.entity],p=project25D(foot.x,foot.y,0,show().stage);
  const screen=new DOMPoint(p.x,p.y).matrixTransform($('#scene25d').getScreenCTM());
  drag.grab={x:screen.x-ev.clientX,y:screen.y-ev.clientY};drag.origin=foot;
 }
 if(drag)drag.viewBox=$('#stage').getAttribute('viewBox');$('#stage').focus({preventScroll:true});$('#stage').setPointerCapture(ev.pointerId);renderInspector();renderStage();
});
$('#stage').addEventListener('pointermove',ev=>{
 if(stagePanGesture){moveStagePan(ev);return;}
 if(!drag)return;
 const p=svgPoint(drag.grab?{clientX:ev.clientX+drag.grab.x,clientY:ev.clientY+drag.grab.y}:ev);let dx=p.x-drag.origin.x,dy=p.y-drag.origin.y;
 if(Math.abs(dx)+Math.abs(dy)<.25&&!drag.started)return;
 if(drag.kind==='entities'&&drag.lockedName&&!drag.ids.length){toast(ui`「${drag.lockedName}」已锁定，解锁后可移动位置。`);drag=null;return;}
 if(drag.readOnly&&drag.kind==='entities'){toast(tr('此处还没有步骤，先点「＋ 添加动作」。'));drag=null;return;}
 if(!drag.started){if(drag.kind!=='box'&&drag.kind!=='hand-prop')snapshot();drag.started=true;}
 if(drag.kind==='hand-prop'){
  drag.curPos=p;
  drag.dropTarget=typeof findPropDropTarget==='function'?findPropDropTarget(song(),drag.id,p,typeof propEditTime==='function'?propEditTime():current,drag.visualScale):null;
 }else if(drag.kind==='prop-resize'){
  const en=show().props.find(x=>x.id===drag.id);
  if(en){
   const rad=-drag.angle*Math.PI/180,c=Math.cos(rad),sn=Math.sin(rad);
   const rdx=p.x-drag.center.x,rdy=p.y-drag.center.y;
   const lx=Math.abs(rdx*c-rdy*sn),ly=Math.abs(rdx*sn+rdy*c);
   const step=snapToGrid?1:.5;
   en.width=Math.max(4,Math.min(180,Math.round((lx*2)/step)*step));
   en.height=Math.max(4,Math.min(180,Math.round((ly*2)/step)*step));
   changed();
  }
 }else if(drag.kind==='prop-rotate'){
  const q=song(),en=show().props.find(x=>x.id===drag.id);
  if(en){
   const raw=Math.atan2(p.y-drag.center.y,p.x-drag.center.x)*180/Math.PI+90;
   const snapped=Math.round(C.normalizeAngle(raw)/15)*15;
   const deg=Math.abs(C.normalizeAngle(raw-snapped))<6?snapped:Math.round(C.normalizeAngle(raw));
   if(tool==='initial'||!selectedEvent()){en.angle=deg;if(q.initialFacing)q.initialFacing[en.id]=deg;}
   else{
    let m=selectedEvent().cue.moves.find(x=>x.entityId===en.id);
    if(!m){const from=C.beforeCue(q,selectedEvent().cue.id,en.id);if(from){C.setDestinations(q,selectedEvent().cue.id,{[en.id]:from},linkNext);m=selectedEvent().cue.moves.find(x=>x.entityId===en.id);}}
    if(m)m.facing=deg;else en.angle=deg;
   }
   changed();
  }
 }else if(drag.kind==='entities'){
  if(drag.syncedHold&&!choreoDragSyncHintShown){choreoDragSyncHintShown=true;toast(tr('牵手同步走路中（按住 Alt 可单独微调其中一人）。'));}
  if(snapToGrid&&drag.ids.length){const first=drag.positions[drag.ids[0]];dx=Math.round(first.x+dx)-first.x;dy=Math.round(first.y+dy)-first.y;}
  const positions={};for(const id of drag.ids){const original=drag.positions[id];if(original)positions[id]={x:Math.round((original.x+dx)*10)/10,y:Math.round((original.y+dy)*10)/10};}
  const q=song();q.initial=C.clone(drag.base.initial);q.cues=C.clone(drag.base.cues);applyPositions(positions);
 }else if(drag.kind==='facing'){
  const q=song(),ap=drag.actorPos,raw=Math.atan2(p.y-ap.y,p.x-ap.x)*180/Math.PI;
  const deg=typeof snapFacingAngle==='function'?snapFacingAngle(q,drag.id,raw,ap):Math.round(C.normalizeAngle(raw));
  if(tool==='initial'){q.initialFacing||={};q.initialFacing[drag.id]=deg;}
  else if(selectedEvent()){let m=selectedEvent().cue.moves.find(x=>x.entityId===drag.id);if(!m){const from=C.beforeCue(q,selectedEvent().cue.id,drag.id);if(from){C.setDestinations(q,selectedEvent().cue.id,{[drag.id]:from},linkNext);m=selectedEvent().cue.moves.find(x=>x.entityId===drag.id);}}if(m)m.facing=deg;}
  changed();
 }else if(drag.kind==='bend'){const move=selectedEvent()?.cue.moves.find(m=>m.id===drag.id);if(move){move.points=C.clone(drag.base);C.bendSegment(move.points,drag.index,dx,dy,drag.t);changed();}
 }else if(drag.kind==='corner'){const move=selectedEvent()?.cue.moves.find(m=>m.id===drag.id);if(move&&move.points[drag.index]){move.points=C.clone(drag.base);const pt=move.points[drag.index];pt.x=snapToGrid?Math.round(p.x):p.x;pt.y=snapToGrid?Math.round(p.y):p.y;delete pt.c1;delete pt.c2;if(move.points[drag.index+1]){delete move.points[drag.index+1].c1;delete move.points[drag.index+1].c2;}changed();}
 }else if(drag.kind==='alt-corner'){const move=selectedEvent()?.cue.moves.find(m=>m.id===drag.id);if(move){move.points=C.clone(drag.base);C.insertSharpCorner(move.points,drag.index,{x:snapToGrid?Math.round(p.x):p.x,y:snapToGrid?Math.round(p.y):p.y});changed();}
 }else if(['geometry','shape','anchor'].includes(drag.kind)){
  const object=target();if(object){if(drag.kind==='anchor'){object.x=prettyCoordinate(drag.base.x+dx);object.y=prettyCoordinate(drag.base.y+dy);}else{object.points=C.clone(drag.base);const move=p=>{p.x=prettyCoordinate(p.x+dx);p.y=prettyCoordinate(p.y+dy);};if(drag.kind==='shape')for(const p of object.points){move(p);if(p.c1)move(p.c1);if(p.c2)move(p.c2);}else{const p=object.points[drag.index];move(p);if(p.c2)move(p.c2);if(object.points[drag.index+1]?.c1)move(object.points[drag.index+1].c1);}}changed();}
 }else if(drag.kind==='handle'||drag.kind==='boundary'){
  const [i,key]=drag.handle.split(':');const points=drag.kind==='boundary'?show().stage.boundary:target()?.points;if(points){const dest=key==='point'?points[+i]:points[+i][key];dest.x=snapToGrid?Math.round(p.x):p.x;dest.y=snapToGrid?Math.round(p.y):p.y;changed();}
 }else {const lo={x:Math.min(p.x,drag.origin.x),y:Math.min(p.y,drag.origin.y)},hi={x:Math.max(p.x,drag.origin.x),y:Math.max(p.y,drag.origin.y)};selected=[...new Set([...drag.previous,...activeEntities().filter(e=>{const pos=viewPosition(e.id);return pos&&pos.x>=lo.x&&pos.x<=hi.x&&pos.y>=lo.y&&pos.y<=hi.y;}).map(e=>e.id)])];inspect={type:selected.length>1?'group':selected.length?'entity':'cue',id:selected.length===1?selected[0]:selectedCue};}
 renderStage();
 if(drag.kind==='box'){
  const lo={x:Math.min(p.x,drag.origin.x),y:Math.min(p.y,drag.origin.y)},hi={x:Math.max(p.x,drag.origin.x),y:Math.max(p.y,drag.origin.y)};
  const p25d=typeof stage25DProgress==='number'?stage25DProgress:(typeof stageView25D!=='undefined'&&stageView25D?1:0);
  if(p25d>0.001&&$('#scene25d')&&typeof poly25D==='function'){
   $('#scene25d').insertAdjacentHTML('beforeend',`<path d="${poly25D([[lo.x,lo.y,0],[hi.x,lo.y,0],[hi.x,hi.y,0],[lo.x,hi.y,0]],show().stage,p25d)}" fill="#9c7b3528" stroke="#e8b959" stroke-width=".45" pointer-events="none"/>`);
  }else if($('#scene')){
   $('#scene').insertAdjacentHTML('beforeend',`<rect x="${lo.x}" y="${lo.y}" width="${Math.abs(dx)}" height="${Math.abs(dy)}" fill="#9c7b3520" stroke="#9c7b35" stroke-width=".3"/>`);
  }
 }
});
$('#stage').addEventListener('pointerup',()=>{if(!drag)return;const prev=drag,moved=prev.started;if(moved)lastStageTap=null;drag=null;if(prev.kind==='hand-prop'&&moved&&typeof commitHandPropDrop==='function'){snapshot();commitHandPropDrop(prev.id,prev.curPos,prev.dropTarget);renderAll();return;}if(moved)renderAll();else{renderStage();renderInspector();renderEditorBar();if(bottomTab==='timeline')renderTimeline();if(leftTab!=='songs')renderLeft();}});
$('#stage').addEventListener('pointercancel',()=>{drag=null;lastStageTap=null;renderAll();});
for(const [id,axis,prop,min,max,invert] of [['leftSplit','x','--left',130,420,false],['rightSplit','x','--right',230,520,true],['bottomSplit','y','--bottom',160,600,true]])$('#'+id).addEventListener('pointerdown',e=>{e.preventDefault();const start=axis==='x'?e.clientX:e.clientY,initial=parseFloat(getComputedStyle(document.documentElement).getPropertyValue(prop));const move=ev=>{const delta=(axis==='x'?ev.clientX:ev.clientY)-start;document.documentElement.style.setProperty(prop,Math.max(min,Math.min(max,initial+(invert?-delta:delta)))+'px');};const up=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',up);updatePlayhead();};document.addEventListener('pointermove',move);document.addEventListener('pointerup',up,{once:true});});

async function deleteProductionEntity(s,en){
 if(!en||!canEdit())return;
 const id=en.id;
 if(!await confirmAction(ui`从整场演出删除「${en.name}」及其在各曲目的走位？可以撤销。`))return;
 mutate(()=>{
  s.actors=s.actors.filter(actor=>actor.id!==id);
  s.props=s.props.filter(prop=>prop.id!==id);
  if(s.lightingScenes){for(const sc of s.lightingScenes)if(sc.actorId===id){sc.actorId=null;if(sc.spotTarget==='actor')sc.spotTarget='off';}}
  for(const q of s.songs){
   q.castIds=q.castIds.filter(actorId=>actorId!==id);
   q.propIds=q.propIds.filter(propId=>propId!==id);
   delete q.initial[id];
   if(q.initialFacing){delete q.initialFacing[id];if(!Object.keys(q.initialFacing).length)delete q.initialFacing;}
   if(q.partnerLinks){q.partnerLinks=q.partnerLinks.filter(l=>l.a!==id&&l.b!==id);if(!q.partnerLinks.length)delete q.partnerLinks;}
   if(q.stageEffects){for(const f of q.stageEffects)if(Array.isArray(f.entityIds))f.entityIds=f.entityIds.filter(x=>x!==id);}
   if(q.propEvents){
    q.propEvents=q.propEvents.filter(ev=>ev.propId!==id&&ev.actorId!==id);
    for(const ev of q.propEvents){
     if(ev.fromActorId===id)delete ev.fromActorId;
     if(ev.onPropId===id){delete ev.onPropId;if(!C.point(ev)){ev.x=0;ev.y=0;}}
    }
    if(!q.propEvents.length)delete q.propEvents;
   }
   if(q.actorStates){q.actorStates=q.actorStates.filter(st=>st.actorId!==id);if(!q.actorStates.length)delete q.actorStates;}
   if(q.lightingCues){for(const lc of q.lightingCues)if(lc.desk?.actorId===id){lc.desk.actorId=null;if(lc.desk.spotTarget==='actor')lc.desk.spotTarget='off';}}
   for(const cue of q.cues)cue.moves=cue.moves.filter(move=>move.entityId!==id);
   for(const note of q.annotations)note.entityIds=(note.entityIds||[]).filter(entityId=>entityId!==id);
   for(const lyric of q.lyrics)if(lyric.speakerIds)lyric.speakerIds=lyric.speakerIds.filter(speakerId=>speakerId!==id);
  }
 },false,true);
 selected=[];selectedRouteNode=null;
 if(focusActor===id)focusActor=song().castIds[0]||'';
 inspect={type:'song',id:songId};
 renderAll();toast(ui`已删除「${en.name}」，可以撤销。`);
}

async function action(a){
 if(videoExporting||stepMediaBusy){toast(tr('正在处理素材，请完成或取消后再操作。'));return;}
 if(operationsAction(a))return;
 if(a==='alignment-check'){openAlignmentDialog();return;}
 if(a==='feature-find'){featureFinderOpen();return;}
 if(a==='tutorial-start'){await startTutorial();return;}
 if(a==='mode-guide'){modeGuideDialog();return;}
 if(a==='faq'){if(typeof faqDialog==='function')faqDialog();return;}
 if(a.startsWith('faq:')){if(typeof faqDialog==='function')faqDialog(a.slice(4));return;}
 if(a==='guide-import'){openDialog();return;}
 if(a==='guide-edit-details'){await humanAction('human-tour');return;}
 if(a.startsWith('guide-mode:')){
  const which=a.slice(11);
  if(modeGuideEntries.some(([id])=>id===which)){
   closeModal();
   await action('mode-'+which);
  }
  return;
 }
 if(a==='mode-cast'){await action('mode-'+lastCastMode);return;}
 if(a==='rehearsal-prev-move'){jumpActorMove(-1);return;}
 if(a==='rehearsal-next-move'){jumpActorMove(1);return;}
 if(a==='mode-show'){if(typeof openShowMode==='function')openShowMode();return;}
 if(a.startsWith('show-')){if(typeof showAction==='function'&&await showAction(a))return;}
 if(typeof showModeOpen!=='undefined'&&showModeOpen&&['mode-edit','mode-rehearse','mode-sing','mode-song-video','mode-reminder'].includes(a)&&typeof leaveShowMode==='function')leaveShowMode();
 if(a==='mode-reminder'){openReminder();return;}
 if(a==='mixer'){if(typeof StagebookMixer!=='undefined')StagebookMixer.openMixerDialog();return;}
 if(typeof lightingDeskAction==='function'&&lightingDeskAction(a))return;
 if(typeof stagePolishAction==='function'&&stagePolishAction(a))return;
 if(typeof stageExtrasAction==='function'&&stageExtrasAction(a))return;
 if(a.startsWith('reminder-')){await reminderAction(a);return;}
 if(reminderOpen&&['mode-edit','mode-rehearse','mode-sing','mode-song-video','mode-show'].includes(a))leaveReminder();
 if(a==='mode-song-video'){openSongVideo();return;}
 if(a.startsWith('song-video-')){await songVideoAction(a);return;}
 if(songVideoOpen&&['mode-edit','mode-rehearse','mode-sing','mode-show'].includes(a))leaveSongVideo();
 if(a.startsWith('media-')&&await stepMediaAction(a))return;
 if(a.startsWith('delete-actor:')){
  const s=show(),id=a.slice('delete-actor:'.length);
  await deleteProductionEntity(s,s.actors.find(actor=>actor.id===id));return;
 }
 if(a==='video-export'){videoExportDialog();return;}
 if(a==='versions'){versionsDialog();return;}
 if(a==='handoff-info'){handoffDialog();return;}
 if(a==='session-list'){openSessionList();return;}
 if(a==='session-actor'){openSessionList(focusActor);return;}
 if(a==='session-unlink'){unlinkSessionAnnotation();return;}
 if(a==='play'){singleStepEnd=null;await play();return;}
 if(a==='seek-time'){goToTimeDialog();return;}
 if(a==='stage-fullscreen'){await toggleStageFullscreen();return;}
 if(a==='layout-stage'){toggleStageFocus();return;}
 if(a==='layout-timeline'){toggleTimelineHeight();return;}
 if(a.startsWith('left-')){leftTab=a.slice(5);renderLeft();return;}
 if(a==='bottom-lyrics'){setLyricsVisible(true);return;}
 if(a.startsWith('bottom-')){bottomTab=a.slice(7);renderBottom();return;}
 if(await singingAction(a))return;
 if(await editingAction(a))return;
 if(typeof choreoAction==='function'&&await choreoAction(a))return;
 if(typeof propsAction==='function'&&await propsAction(a))return;
 if(typeof StagebookUpdater!=='undefined'&&await StagebookUpdater.updaterAction(a))return;
 if(a==='timeline-follow-step'){const e=selectedEvent(),m=e?.cue.moves.find(m=>m.entityId===selected[0]);if(m)mutate(()=>{delete m.startOffset;delete m.duration;});return;}
 if(timelineAction(a))return;
 if(await audioAction(a))return;
 if(await lyricsAction(a))return;
 if(await humanAction(a))return;
 const q=song(),s=show(),t=target();
 switch(a){
 case 'library':libraryDialog();break;
 case 'storage-manager':if(typeof StagebookStorage!=='undefined')await StagebookStorage.storageManagerDialog();break;
case 'team-sync':if(typeof StagebookTeam!=='undefined')await StagebookTeam.teamSyncDialog();break;
 case 'open':openDialog();break;
 case 'save':await saveWork();break;
 case 'save-folder':await saveFolder();break;
 case 'export-all':await exportPackage(lib.shows);break;
 case 'reload':await reloadFolder();break;
 case 'export':exportDialog();break;
 case 'appearance':appearanceDialog();break;
 case 'help':helpDialog();break;
 case 'search':searchDialog();break;
 case 'undo':undo();break;
 case 'redo':undo(true);break;
 case 'mode-edit':pause();rehearsal=false;stagePhase='end';renderAll();break;
 case 'mode-rehearse':pause();rehearsal=true;stagePhase='live';tool='select';focusActor=selected.find(id=>q.castIds.includes(id))||focusActor||q.castIds[0]||'';renderAll();break;
 case 'view':viewDialog();break;
 case 'issues':issuesDialog();break;
 case 'tool-select':tool='select';stagePhase='end';renderAll();break;
 case 'tool-initial':pause();rehearsal=false;tool='initial';current=0;selected=[];inspect={type:'song',id:songId};renderAll();break;
 case 'rotate':rotation=(rotation+90)%360;renderStage();break;
 case 'zoom-in':zoomStage(1.2);break;
 case 'zoom-out':zoomStage(1/1.2);break;
 case 'zoom-reset':zoomStage(0);break;
 case 'song-settings':case 'inspect-song':pause();rehearsal=false;inspectObject('song-settings',songId);break;
 case 'show-settings':rehearsal=false;inspectObject('show',showId);break;
 case 'stage-settings':rehearsal=false;inspectObject('stage',showId);break;
 case 'previous':nextStep(-1);break;
 case 'next':nextStep(1);break;
 case 'loop':loopDialog();break;
 case 'playback-settings':playbackDialog();break;
 case 'toggle-step-pauses':setStepPauses(!stepPausesEnabled());break;
 case 'audio':$('#audioInput').click();break;
 case 'lyrics':if(singing||canEdit())lyricsDialog();break;
 case 'add-cue':createNextStep();break;
 case 'add-actor':addEntity(false);break;
 case 'add-prop':addEntity(true);break;
 case 'add-song':nameDialog(tr('添加曲目'),tr('曲目名称'),async name=>{const n=C.newSong(name);mutate(()=>s.songs.push(n),false);await switchSong(n.id);},'填歌曲或场次名，例如「开场合唱」。');break;
 case 'duplicate-song':{const n=C.clone(q);n.id=C.id('song');n.title+=tr(' · 副本');const assets=new Map(),prefix=`shows/${s.id}/songs/${q.id}/`;for(const ref of songMediaReferences(s,q)){const existingHandle=!pendingAssets.has(ref.key)?resources.get(ref.key):null;if(existingHandle?.desktopDirId&&existingHandle?.desktopRelPath){assets.set(`shows/${s.id}/songs/${n.id}/`+ref.key.slice(prefix.length),existingHandle);}else{const file=await resourceFile(ref.key);if(file)assets.set(`shows/${s.id}/songs/${n.id}/`+ref.key.slice(prefix.length),file);}}mutate(()=>{for(const [key,file]of assets)pendingAssets.set(key,file);s.songs.splice(s.songs.indexOf(q)+1,0,n);},false);await switchSong(n.id);break;}
 case 'delete-song':if(s.songs.length===1){toast(tr('每场演出至少保留一个曲目。'));break;}if(await confirmAction(tr('删除此曲目及其走台？可通过撤销恢复。'))){mutate(()=>s.songs=s.songs.filter(x=>x.id!==q.id),false);await switchSong(s.songs[0].id);}break;
 case 'delete-show':if(lib.shows.length===1){toast(tr('演出库至少保留一场演出。'));break;}if(await confirmAction(tr('删除这场演出？可通过撤销恢复。'))){mutate(()=>lib.shows=lib.shows.filter(x=>x.id!==s.id),false);await switchShow(lib.shows[0].id);}break;
 case 'delete-entity':await deleteProductionEntity(s,t);break;
 case 'delete-cue':deleteCurrentStep();break;
 case 'duplicate-cue':duplicateCurrentStep();break;
 case 'cue-up':case 'cue-down':reorderCurrentStep(a==='cue-up'?-1:1);break;
 case 'delete-move':mutate(()=>{const owner=q.cues.find(c=>c.moves.some(m=>m.id===t.id));if(owner)C.removeActions(q,owner.id,[t.entityId],linkNext);},false);inspectObject('cue',selectedCue);renderAll();break;
 case 'route-straight':mutate(()=>t.points.forEach(p=>{delete p.c1;delete p.c2;}));break;
 case 'route-curve':mutate(()=>{for(let i=1;i<t.points.length;i++){const b=t.points[i],a=t.points[i-1],dx=b.x-a.x,dy=b.y-a.y;b.c1={x:a.x+dx/3-dy*.2,y:a.y+dy/3+dx*.2};b.c2={x:a.x+dx*2/3-dy*.2,y:a.y+dy*2/3+dx*.2};}});break;
 case 'route-add':insertSelectedRoutePoint();break;
 case 'add-lyric':{const l={id:C.id('lyric'),start:current,end:current+4,text:tr('新的一句歌词'),notes:''};mutate(()=>q.lyrics.push(l),false);inspectObject('lyric',l.id);renderAll();break;}
 case 'delete-lyric':mutate(()=>q.lyrics=q.lyrics.filter(l=>l.id!==t.id),false);inspect={type:'song',id:q.id};renderAll();break;
 case 'add-annotation':{const n={id:C.id('note'),title:tr('排练记录'),start:null,end:null,entityIds:[...selected],notes:''};mutate(()=>q.annotations.push(n),false);inspectObject('annotation',n.id);renderAll();break;}
 case 'delete-annotation':mutate(()=>q.annotations=q.annotations.filter(n=>n.id!==t.id),false);inspect={type:'song',id:q.id};renderAll();break;
 case 'entity-records':actorRecords(t.id);break;
 case 'actor-records':actorRecords(focusActor);break;
 case 'add-anchor':mutate(()=>s.stage.anchors.push({id:C.id('mark'),name:tr('新标记'),kind:'mark',x:0,y:0,notes:''}),false);inspectObject('anchor',s.stage.anchors.at(-1).id);break;
 case 'add-wall':mutate(()=>s.stage.walls.push({id:C.id('wall'),name:tr('新墙'),points:[{x:-10,y:-20},{x:10,y:-20}],notes:''}),false);inspectObject('wall',s.stage.walls.at(-1).id);break;
 case 'add-backstage':mutate(()=>s.stage.backstage.push({id:C.id('back'),name:tr('新后台'),points:[{x:-20,y:-55},{x:20,y:-55},{x:20,y:-35},{x:-20,y:-35}],notes:''}),false);inspectObject('backstage',s.stage.backstage.at(-1).id);break;
 case 'delete-stage-object':{const key={anchor:'anchors',wall:'walls',backstage:'backstage'}[inspect.type];mutate(()=>s.stage[key]=s.stage[key].filter(x=>x.id!==t.id),false);inspectObject('stage',s.id);renderAll();break;}
 case 'stage-json':jsonStageDialog();break;
 case 'shift-times':shiftDialog();break;
 case 'remove-audio':if(q.audio){mutate(()=>q.audio=null,false);await loadAudio();renderAll();}break;
 }
}
function libraryDialog(){modal(tr('演出库'),ui`<div class="row"><span class="muted">每场演出独立保存舞台、角色、道具与曲目。</span><span class="spacer"></span><button id="newShow" class="gold">＋ 新建演出</button></div><div class="librarygrid" style="margin-top:18px">`+lib.shows.map((s,i)=>ui`<div class="librarycard ${s.id===showId?'active':''}" data-library-show="${esc(s.id)}"><div class="eyebrow">PRODUCTION ${String(i+1).padStart(2,'0')}</div><h3>${esc(s.title)}</h3><p class="muted">${s.songs.length} 首曲目 · ${s.actors.length} 位角色</p><span class="tag">LOCAL / OFFLINE</span></div>`).join('')+'</div>');$('#newShow').onclick=()=>nameDialog(tr('新建演出'),tr('演出名称'),async title=>{const s=C.newShow(title);mutate(()=>lib.shows.push(s),false);await switchShow(s.id);},'填剧目或演出的名称，例如「音乐剧社冬季公演」。');$$('[data-library-show]').forEach(el=>el.onclick=()=>{closeModal();switchShow(el.dataset.libraryShow);});}
function actorRecords(id){const name=displayName(entity(id)),rows=records().filter(r=>r.showId===showId&&(!r.songId||r.songId===songId)&&(!r.entityIds.length||r.entityIds.includes(id)));const moves=C.events(song()).flatMap(e=>e.cue.moves.filter(m=>m.entityId===id).map(m=>({showId,songId,type:'move',id:m.id,label:e.cue.title+' · '+fmt(C.moveEvent(e,m).start)+' → '+fmt(C.moveEvent(e,m).end),notes:m.notes||e.cue.notes||tr('按舞台路线移动'),time:C.moveEvent(e,m).start,entityIds:[id]})));modal(name+tr(' · 本曲目完整记录'),[...moves,...rows.filter(r=>r.type!=='move')].map(recordHTML).join('')||tr('<div class="empty">还没有为此角色添加走台或备注。</div>'));}
function searchDialog(){modal(tr('检索整个演出库'),ui`<input id="searchInput" class="full" placeholder="角色、歌词、动作、道具或任意备注关键词"><div id="searchResults"></div>`);const input=$('#searchInput');input.oninput=()=>{const term=input.value.trim().toLowerCase();$('#searchResults').innerHTML=term?records().filter(r=>(r.label+' '+r.notes).toLowerCase().includes(term)).map(recordHTML).join('')||tr('<div class="empty">没有匹配的记录。</div>'):tr('<div class="empty">搜索所有演出里的备注，点击结果跳回对应对象。</div>');};input.oninput();input.focus();}
function issueContext(issue){
 const events=C.events(song()),event=events.find(e=>e.cue.id===issue.id||e.cue.moves.some(m=>m.id===issue.id)),move=event?.cue.moves.find(m=>m.id===issue.id),actor=entity(move?.entityId||issue.id),span=move?C.moveEvent(event,move):event;
 let text=issue.text;for(const en of activeEntities())text=text.replace('：'+en.id,'：'+en.name);
 const names={song:song().title,stage:tr('舞台'),show:show().title,lyric:tr('歌词'),annotation:tr('排练记录')};
 return {event,move,span,text,label:[event?ui`第 ${events.indexOf(event)+1} 步 · ${event.cue.title}`:names[issue.type]||tr('舞台对象'),actor?.name,span?`${fmt(span.start)} → ${fmt(span.end)}`:''].filter(Boolean).join(' · ')};
}
function locateIssue(index){
 const issue=issuesCache[index];if(!issue)return;const context=issueContext(issue);pause();singleStepEnd=null;closeModal();rehearsal=false;
 if(context.span)positionMusicCursor(context.span.start);
 if(issue.type==='entity'){tool='initial';stagePhase='start';}
 inspectObject(issue.type,issue.id);$('#workspace').classList.add('show-right');$('#inspector').scrollTop=0;renderAll();
}
function issuesDialog(){pause();issuesCache=C.issues(show(),song());modal(tr('本曲目检查'),ui`<p class="context-tip">已暂停播放。点击一项，直接修改对应演员的路线或时间。</p>`+issuesCache.map((i,n)=>{const c=issueContext(i);return ui`<button class="issue full ${i.level==='warning'?'warn':''}" data-issue="${n}"><b>${esc(c.label)}</b><span>${esc(c.text)}</span><small>定位并修改 →</small></button>`;}).join('')+(issuesCache.length?'':tr('<div class="empty">✓ 当前曲目未发现编排错误</div>')));}
function viewDialog(){modal(tr('调整工作区'),ui`<div class="stack"><label><input type="checkbox" id="viewLeft" ${!$('#workspace').classList.contains('noleft')?'checked':''}> 曲目／角色／道具列表</label><label><input type="checkbox" id="viewRight" ${!$('#workspace').classList.contains('noright')?'checked':''}> 详情、备注与演员提示</label><label><input type="checkbox" id="viewBottom" ${!$('#workspace').classList.contains('nobottom')?'checked':''}> 时间轴和歌词区域</label></div><p class="footer-note">拖动面板之间的分隔线调整大小。隐藏面板后，舞台自动占据释放的空间。隐藏时间轴时仍可用空格播放／暂停，方向键逐步查看。</p><button id="viewReset">恢复默认布局</button>`);for(const [id,cls]of [['viewLeft','noleft'],['viewRight','noright'],['viewBottom','nobottom']])$('#'+id).onchange=e=>$('#workspace').classList.toggle(cls,!e.target.checked);$('#viewReset').onclick=()=>{$('#workspace').className='workspace';document.documentElement.style.removeProperty('--left');document.documentElement.style.removeProperty('--right');document.documentElement.style.removeProperty('--bottom');stageFocusPrevious=null;timelineHeightPrevious=null;updateLayoutControls();closeModal();renderStage();if(bottomTab==='timeline')renderTimeline();};}
function loopDialog(){modal(tr('局部循环'),ui`<div class="two"><label class="field"><span>开始秒数</span><input id="loopStart" type="number" min="0" step=".1" value="${activeTransportLoop()?.start??current}"></label><label class="field"><span>结束秒数</span><input id="loopEnd" type="number" min="0" step=".1" value="${activeTransportLoop()?.end??Math.min(time(),current+12)}"></label></div><div class="dialogactions"><button id="clearLoop">关闭循环</button><button id="setLoop" class="gold">启用循环</button></div>`);$('#clearLoop').onclick=()=>{markTransportLoop('clear');closeModal();};$('#setLoop').onclick=()=>{const start=+$('#loopStart').value,end=+$('#loopEnd').value;if(!(end>start&&start>=0&&end<=time()))return toast(tr('结束时间需大于开始时间，且在本曲目范围内。'));setTransportLoop(start,end);seek(start);closeModal();updateTransport();};}
function playbackDialog(){modal(tr('排练播放设置'),ui`<label class="smallcheck"><input type="checkbox" id="modalStepPauses" ${stepPausesEnabled()?'checked':''}>允许步骤结束后暂停</label><p class="footer-note">关闭后，本场所有曲目连续播放；各步骤原有的暂停设置会保留。「预览本步」仍在本步结束时停止。</p><label class="field"><span>播放速度</span><select id="modalSpeed">${[.5,.75,1,1.25,1.5].map(v=>`<option value="${v}" ${rate===v?'selected':''}>${v}×</option>`).join('')}</select></label><label class="field"><span>开始前倒数</span><select id="modalLead">${[0,3,5].map(v=>`<option value="${v}" ${+$('#leadIn').value===v?'selected':''}>${v?v+tr(' 秒'):tr('无')}</option>`).join('')}</select></label><button data-action="loop">设置局部循环</button>`);$('#modalStepPauses').onchange=e=>setStepPauses(e.target.checked);$('#modalSpeed').onchange=e=>{rate=+e.target.value;audio.playbackRate=rate;audio.preservesPitch=true;$('#speed').value=rate;if(typeof StagebookMixer!=='undefined')StagebookMixer.updateRate(rate);if(typeof syncRefPipVideo==='function')syncRefPipVideo();};$('#modalLead').onchange=e=>$('#leadIn').value=e.target.value;}
function shiftDialog(){modal(tr('整体调整时间'),ui`<p class="muted">移动指定秒数之后的走台、歌词和有时间的备注。只适用于按时间编排；不会剪辑或移动 MP3。</p><div class="two"><label class="field"><span>从多少秒开始</span><input id="shiftFrom" type="number" value="${current}" min="0"></label><label class="field"><span>移动多少秒（负数为提前）</span><input id="shiftBy" type="number" value="2" step=".1"></label></div><button id="applyShift" class="gold">应用调整</button>`);$('#applyShift').onclick=()=>{if(song().mode!=='timed')return toast(tr('先在曲目设置切换为按时间编排。'));const from=+$('#shiftFrom').value,by=+$('#shiftBy').value;mutate(()=>{for(const c of song().cues)if(c.at>=from)c.at=Math.max(0,c.at+by);for(const l of song().lyrics){if(l.start>=from){l.start=Math.max(0,l.start+by);l.end=Math.max(l.start,l.end+by);}}for(const n of song().annotations)if(n.start!=null&&n.start>=from){n.start=Math.max(0,n.start+by);if(n.end!=null)n.end=Math.max(n.start,n.end+by);}});closeModal();};}
function jsonStageDialog(){modal(tr('舞台坐标文本'),ui`<p class="muted">直线节点使用 x、y；曲线目标节点额外包含 c1、c2 两个控制点。此舞台由本场所有曲目共用。</p><textarea id="stageJSON" class="importarea" style="height:350px">${esc(JSON.stringify(show().stage,null,2))}</textarea><div class="dialogactions"><button id="applyStage" class="gold">应用舞台</button></div>`);$('#applyStage').onclick=()=>{try{const stage=JSON.parse($('#stageJSON').value),temp=C.clone(lib);temp.shows.find(s=>s.id===showId).stage=stage;C.checkStructure(temp);mutate(()=>show().stage=stage);closeModal();}catch(e){toast(e.message);}};}
function parseLyrics(text){
 const trimmed=text.trim();if(trimmed.startsWith('[')||trimmed.startsWith('{')){try{const parsed=JSON.parse(trimmed),list=Array.isArray(parsed)?parsed:parsed.lyrics;if(!Array.isArray(list))throw Error(tr('JSON 需要歌词数组。'));return list.map((l,i)=>{if(!C.finite(l.start)||!C.finite(l.end)||l.start<0||l.end<l.start)throw Error(tr('第 ')+(i+1)+tr(' 句时间无效。'));return{id:l.id||C.id('lyric'),start:l.start,end:l.end,text:String(l.text||''),notes:l.notes||'',...(Array.isArray(l.speakerIds)?{speakerIds:l.speakerIds.filter(id=>typeof id==='string')}: {})};});}catch(e){if(trimmed.startsWith('{')||/^\[\s*\{/.test(trimmed))throw e;}}
 const parsed=[];for(const line of trimmed.split(/\r?\n/).filter(x=>x.trim())){
  const m=line.match(/^\s*\[?\s*(\d+(?:\.\d+)?)\s*(?:-->|[-–—,，~]|\s+)\s*(\d+(?:\.\d+)?)\s*\]?\s*(?:[|｜:]\s*)?(.*)$/);
  if(!m)throw Error(tr('无法识别此行：')+line.slice(0,50)+tr('。请用“12.3 - 16.8 | 歌词”或 JSON。'));if(+m[2]<+m[1])throw Error(tr('歌词结束时间不能早于开始时间。'));parsed.push({id:C.id('lyric'),start:+m[1],end:+m[2],text:m[3].trim(),notes:''});
 }return parsed;
}
function lyricsDialog(){modal(tr('导入逐句歌词'),ui`<p class="muted">粘贴 AI 对好的歌词。每行格式：<code>12.3 - 16.8 | 这一句歌词</code><br>也接受 JSON：<code>[{"start":12.3,"end":16.8,"text":"这一句歌词"}]</code></p><textarea id="lyricsText" class="importarea" placeholder="0 - 4.5 | 第一句歌词\n4.5 - 9.2 | 第二句歌词"></textarea><div class="dialogactions"><button id="chooseLyrics">选择 TXT / JSON 文件</button><button id="applyLyrics" class="gold">替换本曲目歌词</button></div><p class="footer-note">已有歌词会被替换，可撤销；走台不会改变。没有音频时也能按秒数静音演示。</p>`);$('#chooseLyrics').onclick=()=>$('#lyricsInput').click();$('#applyLyrics').onclick=()=>{try{const list=parseLyrics($('#lyricsText').value);mutate(()=>song().lyrics=list);closeModal();setLyricsVisible(true);renderLyricsDock(true);}catch(e){toast(e.message);}};}
$('#lyricsInput').onchange=async e=>{const f=e.target.files[0];if(f&&$('#lyricsText'))$('#lyricsText').value=await f.text();e.target.value='';};

