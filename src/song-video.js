/* The full-song player has its own transport and never drives the stage clock. */
let songVideoOpen=false,songVideoSource=null,songVideoPick=null,songVideoFrame=0,songVideoLyricSignature='';
const songVideoRanges=new Map();
const songVideoPlayer=$('#songVideoPlayer'),songVideoScreen=$('#songVideoScreen');

function songVideoDuration(){
 const actual=songVideoPlayer.duration;
 return Number.isFinite(actual)&&actual>0?actual:songVideoSource?.record.duration||0;
}
function currentSongVideoRange(){return songVideoRanges.get(songVideoSource?.key);}
function validSongVideoRange(range){
 return Number.isFinite(range?.start)&&Number.isFinite(range?.end)&&range.start>=0&&
  range.end>range.start&&range.end<=songVideoDuration();
}
function updateSongVideoLyrics(){
 const bar=$('#songVideoLyricBar'),textEl=$('#songVideoLyricText'),jumpEl=$('#songVideoLyricJump');
 if(!bar||!textEl||!jumpEl)return;
 const q=song(),lyrics=[...(q?.lyrics||[])].sort((a,b)=>a.start-b.start||a.end-b.end);
 const visible=songVideoOpen&&Boolean(songVideoSource)&&lyrics.length>0;
 bar.classList.toggle('hidden',!visible);
 if(!visible)return;
 const sig=showId+'/'+songId+'|'+StageI18n.language+'|'+lyrics.map(l=>l.id+':'+l.start+':'+l.text).join('|');
 if(sig!==songVideoLyricSignature){
  jumpEl.innerHTML=`<option value="">${esc(tr('按歌词跳段…'))}</option>`+lyrics.map(l=>`<option value="${esc(l.id)}">${fmt(l.start)} · ${esc((l.text||'').slice(0,36))}</option>`).join('');
  songVideoLyricSignature=sig;
 }
 const t=songVideoPlayer.currentTime||0;
 const active=lyrics.find(l=>l.start<=t&&l.end>t);
 const upcoming=!active?lyrics.find(l=>l.start>t):null;
 if(active){
  setText(textEl,'♪ '+active.text);
  textEl.classList.remove('idle');
 }else if(upcoming){
  setText(textEl,ui`下一句 · ${fmt(upcoming.start)} · ${upcoming.text}`);
  textEl.classList.add('idle');
 }else{
  setText(textEl,tr('间奏 · 选右侧歌词可跳段回看'));
  textEl.classList.add('idle');
 }
}
function updateSongVideoTransport(){
 const duration=songVideoDuration(),current=songVideoPlayer.currentTime||0;
 const seek=$('#songVideoSeek'),play=$('#songVideoPlay');
 seek.max=String(duration);seek.value=String(Math.min(current,duration));seek.setAttribute('aria-valuetext',fmt(current));
 setText($('#songVideoClock'),fmt(current)+' / '+fmt(duration));
 setText(play,songVideoPlayer.paused?'▶':'Ⅱ');
 play.setAttribute('aria-label',tr(songVideoPlayer.paused?'播放':'暂停'));
 updateSongVideoLyrics();
}
function updateSongVideoRange(){
 const range=currentSongVideoRange();
 for(const [edge,selector] of [['start','#songVideoStart'],['end','#songVideoEnd']]){
  const input=$(selector);
  if(input!==document.activeElement)input.value=range?.[edge]!=null?fmt(range[edge],2):'';
 }
 const button=$('#songVideoLoop');
 button.disabled=!songVideoSource?.ready||!validSongVideoRange(range);
 button.setAttribute('aria-pressed',String(!!range?.enabled));
 button.textContent=tr(range?.enabled?'关闭片段循环':'开启片段循环');
 $('#songVideoRangeNote').textContent=range?.enabled?tr('到终点暂停并回到起点'):'';
}
function setSongVideoPoint(edge,value){
 const source=songVideoSource;
 if(!source?.ready)return;
 const duration=songVideoDuration();
 const range={start:null,end:null,enabled:false,...currentSongVideoRange()};
 if(!Number.isFinite(value)||value<0||value>duration){
  toast(tr('请输入视频范围内的时间。'));return;
 }
 if(edge==='end'){
  range.start??=0;
  if(value<=range.start){toast(tr('终点要晚于起点。'));return;}
 }else if(range.end!==null&&value>=range.end){
  range.end=null;
 }
 range[edge]=value;
 range.enabled=validSongVideoRange(range);
 songVideoRanges.set(source.key,range);
 if(range.enabled){
  songVideoPlayer.pause();
  songVideoPlayer.currentTime=range.start;
 }
 updateSongVideoRange();updateSongVideoTransport();
}
function stopSongVideoAtBoundary(ended=false){
 const range=currentSongVideoRange();
 if(!songVideoOpen||!songVideoSource?.ready||!range?.enabled||!validSongVideoRange(range)||
    songVideoPlayer.seeking||!ended&&(songVideoPlayer.paused||songVideoPlayer.currentTime<range.end))return false;
 songVideoPlayer.pause();
 songVideoPlayer.currentTime=range.start;
 updateSongVideoTransport();
 return true;
}
function watchSongVideo(){
 if(!songVideoOpen||songVideoPlayer.paused)return;
 if(stopSongVideoAtBoundary())return;
 updateSongVideoTransport();
 songVideoFrame=requestAnimationFrame(watchSongVideo);
}
async function toggleSongVideo(){
 if(!songVideoSource?.ready)return;
 if(!songVideoPlayer.paused){songVideoPlayer.pause();return;}
 const range=currentSongVideoRange();
 if(range?.enabled&&validSongVideoRange(range)&&
    (songVideoPlayer.currentTime<range.start||songVideoPlayer.currentTime>=range.end))
  songVideoPlayer.currentTime=range.start;
 try{await songVideoPlayer.play();}catch{toast(tr('视频无法开始播放，请重试。'));}
}
function updateSongVideoAvailability(){
 const source=songVideoSource;
 $('#songVideoStatus').textContent=tr(!source?'这首歌还没有排练视频。点「添加视频」选择这首歌的录像。':source.failed?'视频无法读取，请导入完整演出包或重新选择视频。':source.ready?'':'正在读取视频…');
 for(const control of $$('#songVideoScreen button, #songVideoScreen input'))control.disabled=!source?.ready;
 updateSongVideoRange();updateSongVideoTransport();
}
function releaseSongVideo(){
 if(!songVideoSource)return;
 const source=songVideoSource;
 songVideoSource=null;
 cancelAnimationFrame(songVideoFrame);
 songVideoPlayer.pause();songVideoPlayer.removeAttribute('src');songVideoPlayer.load();
 if(source.url)URL.revokeObjectURL(source.url);
}
async function loadSongVideoBlob(source){
 try{
  const file=await resourceFile(source.key);
  if(songVideoSource!==source)return;
  if(!file)throw Error();
  source.url=URL.createObjectURL(file.type===source.record.mimeType?file:new Blob([file],{type:source.record.mimeType}));
  songVideoPlayer.src=source.url;
 }catch{
  if(songVideoSource!==source)return;
  source.failed=true;updateSongVideoAvailability();
 }
}
function renderSongVideo(){
 const panel=$('#songVideoPanel'),tab=$('#songVideoMode');
 $('#workspace').classList.toggle('song-video-mode',songVideoOpen);
 document.body.classList.toggle('song-video-active',songVideoOpen);
 panel.classList.toggle('hidden',!songVideoOpen);
 tab.classList.toggle('selected',songVideoOpen);tab.setAttribute('aria-pressed',String(songVideoOpen));
 if(!songVideoOpen)return;
 const q=song(),record=q?.rehearsalVideo,picker=$('#songVideoSong');
 const options=show().songs.map(item=>'<option value="'+esc(item.id)+'">'+esc(item.title)+'</option>').join('');
 if(picker.innerHTML!==options)picker.innerHTML=options;
 picker.value=q.id;
 $('#songVideoAdd').textContent=tr(record?'更换视频':'添加视频');
 $('#songVideoPipLaunch')?.classList.toggle('hidden',!record);
 $('#songVideoRemove').classList.toggle('hidden',!record);
 $('#songVideoFileName').textContent=record?record.name+' · '+record.width+' × '+record.height+' · '+fmt(record.duration):'';
 songVideoScreen.classList.toggle('hidden',!record);
 if(songVideoSource?.record!==record||songVideoSource?.key!==keyPath()+record?.file){
  releaseSongVideo();
  if(record){
   const source={record,key:keyPath()+record.file,ready:false,failed:false,url:null,direct:false};
   songVideoSource=source;
   const direct=packagedSongVideoURL(source.key)||(typeof StagebookDesktopBridge!=='undefined'?StagebookDesktopBridge.directAssetURL?.(source.key):null)||(typeof StagebookTeam!=='undefined'?StagebookTeam.remoteAssetURL?.(source.key):null);
   if(direct){source.direct=true;songVideoPlayer.src=direct;}else loadSongVideoBlob(source);
  }
 }
 updateSongVideoAvailability();updateSongVideoFullscreenButton();
}

