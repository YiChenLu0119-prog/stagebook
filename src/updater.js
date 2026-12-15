/* Optional startup update checker with direct platform-aware download.
   100% offline-safe: silent no-op when offline or disabled; sends zero user/show data. */
(function(){
 const REPO='YiChenLu0119-prog/stagebook';
 const LATEST_API='https://api.github.com/repos/'+REPO+'/releases/latest';
 const RELEASES_PAGE='https://github.com/'+REPO+'/releases';
 const DISMISSED_KEY='stagebook.update.dismissed-version';

 const state={
  status:'idle', // 'idle' | 'checking' | 'available' | 'up-to-date' | 'offline' | 'error'
  current:'',
  latest:null,   // { version, tag, name, body, htmlUrl, publishedAt, assets, asset }
  checkedAt:0,
  error:'',
  bannerDismissed:false,
  downloading:false,
  downloadProgress:null, // { received, total, percent }
  downloadedPath:'',
  downloadedName:'',
  dialogOpen:false,
  transientNotice:false,
  lastManual:false
 };
 let transientTimer=null;
 function clearTransientTimer(){if(transientTimer){clearTimeout(transientTimer);transientTimer=null;}}
 function scheduleTransientHide(ms){
  clearTransientTimer();
  transientTimer=setTimeout(()=>{
   transientTimer=null;
   if(state.status!=='available'&&!state.downloading){
    state.transientNotice=false;
    renderUpdateBanner();
   }
  },ms);
 }

 function currentVersion(){
  return String(globalThis.StagebookDesktop?.version||(typeof PAYLOAD!=='undefined'?PAYLOAD.appVersion:globalThis.PAYLOAD?.appVersion)||'0.0.0').trim();
 }

 function parseVersion(raw){
  const text=String(raw||'').trim().replace(/^[vV]/,'');
  const m=text.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/);
  if(!m)return null;
  return {
   nums:[+(m[1]||0),+(m[2]||0),+(m[3]||0),+(m[4]||0)],
   pre:m[5]||''
  };
 }

 function compareVersions(a,b){
  const pa=parseVersion(a),pb=parseVersion(b);
  if(!pa||!pb)return 0;
  for(let i=0;i<4;i++){
   if(pa.nums[i]!==pb.nums[i])return pa.nums[i]>pb.nums[i]?1:-1;
  }
  if(pa.pre===pb.pre)return 0;
  if(!pa.pre)return 1;
  if(!pb.pre)return -1;
  return pa.pre>pb.pre?1:-1;
 }

 function isSafeGithubUrl(url){
  if(typeof url!=='string')return false;
  try{
   const u=new URL(url);
   if(u.protocol!=='https:')return false;
   const h=u.hostname.toLowerCase();
   return h==='github.com'||h==='api.github.com'||h.endsWith('.githubusercontent.com');
  }catch{return false;}
 }

 function detectPlatformHint(){
  const desktopPlat=globalThis.StagebookDesktop?.platform||'';
  if(desktopPlat==='macos-native')return 'macos';
  const ua=typeof navigator!=='undefined'?String(navigator.userAgent||''):'';
  const plat=typeof navigator!=='undefined'?String(navigator.platform||''):'';
  if(/Mac/i.test(plat)||/Macintosh|Mac OS X/i.test(ua))return desktopPlat?'macos':'web';
  if(/Win/i.test(plat)||/Windows/i.test(ua))return desktopPlat?'windows':'web';
  if(/Linux/i.test(plat)&&!/Android/i.test(ua))return desktopPlat?'linux':'web';
  return 'web';
 }

 function pickDownloadAsset(release,platformHint=detectPlatformHint()){
  const assets=(Array.isArray(release?.assets)?release.assets:[])
   .filter(a=>a&&typeof a.name==='string'&&isSafeGithubUrl(a.url||a.browser_download_url))
   .map(a=>({
    name:a.name,
    url:a.url||a.browser_download_url,
    size:Number.isFinite(a.size)?a.size:0
   }));
  const notSource=a=>!/source\.zip$/i.test(a.name);
  const find=pred=>assets.find(a=>notSource(a)&&pred(a));
  let chosen=null;
  if(platformHint==='macos'){
   chosen=find(a=>/\.dmg$/i.test(a.name)&&/arm64|universal|apple/i.test(a.name))
    ||find(a=>/\.dmg$/i.test(a.name))
    ||find(a=>/offline\.zip$/i.test(a.name))
    ||find(a=>/\.zip$/i.test(a.name));
  }else if(platformHint==='windows'){
   chosen=find(a=>/\.(exe|msi)$/i.test(a.name))
    ||find(a=>/offline\.zip$/i.test(a.name))
    ||find(a=>/\.zip$/i.test(a.name));
  }else if(platformHint==='linux'){
   chosen=find(a=>/\.(AppImage|deb)$/i.test(a.name))
    ||find(a=>/offline\.zip$/i.test(a.name))
    ||find(a=>/\.zip$/i.test(a.name));
  }else{
   chosen=find(a=>/offline\.zip$/i.test(a.name))
    ||find(a=>/\.dmg$/i.test(a.name))
    ||find(a=>/\.zip$/i.test(a.name));
  }
  if(chosen)return {...chosen,isDirectAsset:true};
  const fallbackUrl=isSafeGithubUrl(release?.htmlUrl||release?.html_url)?(release.htmlUrl||release.html_url):RELEASES_PAGE;
  return {name:'',url:fallbackUrl,size:0,isDirectAsset:false};
 }

 function formatSizeMB(bytes){
  if(!Number.isFinite(bytes)||bytes<=0)return '';
  if(bytes<1024*1024)return Math.max(1,Math.round(bytes/1024))+' KB';
  return (bytes/(1024*1024)).toFixed(1)+' MB';
 }

 function readDismissedVersion(){
  try{return localStorage.getItem(DISMISSED_KEY)||'';}catch{return '';}
 }
 function writeDismissedVersion(ver){
  try{
   if(ver)localStorage.setItem(DISMISSED_KEY,ver);
   else localStorage.removeItem(DISMISSED_KEY);
  }catch{}
 }

 function normalizeRelease(raw,platformHint){
  if(!raw||typeof raw!=='object')return null;
  const tag=String(raw.tag||raw.tag_name||'').trim();
  const parsed=parseVersion(tag||raw.name||'');
  if(!parsed)return null;
  const version=tag.replace(/^[vV]/,'')||parsed.nums.slice(0,3).join('.');
  const htmlUrl=isSafeGithubUrl(raw.htmlUrl||raw.html_url)?(raw.htmlUrl||raw.html_url):RELEASES_PAGE;
  const assets=Array.isArray(raw.assets)?raw.assets:[];
  const asset=pickDownloadAsset({assets,htmlUrl},platformHint);
  return {
   version,
   tag:tag||('v'+version),
   name:String(raw.name||tag||('v'+version)).trim(),
   body:String(raw.body||'').trim(),
   htmlUrl,
   publishedAt:String(raw.publishedAt||raw.published_at||'').trim(),
   assets,
   asset
  };
 }

 async function fetchLatestReleaseOnce(platformHint){
  const host=globalThis.StagebookDesktop;
  if(host&&typeof host.checkForUpdates==='function'){
   const res=await host.checkForUpdates();
   if(res?.smokeSkipped)return {offline:true,smokeSkipped:true};
   if(!res?.ok)return {offline:Boolean(res?.offline),error:res?.error||''};
   return {ok:true,release:normalizeRelease(res,platformHint)};
  }
  if(typeof fetch!=='function')return {offline:true};
  if(typeof navigator!=='undefined'&&navigator.onLine===false)return {offline:true};
  const ctrl=typeof AbortController==='function'?new AbortController():null;
  const timer=ctrl?setTimeout(()=>ctrl.abort(),12000):null;
  try{
   const resp=await fetch(LATEST_API,{
    headers:{Accept:'application/vnd.github+json'},
    cache:'no-store',
    signal:ctrl?.signal
   });
   if(!resp.ok)return {error:'HTTP '+resp.status};
   const data=await resp.json();
   const rel=normalizeRelease(data,platformHint);
   if(!rel)return {error:'Invalid release payload'};
   return {ok:true,release:rel};
  }catch(e){
   return {offline:true,error:e?.message||''};
  }finally{
   if(timer)clearTimeout(timer);
  }
 }

 async function fetchLatestRelease(platformHint,{retries=1,retryDelayMs=800}={}){
  let res=await fetchLatestReleaseOnce(platformHint);
  let left=Math.max(0,Number(retries)||0);
  while(left>0&&!res?.ok&&!res?.smokeSkipped&&(res?.offline||/^HTTP 5/.test(String(res?.error||'')))){
   if(typeof navigator!=='undefined'&&navigator.onLine===false)break;
   left--;
   if(retryDelayMs>0)await new Promise(resolve=>setTimeout(resolve,retryDelayMs));
   res=await fetchLatestReleaseOnce(platformHint);
  }
  return res;
 }

 function renderUpdateBanner(){
  const bar=typeof $==='function'?$('#updateBanner'):null;
  if(!bar)return;
  const hasAvailable=state.status==='available'&&state.latest&&!state.bannerDismissed&&(readDismissedVersion()!==state.latest.version||state.downloading||state.downloadedPath);
  const showTransient=!hasAvailable&&state.transientNotice&&!state.bannerDismissed&&['checking','up-to-date','offline','error'].includes(state.status);
  const showBar=hasAvailable||showTransient;
  bar.classList.toggle('hidden',!showBar);
  bar.classList.toggle('is-compact',showTransient);
  bar.classList.toggle('is-checking',showTransient&&state.status==='checking');
  bar.classList.toggle('is-ok',showTransient&&state.status==='up-to-date');
  bar.classList.toggle('is-offline',showTransient&&(state.status==='offline'||state.status==='error'));
  if(!showBar){bar.innerHTML='';return;}
  if(showTransient){
   if(state.status==='checking'){
    bar.innerHTML=`<span class="update-banner-text"><span class="update-spin" aria-hidden="true">↻</span><strong>${esc(tr('正在检查新版本…'))}</strong><small>${esc(ui`当前 v${state.current}`)}</small></span>`;
   }else if(state.status==='up-to-date'){
    bar.innerHTML=`<span class="update-banner-text"><strong>✓ ${esc(ui`已是最新版本 v${state.current}`)}</strong></span><span class="update-banner-actions"><button type="button" class="tiny" data-action="update-open-dialog">${esc(tr('详情'))}</button><button type="button" class="tiny update-close" data-action="update-dismiss-banner" aria-label="${esc(tr('关闭'))}">×</button></span>`;
   }else{
    bar.innerHTML=`<span class="update-banner-text"><strong>${esc(tr('暂未连上更新源'))}</strong><small>${esc(tr('离线功能不受影响'))}</small></span><span class="update-banner-actions"><button type="button" class="tiny" data-action="update-recheck">${esc(tr('重试'))}</button><button type="button" class="tiny update-close" data-action="update-dismiss-banner" aria-label="${esc(tr('关闭'))}">×</button></span>`;
   }
   return;
  }
  const ver=state.latest.tag;
  let rightControls='';
  if(state.downloadedPath){
   rightControls=`<button type="button" class="gold tiny" data-action="update-open-file">${esc(tr('打开安装包'))}</button>`+
    `<button type="button" class="tiny" data-action="update-reveal-file">${esc(tr('在访达中打开'))}</button>`+
    `<button type="button" class="tiny update-close" data-action="update-dismiss-banner" aria-label="${esc(tr('关闭'))}">×</button>`;
  }else if(state.downloading){
   const pct=state.downloadProgress?.percent;
   const lbl=Number.isFinite(pct)?ui`正在下载 ${pct}%…`:tr('正在下载新版…');
   rightControls=`<span class="update-progress-label">${esc(lbl)}</span>`;
  }else{
   rightControls=`<button type="button" class="gold tiny" data-action="update-download">${esc(tr('立即下载'))}</button>`+
    `<button type="button" class="tiny" data-action="update-open-dialog">${esc(tr('查看详情'))}</button>`+
    `<button type="button" class="tiny update-close" data-action="update-dismiss-banner" aria-label="${esc(tr('稍后提醒'))}" title="${esc(tr('稍后提醒'))}">×</button>`;
  }
  bar.innerHTML=`<span class="update-banner-text"><strong>✨ ${esc(ui`发现新版本 ${ver}`)}</strong><small>${esc(ui`当前 v${state.current}`)}</small></span><span class="update-banner-actions">${rightControls}</span>`;
 }

 function formatReleaseNotes(body){
  if(!body)return '';
  const clipped=body.length>1200?body.slice(0,1200).trimEnd()+'…':body;
  return clipped;
 }

 function renderUpdateDialogBody(){
  const host=$('#updateDialogBody');
  if(!host)return;
  const autoChecked=typeof operationPrefs!=='undefined'?Boolean(operationPrefs.autoCheckUpdates):true;
  const cur='v'+state.current;
  let content='';
  if(state.status==='checking'){
   content=`<div class="update-status-card"><p class="update-headline">${esc(tr('正在检查新版本…'))}</p><p class="muted">${esc(ui`当前版本：${cur}`)}</p></div>`;
  }else if(state.status==='available'&&state.latest){
   const rel=state.latest;
   const dateStr=rel.publishedAt?rel.publishedAt.slice(0,10):'';
   const sizeStr=formatSizeMB(rel.asset?.size);
   const dlLabel=rel.asset?.isDirectAsset
    ? (sizeStr?ui`立即下载 ${rel.tag}（${sizeStr}）`:ui`立即下载 ${rel.tag}`)
    : ui`前往下载 ${rel.tag}`;
   let actionRow='';
   if(state.downloadedPath){
    actionRow=`<div class="update-downloaded-box"><strong>✓ ${esc(ui`已下载：${state.downloadedName}`)}</strong><div class="row wrap">`+
     `<button type="button" class="gold" data-action="update-open-file">${esc(tr('打开安装包'))}</button>`+
     `<button type="button" data-action="update-reveal-file">${esc(tr('在访达中打开'))}</button>`+
     `</div></div>`;
   }else if(state.downloading){
    const pct=state.downloadProgress?.percent??0;
    const rec=formatSizeMB(state.downloadProgress?.received);
    const tot=formatSizeMB(state.downloadProgress?.total);
    actionRow=`<div class="update-progress-box"><div class="update-progress-meta"><span>${esc(tr('正在下载安装包…'))}</span><strong>${pct}%${tot?' · '+rec+' / '+tot:''}</strong></div><div class="update-progress-bar"><span style="width:${Math.max(4,Math.min(100,pct))}%"></span></div></div>`;
   }else{
    actionRow=`<div class="row wrap">`+
     `<button type="button" class="gold" data-action="update-download">${esc(dlLabel)}</button>`+
     `<button type="button" data-action="update-open-release">${esc(tr('查看完整更新日志'))}</button>`+
     `<button type="button" data-action="update-ignore-version">${esc(tr('忽略这个版本'))}</button>`+
     `</div>`;
   }
   const notesText=formatReleaseNotes(rel.body);
   content=`<div class="update-status-card available">`+
    `<div class="update-version-row"><span class="update-badge">${esc(tr('有新版本可用'))}</span><strong class="update-ver-pair">${esc(cur)} → ${esc(rel.tag)}</strong>${dateStr?`<small class="muted">${esc(dateStr)}</small>`:''}</div>`+
    (rel.asset?.name?`<p class="muted update-asset-name">${esc(ui`推荐下载包：${rel.asset.name}`)}</p>`:'')+
    (notesText?`<pre class="update-notes">${esc(notesText)}</pre>`:'')+
    actionRow+
    `</div>`;
  }else if(state.status==='up-to-date'){
   const latestNote=state.latest?ui`最新已发布版本：${state.latest.tag}`:'';
   content=`<div class="update-status-card ok"><p class="update-headline">✓ ${esc(ui`当前已是最新版本（${cur}）`)}</p>`+
    (latestNote?`<p class="muted">${esc(latestNote)}</p>`:'')+
    `<div class="row wrap"><button type="button" data-action="update-recheck">${esc(tr('重新检查'))}</button><button type="button" data-action="update-open-release">${esc(tr('前往 GitHub 发布页'))}</button></div></div>`;
  }else{
   content=`<div class="update-status-card offline"><p class="update-headline">${esc(tr('暂时无法连接到更新服务器'))}</p>`+
    `<p class="muted">${esc(tr('当前离线或网络受限时，Stagebook 所有本地排练功能均不受影响。'))}</p>`+
    `<div class="row wrap"><button type="button" class="gold" data-action="update-recheck">${esc(tr('重试检查'))}</button><button type="button" data-action="update-open-release">${esc(tr('前往 GitHub 发布页'))}</button></div></div>`;
  }
  host.innerHTML=`<div class="stack update-dialog">${content}`+
   `<label class="smallcheck update-auto-check"><input type="checkbox" id="updateAutoCheckToggle" ${autoChecked?'checked':''}><span>${esc(tr('每次启动时自动检查新版本'))}</span></label>`+
   `<p class="muted update-privacy-note">${esc(tr('检查更新只读取 GitHub 公开的版本号，不会上传任何演出数据或个人信息。'))}</p></div>`;
  const toggle=$('#updateAutoCheckToggle');
  if(toggle){
   toggle.onchange=()=>{
    if(typeof updateOperationPreference==='function')updateOperationPreference('autoCheckUpdates',toggle.checked);
   };
  }
 }

 function openUpdateDialog(){
  state.current=currentVersion();
  state.dialogOpen=true;
  modal(tr('软件更新'),'<div id="updateDialogBody"></div>');
  renderUpdateDialogBody();
 }

 async function checkForUpdates({manual=false,platformHint,retries=1,retryDelayMs=800}={}){
  state.current=currentVersion();
  const autoEnabled=typeof operationPrefs==='undefined'?true:Boolean(operationPrefs.autoCheckUpdates);
  if(!manual&&!autoEnabled)return {status:'disabled'};
  if(state.status==='checking')return {status:'checking'};
  clearTransientTimer();
  state.status='checking';
  state.error='';
  state.lastManual=Boolean(manual);
  if(manual){
   state.transientNotice=false;
   openUpdateDialog();
  }else{
   state.bannerDismissed=false;
   state.transientNotice=true;
   renderUpdateBanner();
  }

  const res=await fetchLatestRelease(platformHint||detectPlatformHint(),{retries,retryDelayMs});
  state.checkedAt=Date.now();
  if(res?.ok&&res.release){
   state.latest=res.release;
   const newer=compareVersions(res.release.version,state.current)>0;
   state.status=newer?'available':'up-to-date';
   if(newer){
    state.transientNotice=false;
    if(manual)state.bannerDismissed=false;
   }else if(!manual){
    state.transientNotice=true;
    scheduleTransientHide(4500);
   }
  }else if(res?.smokeSkipped){
   state.status='offline';
   state.transientNotice=false;
  }else if(res?.offline){
   state.status='offline';
   state.error=res.error||'';
   if(!manual){
    state.transientNotice=true;
    scheduleTransientHide(6000);
   }
  }else{
   state.status='error';
   state.error=res?.error||'';
   if(!manual){
    state.transientNotice=true;
    scheduleTransientHide(6000);
   }
  }
  renderUpdateBanner();
  if(state.dialogOpen&&$('#dialog')?.open)renderUpdateDialogBody();
  return {status:state.status,current:state.current,latest:state.latest};
 }

 async function downloadUpdate(){
  const rel=state.latest;
  if(!rel?.asset?.url||!isSafeGithubUrl(rel.asset.url)){
   toast(tr('没有找到可用的更新下载链接。'));
   return false;
  }
  const host=globalThis.StagebookDesktop;
  if(rel.asset.isDirectAsset&&host&&typeof host.downloadUpdate==='function'){
   if(state.downloading)return true;
   state.downloading=true;
   state.downloadedPath='';
   state.downloadedName=rel.asset.name||('Stagebook-'+rel.tag+'.dmg');
   state.downloadProgress={received:0,total:rel.asset.size||0,percent:0};
   renderUpdateBanner();
   if(state.dialogOpen&&$('#dialog')?.open)renderUpdateDialogBody();
   try{
    const res=await host.downloadUpdate(rel.asset.url,state.downloadedName);
    state.downloading=false;
    if(res?.ok&&res.path){
     state.downloadedPath=res.path;
     state.downloadedName=res.filename||state.downloadedName;
     state.downloadProgress={received:res.bytes||0,total:res.bytes||0,percent:100};
     toast(ui`新版已下载到「下载」文件夹：${state.downloadedName}`);
    }else if(!res?.cancelled){
     toast(res?.error||tr('下载更新失败，请稍后重试或前往发布页下载。'));
    }
   }catch(e){
    state.downloading=false;
    toast(e?.message||tr('下载更新失败，请稍后重试或前往发布页下载。'));
   }
   renderUpdateBanner();
   if(state.dialogOpen&&$('#dialog')?.open)renderUpdateDialogBody();
   return Boolean(state.downloadedPath);
  }
  // Browser / Electron / Mobile direct download (never navigates away from unsaved blocking work)
  if(host&&typeof host.openExternalUrl==='function'){
   await host.openExternalUrl(rel.asset.url);
   return true;
  }
  if(typeof document!=='undefined'&&document.body&&typeof document.createElement==='function'){
   const a=document.createElement('a');
   a.href=rel.asset.url;
   a.target='_blank';
   a.rel='noopener noreferrer';
   if(rel.asset.isDirectAsset&&rel.asset.name)a.download=rel.asset.name;
   document.body.appendChild?.(a);
   a.click?.();
   a.remove?.();
   toast(rel.asset.isDirectAsset?ui`已开始下载 ${rel.asset.name}`:tr('已打开发布页面。'));
   return true;
  }
  return false;
 }

 function onDownloadProgress(info){
  if(!info)return;
  state.downloadProgress={
   received:Number(info.received)||0,
   total:Number(info.total)||0,
   percent:Number.isFinite(info.percent)?Math.max(0,Math.min(100,Math.round(info.percent))):0
  };
  renderUpdateBanner();
  if(state.dialogOpen&&$('#dialog')?.open)renderUpdateDialogBody();
 }

 async function openReleasePage(){
  const url=isSafeGithubUrl(state.latest?.htmlUrl)?state.latest.htmlUrl:RELEASES_PAGE;
  const host=globalThis.StagebookDesktop;
  if(host&&typeof host.openExternalUrl==='function'){await host.openExternalUrl(url);return;}
  if(typeof window!=='undefined'&&typeof window.open==='function')window.open(url,'_blank','noopener,noreferrer');
 }

 async function updaterAction(a){
  if(a==='check-updates'){await checkForUpdates({manual:true});return true;}
  if(a==='update-recheck'){await checkForUpdates({manual:true});return true;}
  if(a==='update-open-dialog'){openUpdateDialog();return true;}
  if(a==='update-download'){await downloadUpdate();return true;}
  if(a==='update-open-release'){await openReleasePage();return true;}
  if(a==='update-dismiss-banner'){clearTransientTimer();state.transientNotice=false;state.bannerDismissed=true;renderUpdateBanner();return true;}
  if(a==='update-ignore-version'){
   if(state.latest?.version)writeDismissedVersion(state.latest.version);
   state.bannerDismissed=true;renderUpdateBanner();closeModal();
   toast(tr('已忽略此版本提示，可随时在菜单里手动检查更新。'));
   return true;
  }
  if(a==='update-open-file'){
   if(state.downloadedPath&&globalThis.StagebookDesktop?.openDownloadedUpdate){
    await globalThis.StagebookDesktop.openDownloadedUpdate(state.downloadedPath);
   }
   return true;
  }
  if(a==='update-reveal-file'){
   if(state.downloadedPath&&globalThis.StagebookDesktop?.revealDownloadedUpdate){
    await globalThis.StagebookDesktop.revealDownloadedUpdate(state.downloadedPath);
   }
   return true;
  }
  return false;
 }

 function initOnBoot(){
  const autoEnabled=typeof operationPrefs==='undefined'?true:Boolean(operationPrefs.autoCheckUpdates);
  if(!autoEnabled)return;
  // Brief delay lets initial stage paint smoothly, then displays subtle checking status
  setTimeout(()=>{void checkForUpdates({manual:false});},650);
 }

 globalThis.StagebookUpdater={
  parseVersion,compareVersions,isSafeGithubUrl,pickDownloadAsset,
  checkForUpdates,downloadUpdate,openUpdateDialog,updaterAction,
  onDownloadProgress,renderUpdateBanner,initOnBoot,
  getState:()=>({...state})
 };
})();