const songVideoPresentation=createViewportPresentation(songVideoScreen,'video-viewport',()=>$('#songVideoFullscreen'),updateSongVideoFullscreenButton);
function updateSongVideoFullscreenButton(){
 const active=songVideoPresentation.active(),button=$('#songVideoFullscreen');
 button.textContent=tr(active?'退出全屏（Esc）':'全屏播放');
 button.setAttribute('aria-pressed',String(active));
}
function exitSongVideoFullscreen(){return songVideoPresentation.exit();}
function toggleSongVideoFullscreen(){if(song()?.rehearsalVideo||songVideoPresentation.active())return songVideoPresentation.toggle();}
function openSongVideo(){
 if(songVideoOpen)return;
 if(singing)exitSinging();
 pause();songVideoOpen=true;renderAll();
}
function leaveSongVideo(){
 if(!songVideoOpen)return;
 songVideoOpen=false;void exitSongVideoFullscreen();releaseSongVideo();
}
function handleSongVideoKey(e,typing,cmd){
 if(cmd&&['z','y','o'].includes(e.key.toLowerCase()))return false;
 if(e.key==='Escape'&&(!typing||songVideoPresentation.active())){
  if(songVideoPresentation.active())void exitSongVideoFullscreen();
  else{leaveSongVideo();renderAll();$('#songVideoMode').focus();}
  e.preventDefault();
 }else if(e.code==='Space'&&!typing&&!e.target.closest?.('button,select,input')){
  e.preventDefault();if(!e.repeat)void toggleSongVideo();
 }
 return true;
}

function songVideoFileMime(file){
 const ext=file.name.split('.').pop().toLowerCase();
 const formats={mp4:'video/mp4',m4v:'video/mp4',webm:'video/webm',mov:'video/quicktime'};
 if(Object.hasOwn(formats,ext))return formats[ext];
 return Object.hasOwn(C.rehearsalVideoMimes,file.type)?file.type:null;
}
async function importSongVideo(file,target){
 if(!file||!target||stepMediaBusy||videoExporting)return;
 const mime=songVideoFileMime(file);
 if(!mime||!file.size){toast(tr('请选择 MP4、WebM 或 MOV 视频。'));return;}
 const {s,q}=target;
 stepMediaBusy=true;const job=mediaProgress(tr('添加歌曲排练视频'));
 try{
  const result=await prepareVideo(file,job,{songMime:mime});job.check();
  if(!lib.shows.includes(s)||!s.songs.includes(q))return;
  const extension=C.rehearsalVideoMimes[result.mimeType];
  if(!extension)throw Error(tr('视频生成格式不受支持。'));
  const path='assets/'+C.id('rehearsal-video')+'.'+extension;
  mutate(()=>{
   if(q.rehearsalVideo)pendingAssets.delete('shows/'+s.id+'/songs/'+q.id+'/'+q.rehearsalVideo.file);
   q.rehearsalVideo={file:path,name:file.name,mimeType:result.mimeType,width:result.width,
    height:result.height,duration:result.duration,bytes:result.blob.size};
   pendingAssets.set('shows/'+s.id+'/songs/'+q.id+'/'+path,result.blob);
  },false);
  if(target.openPip&&q===song()&&typeof refPipOpen!=='undefined'){
   if(typeof releaseRefPipUrl==='function')releaseRefPipUrl();
   if(typeof resetRefPipCalibrationForSong==='function')resetRefPipCalibrationForSong(s,q);
   if(songVideoOpen)leaveSongVideo();
   refPipOpen=true;
  }
  toast(tr('排练视频已添加，保存演出包时会一起带走。'));
 }catch(error){if(error.name!=='AbortError')toast(error.message);}
 finally{job.dispose();closeModal();stepMediaBusy=false;renderAll();}
}
async function songVideoAction(a){
 switch(a){
 case 'song-video-add':
  songVideoPlayer.pause();songVideoPick={s:show(),q:song()};$('#songVideoInput').click();break;
 case 'song-video-remove':{
  const q=song(),record=q.rehearsalVideo;
  if(!record)return;
  const key=keyPath()+record.file;
  songVideoPlayer.pause();
  if(await confirmAction(tr('移除这首歌的排练视频？可以撤销。'))&&q.rehearsalVideo===record){
   mutate(()=>{pendingAssets.delete(key);delete q.rehearsalVideo;});
  }
  break;
 }
 case 'song-video-exit':leaveSongVideo();renderAll();$('#songVideoMode').focus();break;
 case 'song-video-play':await toggleSongVideo();break;
 case 'song-video-fullscreen':await toggleSongVideoFullscreen();break;
 case 'song-video-mark-start':setSongVideoPoint('start',songVideoPlayer.currentTime);break;
 case 'song-video-mark-end':setSongVideoPoint('end',songVideoPlayer.currentTime);break;
 case 'song-video-loop':{
  const range=currentSongVideoRange();
  if(validSongVideoRange(range)){range.enabled=!range.enabled;updateSongVideoRange();}
  break;
 }
 }
}
$('#songVideoInput').addEventListener('change',e=>{
 const file=e.target.files?.[0],target=songVideoPick;
 e.target.value='';songVideoPick=null;void importSongVideo(file,target);
});
$('#songVideoSong').addEventListener('change',e=>{if(e.target.value!==songId)void switchSong(e.target.value);});
$('#songVideoLyricJump')?.addEventListener('change',e=>{
 const id=e.target.value;e.target.value='';
 if(!id||!songVideoSource?.ready)return;
 const line=song()?.lyrics.find(l=>l.id===id);
 if(!line)return;
 songVideoPlayer.currentTime=Math.min(Math.max(0,line.start),songVideoDuration()||line.start);
 updateSongVideoTransport();
});
for(const [edge,selector] of [['start','#songVideoStart'],['end','#songVideoEnd']]){
 $(selector).addEventListener('change',e=>setSongVideoPoint(edge,parsePlaybackTime(e.target.value)));
}
let songVideoPendingSeek=null,songVideoLastScrubAt=0,songVideoScrubTimer=0;
function flushSongVideoScrub(force=false){
 if(songVideoPendingSeek===null)return;
 if(!force&&songVideoPlayer.seeking)return;
 const at=songVideoPendingSeek;
 songVideoPendingSeek=null;
 clearTimeout(songVideoScrubTimer);songVideoScrubTimer=0;
 songVideoLastScrubAt=performance.now();
 songVideoPlayer.currentTime=at;
 updateSongVideoTransport();
}
$('#songVideoSeek').addEventListener('pointerdown',()=>{songVideoPlayer.pause();});
$('#songVideoSeek').addEventListener('input',e=>{
 if(!songVideoSource?.ready)return;
 const at=Number(e.target.value);
 songVideoPlayer.pause();
 const now=performance.now();
 if(!songVideoPlayer.seeking&&(!(typeof canAnimateUI==='function'&&canAnimateUI())||now-songVideoLastScrubAt>=55)){
  songVideoPendingSeek=null;
  clearTimeout(songVideoScrubTimer);songVideoScrubTimer=0;
  songVideoLastScrubAt=now;
  songVideoPlayer.currentTime=at;
  updateSongVideoTransport();
 }else{
  songVideoPendingSeek=at;
  setText($('#songVideoClock'),fmt(at)+' / '+fmt(songVideoDuration()));
  if(!songVideoScrubTimer)songVideoScrubTimer=setTimeout(()=>flushSongVideoScrub(false),65);
 }
});
$('#songVideoSeek').addEventListener('change',()=>flushSongVideoScrub(true));
$('#songVideoSeek').addEventListener('pointerup',()=>flushSongVideoScrub(true));
songVideoPlayer.addEventListener('seeked',()=>flushSongVideoScrub(false));
songVideoPlayer.addEventListener('click',()=>void toggleSongVideo());
songVideoPlayer.addEventListener('loadedmetadata',()=>{
 if(!songVideoSource)return;
 songVideoSource.ready=true;songVideoSource.failed=false;updateSongVideoAvailability();
});
songVideoPlayer.addEventListener('error',()=>{
 const source=songVideoSource;if(!source)return;
 source.ready=false;
 if(source.direct){source.direct=false;void loadSongVideoBlob(source);}
 else{source.failed=true;updateSongVideoAvailability();}
});
songVideoPlayer.addEventListener('play',()=>{
 cancelAnimationFrame(songVideoFrame);songVideoFrame=requestAnimationFrame(watchSongVideo);updateSongVideoTransport();
});
songVideoPlayer.addEventListener('pause',()=>{cancelAnimationFrame(songVideoFrame);updateSongVideoTransport();});
songVideoPlayer.addEventListener('timeupdate',()=>{if(!stopSongVideoAtBoundary())updateSongVideoTransport();});
songVideoPlayer.addEventListener('ended',()=>{stopSongVideoAtBoundary(true);updateSongVideoTransport();});
