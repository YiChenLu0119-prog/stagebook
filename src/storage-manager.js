/* Unified managed app storage across Browser (IndexedDB), macOS Native, and Electron. */
(function(){
 const BROWSER_DB='stagebook-managed-v1';
 const AUTO_SAVE_KEY='stagebook.autosave-enabled';
 const AUTO_BACKUP_COOLDOWN_MS=5*60*1000;
 let managedDB=null,managedRootHandle=null,managedInfo=null,browserStorageActive=false;
 let autoSaveTimer=null,lastAutoBackupAt=0;

 function isAutoSaveEnabled(){
  try{
   const raw=globalThis.localStorage?.getItem(AUTO_SAVE_KEY);
   if(raw==='0'||raw==='false')return false;
   if(raw==='1'||raw==='true')return true;
  }catch{}
  return true;
 }
 function setAutoSaveEnabled(enabled){
  try{globalThis.localStorage?.setItem(AUTO_SAVE_KEY,enabled?'1':'0');}catch{}
  if(!enabled&&autoSaveTimer){clearTimeout(autoSaveTimer);autoSaveTimer=null;}
  updateStorageBadge();
 }
 function scheduleAutoSave(){
  if(autoSaveTimer){clearTimeout(autoSaveTimer);autoSaveTimer=null;}
  if(!isAutoSaveEnabled()||!isConnectedToManagedStorage())return;
  if(typeof restoring!=='undefined'&&restoring)return;
  autoSaveTimer=setTimeout(async()=>{
   autoSaveTimer=null;
   if(!isAutoSaveEnabled()||!isConnectedToManagedStorage()||!dirty)return;
   if((typeof drag!=='undefined'&&drag)||(typeof timelineDrag!=='undefined'&&timelineDrag)||(typeof playing!=='undefined'&&playing)||(typeof folderSaving!=='undefined'&&folderSaving)||$('#dialog')?.open){
    scheduleAutoSave();
    return;
   }
   const now=Date.now();
   const skipBackup=(now-lastAutoBackupAt)<AUTO_BACKUP_COOLDOWN_MS;
   if(!skipBackup)lastAutoBackupAt=now;
   try{
    if(isDesktopManaged()){
     await saveFolder({silent:true,skipBackup,auto:true});
    }else if(browserStorageActive){
     await saveToBrowserStorage({silent:true,skipBackup,auto:true});
    }
   }catch(e){
    console.warn('Auto-save skipped:',e);
   }
  },3000);
 }

 function desktopHost(){return globalThis.StagebookDesktop||null;}
 function isDesktopManaged(){return Boolean(desktopHost()?.getStorageInfo);}
 function isConnectedToDesktopStorage(){
  const active=appRootDir||rootDir;
  return Boolean(managedInfo&&active&&active.desktopDirId===managedInfo.dirId);
 }
 function isConnectedToManagedStorage(){
  return isDesktopManaged()?isConnectedToDesktopStorage():browserStorageActive&&!rootDir;
 }
 function formatBytes(n){
  const v=Math.max(0,Number(n)||0);
  if(v<1024)return v+' B';
  if(v<1024*1024)return (v/1024).toFixed(1)+' KB';
  if(v<1024*1024*1024)return (v/(1024*1024)).toFixed(1)+' MB';
  return (v/(1024*1024*1024)).toFixed(2)+' GB';
 }

 // --- Browser IndexedDB Managed Storage ---
 async function openManagedDB(){
  if(managedDB)return managedDB;
  if(typeof indexedDB==='undefined')return null;
  managedDB=await new Promise((resolve,reject)=>{
   const req=indexedDB.open(BROWSER_DB,1);
   req.onupgradeneeded=()=>{
    const db=req.result;
    if(!db.objectStoreNames.contains('meta'))db.createObjectStore('meta');
    if(!db.objectStoreNames.contains('assets'))db.createObjectStore('assets');
   };
   req.onsuccess=()=>resolve(req.result);
   req.onerror=()=>reject(req.error);
  });
  return managedDB;
 }
 async function idbGet(storeName,key){
  const database=await openManagedDB();if(!database)return null;
  return new Promise((resolve,reject)=>{
   const req=database.transaction(storeName).objectStore(storeName).get(key);
   req.onsuccess=()=>resolve(req.result??null);
   req.onerror=()=>reject(req.error);
  });
 }
 async function idbPut(storeName,key,value){
  const database=await openManagedDB();if(!database)throw Error(tr('当前浏览器不支持本地储存库。'));
  return new Promise((resolve,reject)=>{
   const tx=database.transaction(storeName,'readwrite');
   tx.objectStore(storeName).put(value,key);
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error);
  });
 }
 async function idbDelete(storeName,key){
  const database=await openManagedDB();if(!database)return;
  return new Promise((resolve,reject)=>{
   const tx=database.transaction(storeName,'readwrite');
   tx.objectStore(storeName).delete(key);
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error);
  });
 }
 async function idbAllKeys(storeName){
  const database=await openManagedDB();if(!database)return [];
  return new Promise((resolve,reject)=>{
   const req=database.transaction(storeName).objectStore(storeName).getAllKeys();
   req.onsuccess=()=>resolve(req.result||[]);
   req.onerror=()=>reject(req.error);
  });
 }
 function browserAssetHandle(key){
  return {
   kind:'file',
   name:key.split('/').at(-1)||'asset',
   async getFile(){
    const blob=await idbGet('assets',key);
    if(!blob)return null;
    const type=blob.type||assetMimeType(key)||'application/octet-stream';
    if(blob instanceof Blob&&blob.type===type)return blob;
    return new Blob([blob],{type});
   }
  };
 }

 async function saveToBrowserStorage(options={}){
  const database=await openManagedDB();
  if(!database)throw Error(tr('当前浏览器不支持本地储存库。'));
  const revision=editVersion,snapshotLib=C.clone(lib);
  snapshotLib.workspace={showId,songId};
  const refs=libraryMediaReferences(snapshotLib.shows),missing=[],savedAssets=new Map(pendingAssets);
  const blobsToWrite=new Map();
  for(const ref of refs){
   const file=await resourceFile(ref.key);
   if(file){
    if(pendingAssets.has(ref.key)||!(await idbGet('assets',ref.key)))blobsToWrite.set(ref.key,file);
   }else missing.push(ref.label);
  }
  const previous=await idbGet('meta','library');
  let backups=(await idbGet('meta','backups'))||[];
  if(previous?.library&&!options.skipBackup){
   const prevJSON=JSON.stringify(previous.library);
   const nextJSON=JSON.stringify(snapshotLib);
   if(prevJSON!==nextJSON){
    backups.unshift({
     id:C.id('bak'),
     createdAt:new Date().toISOString(),
     bytes:encoder.encode(prevJSON).byteLength,
     library:previous.library
    });
    if(backups.length>10)backups=backups.slice(0,10);
   }
  }
  const jsonBytes=encoder.encode(JSON.stringify(snapshotLib)).byteLength;
  await new Promise((resolve,reject)=>{
   const tx=database.transaction(['meta','assets'],'readwrite');
   const meta=tx.objectStore('meta'),assets=tx.objectStore('assets');
   for(const [key,blob]of blobsToWrite)assets.put(blob,key);
   meta.put({library:snapshotLib,updatedAt:Date.now(),bytes:jsonBytes},'library');
   meta.put(backups,'backups');
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error);
  });
  rootDir=null;appRootDir=null;browserStorageActive=true;
  const nextResources=new Map();
  for(const ref of refs)if(await idbGet('assets',ref.key))nextResources.set(ref.key,browserAssetHandle(ref.key));
  resources=nextResources;
  for(const [key,file]of savedAssets)if(pendingAssets.get(key)===file)pendingAssets.delete(key);
  if(!missing.length&&revision===editVersion){
   dirty=false;
   $('#saveState').textContent=options.auto?tr('已自动保存'):tr('已保存到应用储存');
   $('#saveState').classList.remove('dirty');
   $$('[data-action=save]').forEach(b=>{b.textContent=tr('保存');b.title=tr('保存到应用储存');});
   saveDraft();
  }
  updateStorageBadge();renderAll();
  if(typeof StagebookTeam!=='undefined')void StagebookTeam.notifyLocalSaved?.();
  if(!options.silent)toast(missing.length?tr('已保存到应用储存，但缺少媒体文件。'):tr('已保存到应用储存。'));
  return true;
 }

 async function loadBrowserStorage(){
  const record=await idbGet('meta','library');
  if(!record?.library)return false;
  const checked=C.checkStructure(C.clone(record.library));
  lib=checked;restorePackageFocus(lib);
  rootDir=null;appRootDir=null;browserStorageActive=true;
  const nextResources=new Map();
  for(const ref of libraryMediaReferences(lib.shows)){
   if(await idbGet('assets',ref.key))nextResources.set(ref.key,browserAssetHandle(ref.key));
  }
  resources=nextResources;pendingAssets=new Map();diskSnapshots=new Map();
  repairSelection();beginSongVisit();
  dirty=false;
  $('#saveState').textContent=tr('应用储存');
  $('#saveState').classList.remove('dirty');
  updateStorageBadge();
  return true;
 }

 async function getBrowserStorageStats(){
  const record=await idbGet('meta','library');
  const backups=(await idbGet('meta','backups'))||[];
  const assetKeys=await idbAllKeys('assets');
  const showsMap={};
  const activeLib=record?.library||lib;
  for(const s of activeLib.shows||[]){
   showsMap[s.id]={bytes:encoder.encode(JSON.stringify(s)).byteLength,files:1,mediaBytes:0};
  }
  let audioBytes=0,audioCount=0,mediaBytes=0,mediaCount=0;
  for(const key of assetKeys){
   const blob=await idbGet('assets',key);
   const size=blob?.size||0;
   const mime=assetMimeType(String(key));
   if(mime==='audio/mpeg'){audioBytes+=size;audioCount++;}
   else{mediaBytes+=size;mediaCount++;}
   const match=String(key).match(/^shows\/([^/]+)\//);
   if(match){
    showsMap[match[1]]||={bytes:0,files:0,mediaBytes:0};
    showsMap[match[1]].bytes+=size;showsMap[match[1]].files++;showsMap[match[1]].mediaBytes+=size;
   }
  }
  const jsonBytes=record?.bytes||encoder.encode(JSON.stringify(activeLib)).byteLength;
  const backupBytes=backups.reduce((n,b)=>n+(b.bytes||0),0);
  let quota=null;
  if(navigator?.storage?.estimate){
   try{const est=await navigator.storage.estimate();if(est?.quota)quota={usage:est.usage||0,quota:est.quota};}catch{}
  }
  return {
   mode:'browser',
   path:tr('浏览器本地储存库（离线）'),
   isDefault:true,
   saved:Boolean(record?.library),
   totalBytes:jsonBytes+audioBytes+mediaBytes+backupBytes,
   jsonBytes,audioBytes,audioCount,mediaBytes,mediaCount,
   backupBytes,backupCount:backups.length,otherBytes:0,
   shows:showsMap,
   allPaths:assetKeys.map(String),
   quota
  };
 }

 // --- Desktop Managed Storage (Swift WKWebView & Electron) ---
 async function refreshDesktopStorageInfo(){
  const host=desktopHost();
  if(!host?.getStorageInfo)return null;
  const info=await host.getStorageInfo();
  if(!info)return null;
  managedInfo=info;
  managedRootHandle=new StagebookDesktopBridge.DesktopDirectoryHandle(host,info.dirId,'',info.name,info.path);
  return info;
 }

 async function openManagedDesktopStorage(options={}){
  const info=await refreshDesktopStorageInfo();
  if(!info||!managedRootHandle)return false;
  if(info.hasManifest){
   await openDirectory(managedRootHandle);
   updateStorageBadge();
   return true;
  }
  // First launch on an empty managed library: bind rootDir and persist initial library silently
  rootDir=managedRootHandle;appRootDir=null;diskSnapshots=new Map();
  await saveFolder();
  updateStorageBadge();
  if(!options.silent)toast(tr('已初始化应用储存库。'));
  return true;
 }

 async function initManagedStorageOnBoot(){
  if(isDesktopManaged()){
   try{
    await openManagedDesktopStorage({silent:true});
    return true;
   }catch(e){
    console.error('Managed storage boot error:',e);
    toast(tr('无法读取应用储存库，已打开默认示例：')+(e?.message||''));
    return false;
   }
  }
  // Browser mode: only auto-load Browser App Storage when opening the main app (not a cast-shared embedded HTML)
  if(!$('#embedded-library')){
   try{
    const loaded=await loadBrowserStorage();
    if(loaded){renderAll();return true;}
   }catch(e){/* Optional browser storage */}
  }
  updateStorageBadge();
  return false;
 }

 async function saveToManagedStorage(){
  if(isDesktopManaged()){
   await refreshDesktopStorageInfo();
   if(!managedRootHandle)return false;
   if(!isConnectedToDesktopStorage()){
    rootDir=managedRootHandle;appRootDir=null;diskSnapshots=new Map();
   }
   await saveFolder();
   updateStorageBadge();
   return true;
  }
  return saveToBrowserStorage();
 }

 function computeOrphans(stats){
  const activeMedia=new Set(libraryMediaReferences(lib.shows).map(r=>r.key));
  const activeShowIds=new Set(lib.shows.map(s=>s.id));
  const orphans=[];
  for(const rel of stats.allPaths||[]){
   const norm=String(rel);
   const showMatch=norm.match(/^shows\/([^/]+)\//);
   if(!showMatch)continue;
   if(!activeShowIds.has(showMatch[1])){orphans.push(norm);continue;}
   if(/\/(assets|media)\//.test(norm)){
    const baseKey=norm.replace(/(\.part-\d+)?\.stagebook\.js$/,'');
    if(!activeMedia.has(norm)&&!activeMedia.has(baseKey))orphans.push(norm);
   }
  }
  return orphans;
 }

 async function mergeZipIntoManagedStorage(file){
  const parsed=await parsePackage(await readZip(file));
  // Ensure we are connected to managed storage first
  if(isDesktopManaged()&&!isConnectedToDesktopStorage()){
   await openManagedDesktopStorage({silent:true});
  }else if(!isDesktopManaged()&&!browserStorageActive){
   await saveToBrowserStorage({silent:true,skipBackup:true});
  }
  const existingShowIds=new Set(lib.shows.map(s=>s.id));
  const addedShows=[];
  mutate(()=>{
   for(const incoming of parsed.library.shows){
    const copy=C.clone(incoming);
    const oldShowId=copy.id;
    if(existingShowIds.has(copy.id)){
     copy.id=C.id('show');
     copy.title=copy.title+tr(' · 导入');
     for(const v of copy.versions||[])if(v?.snapshot)v.snapshot.id=copy.id;
    }
    existingShowIds.add(copy.id);
    for(const snap of productionSnapshots([copy])){
     for(const q of snap.songs||[]){
      const oldPrefix=`shows/${oldShowId}/songs/${q.id}/`;
      const newPrefix=`shows/${copy.id}/songs/${q.id}/`;
      for(const ref of songMediaReferences(snap,q)){
       const origKey=oldPrefix+ref.key.slice(newPrefix.length);
       const asset=parsed.resources.get(origKey);
       if(asset)pendingAssets.set(ref.key,asset);
      }
     }
    }
    lib.shows.push(copy);
    addedShows.push(copy);
   }
  },false);
  if(addedShows.length){
   showId=addedShows[0].id;
   songId=addedShows[0].songs[0].id;
   selected=[];prepareHumanScene();beginSongVisit();
  }
  await saveToManagedStorage();
  await loadAudio();renderAll();
  toast(ui`已将 ${addedShows.length} 场演出导入应用储存。`);
 }

 function updateStorageBadge(){
  const calm=Boolean(isDesktopManaged()&&isConnectedToDesktopStorage()&&isAutoSaveEnabled());
  if(typeof document!=='undefined'&&document.body?.classList){
   document.body.classList.toggle('autosave-calm',calm);
  }
  if(typeof StagebookTeam!=='undefined')StagebookTeam.updateTeamTopButton?.();
  const badge=$('#storageFooterBadge');if(!badge)return;
  const label=badge.querySelector('[data-storage-badge-label]');
  if(!label)return;
  if(isDesktopManaged()){
   label.textContent=isConnectedToDesktopStorage()?tr('应用储存'):(appRootDir||rootDir)?.name||tr('离线使用');
   badge.title=managedInfo?.path?tr('储存管理')+' · '+managedInfo.path:tr('储存管理');
  }else{
   label.textContent=browserStorageActive?tr('应用储存'):rootDir?rootDir.name:tr('离线使用');
   badge.title=tr('储存管理');
  }
 }

 async function storageManagerDialog(){
  const desktop=isDesktopManaged();
  let stats=null;
  if(desktop){
   await refreshDesktopStorageInfo();
   stats=await desktopHost().getStorageStats();
  }else{
   stats=await getBrowserStorageStats();
  }
  const orphans=computeOrphans(stats);
  const connected=isConnectedToManagedStorage();
  const showRows=lib.shows.map(s=>{
   const info=stats.shows?.[s.id];
   const sizeText=info?formatBytes(info.bytes):'—';
   const active=s.id===showId;
   return `<div class="storage-show-row${active?' active':''}">
    <div class="storage-show-meta">
     <strong>${esc(s.title)}${active?` <span class="storage-pill">${esc(tr('当前'))}</span>`:''}</strong>
     <small>${ui`${s.songs.length} 首曲目 · ${s.actors.length} 位角色`} · ${esc(sizeText)}</small>
    </div>
    <div class="storage-show-actions">
     ${active?'':`<button class="tiny" data-storage-switch="${esc(s.id)}">${esc(tr('打开'))}</button>`}
     <button class="tiny" data-storage-export="${esc(s.id)}">${esc(tr('导出 ZIP'))}</button>
     ${lib.shows.length>1?`<button class="tiny danger" data-storage-delete="${esc(s.id)}">${esc(tr('删除'))}</button>`:''}
    </div>
   </div>`;
  }).join('');

  const quotaLine=stats.quota?`<p class="muted storage-quota">${esc(tr('浏览器已用空间'))}: ${formatBytes(stats.quota.usage)} / ${formatBytes(stats.quota.quota)}</p>`:'';
  const statusPill=connected?`<span class="storage-pill ok">${esc(tr('已连接'))}</span>`:`<span class="storage-pill">${esc(tr('未连接'))}</span>`;
  const locationButtons=desktop
   ?`<button id="storageReveal">${esc(tr('在访达中打开'))}</button>
     <button id="storageChangeDir">${esc(tr('更改储存位置…'))}</button>
     ${!stats.isDefault?`<button id="storageResetDir">${esc(tr('恢复默认位置'))}</button>`:''}
     ${!connected?`<button id="storageReconnect" class="gold">${esc(tr('切回应用储存'))}</button>`:`<button id="storageSaveNow" class="gold">${esc(tr('立即保存'))}</button>`}`
   :`<button id="storageSaveNow" class="gold">${esc(tr('保存到应用储存'))}</button>
     <button id="storageExportAll">${esc(tr('导出完整备份 ZIP'))}</button>
     ${window.showDirectoryPicker?`<button id="storageToFolder">${esc(tr('另存到电脑文件夹…'))}</button>`:''}`;

  modal(tr('储存管理'),`<div class="storage-manager">
   <section class="storage-location-card">
    <div class="storage-location-head">
     <strong>${esc(tr('应用储存位置'))} ${statusPill}</strong>
     <span class="storage-total">${formatBytes(stats.totalBytes)}</span>
    </div>
    <code class="storage-path">${esc(stats.path)}</code>
    ${quotaLine}
    <label class="smallcheck"><input type="checkbox" id="storageAutoSaveToggle" ${isAutoSaveEnabled()?'checked':''}>${esc(tr('编辑后自动保存到应用储存'))}</label>
    <div class="row wrap storage-location-actions">${locationButtons}</div>
   </section>

   <div class="storage-stats-grid">
    <div class="storage-stat"><span>${esc(tr('走台数据'))}</span><strong>${formatBytes(stats.jsonBytes)}</strong><small>${ui`${lib.shows.length} 场演出`}</small></div>
    <div class="storage-stat"><span>${esc(tr('音频素材'))}</span><strong>${formatBytes(stats.audioBytes)}</strong><small>${ui`${stats.audioCount} 个文件`}</small></div>
    <div class="storage-stat"><span>${esc(tr('视频与图片'))}</span><strong>${formatBytes(stats.mediaBytes)}</strong><small>${ui`${stats.mediaCount} 个文件`}</small></div>
    <div class="storage-stat"><span>${esc(tr('历史备份'))}</span><strong>${formatBytes(stats.backupBytes)}</strong><small>${ui`${stats.backupCount} 份备份`}</small></div>
   </div>

   <section class="storage-section">
    <div class="storage-section-head">
     <h3>${esc(tr('储存库中的演出'))}</h3>
     <button id="storageImportZip" class="tiny">${esc(tr('＋ 导入 ZIP 到储存库'))}</button>
    </div>
    <div class="storage-shows">${showRows}</div>
   </section>

   <section class="storage-section storage-maintenance">
    <h3>${esc(tr('维护与清理'))}</h3>
    <div class="row wrap">
     <button id="storagePruneBackups" ${stats.backupCount<=3?'disabled':''}>${esc(tr('清理旧备份（保留最近 3 份）'))}</button>
     <button id="storagePruneOrphans" ${!orphans.length?'disabled':''}>${esc(tr('清理孤立素材'))}${orphans.length?' ('+orphans.length+')':''}</button>
     ${!desktop&&stats.saved?`<button id="storageClearBrowser" class="danger">${esc(tr('清空浏览器储存'))}</button>`:''}
    </div>
    <p class="footer-note">${esc(desktop?tr('所有演出、音频、排练视频和历史备份都以标准 Stagebook 文件夹格式保存在本地应用储存位置，随时可导出 ZIP 发给演员。'):tr('浏览器应用储存将数据与媒体保留在本机浏览器中，下次打开自动恢复；如需跨设备同步或长期归档，请随时导出完整备份 ZIP。'))}</p>
   </section>
  </div>
  <input id="storageMergeZipInput" type="file" accept=".zip" hidden>`);

  $('#storageAutoSaveToggle')?.addEventListener('change',e=>{
   setAutoSaveEnabled(Boolean(e.target.checked));
   toast(e.target.checked?tr('已开启自动保存到应用储存。'):tr('已关闭自动保存，改完后请手动保存。'));
  });
  $('#storageSaveNow')?.addEventListener('click',async()=>{try{await saveToManagedStorage();await storageManagerDialog();}catch(e){toast(e.message);}});
  $('#storageReconnect')?.addEventListener('click',async()=>{
   if(dirty&&!await confirmAction(tr('当前有未保存修改，切回应用储存会替换当前工作区。继续？')))return;
   try{await openManagedDesktopStorage();await storageManagerDialog();}catch(e){toast(e.message);}
  });
  $('#storageReveal')?.addEventListener('click',()=>desktopHost().revealStorage());
  $('#storageChangeDir')?.addEventListener('click',async()=>{
   try{
    if(dirty&&connected)await saveToManagedStorage();
    const res=await desktopHost().changeStorageLocation();
    if(!res||res.cancelled)return;
    await openManagedDesktopStorage({silent:true});
    toast(tr('应用储存位置已更新。'));
    await storageManagerDialog();
   }catch(e){toast(e.message||tr('更改储存位置失败。'));}
  });
  $('#storageResetDir')?.addEventListener('click',async()=>{
   if(!await confirmAction(tr('恢复为默认应用储存位置？当前自定义位置的文件不会被删除。')))return;
   try{
    await desktopHost().resetStorageLocation();
    await openManagedDesktopStorage({silent:true});
    toast(tr('已恢复默认应用储存位置。'));
    await storageManagerDialog();
   }catch(e){toast(e.message);}
  });
  $('#storageExportAll')?.addEventListener('click',()=>exportPackage(lib.shows));
  $('#storageToFolder')?.addEventListener('click',async()=>{closeModal();try{rootDir=null;appRootDir=null;await saveFolder();}catch(e){toast(e.message);}});
  $('#storageImportZip')?.addEventListener('click',async()=>{
   if(desktop&&desktopHost().openZipFile){
    try{
     const picked=await desktopHost().openZipFile();
     if(!picked)return;
     const bytes=StagebookDesktopBridge.base64ToBytes(picked.base64);
     const file=typeof File==='function'?new File([bytes],picked.name,{type:'application/zip'}):new Blob([bytes],{type:'application/zip'});
     await mergeZipIntoManagedStorage(file);
     await storageManagerDialog();
    }catch(e){toast(e.message);}
   }else{
    $('#storageMergeZipInput').click();
   }
  });
  $('#storageMergeZipInput')?.addEventListener('change',async e=>{
   const f=e.target.files[0];e.target.value='';if(!f)return;
   try{await mergeZipIntoManagedStorage(f);await storageManagerDialog();}catch(err){toast(err.message);}
  });
  $('#storagePruneBackups')?.addEventListener('click',async()=>{
   if(!await confirmAction(tr('清理较早的历史备份，只保留最近 3 份？')))return;
   try{
    if(desktop){
     const res=await desktopHost().pruneBackups(3);
     toast(ui`已清理 ${res.removed||0} 份旧备份，释放 ${formatBytes(res.freedBytes||0)}。`);
    }else{
     const backups=(await idbGet('meta','backups'))||[];
     const removed=backups.slice(3);
     const freed=removed.reduce((n,b)=>n+(b.bytes||0),0);
     await idbPut('meta','backups',backups.slice(0,3));
     toast(ui`已清理 ${removed.length} 份旧备份，释放 ${formatBytes(freed)}。`);
    }
    await storageManagerDialog();
   }catch(e){toast(e.message);}
  });
  $('#storagePruneOrphans')?.addEventListener('click',async()=>{
   if(!orphans.length)return;
   if(!await confirmAction(ui`清理 ${orphans.length} 个不再被任何曲目或版本记录引用的孤立文件？`))return;
   try{
    if(dirty&&connected)await saveToManagedStorage();
    if(desktop){
     for(const rel of orphans)await desktopHost().deletePath(managedInfo.dirId,rel);
    }else{
     for(const key of orphans)await idbDelete('assets',key);
    }
    toast(ui`已清理 ${orphans.length} 个孤立文件。`);
    await storageManagerDialog();
   }catch(e){toast(e.message);}
  });
  $('#storageClearBrowser')?.addEventListener('click',async()=>{
   if(!await confirmAction(tr('清空浏览器应用储存中的所有演出和素材？此操作不可撤销，请确保已导出备份 ZIP。')))return;
   try{
    const database=await openManagedDB();
    await new Promise((resolve,reject)=>{
     const tx=database.transaction(['meta','assets'],'readwrite');
     tx.objectStore('meta').clear();tx.objectStore('assets').clear();
     tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    browserStorageActive=false;updateStorageBadge();
    toast(tr('浏览器应用储存已清空。'));
    await storageManagerDialog();
   }catch(e){toast(e.message);}
  });
  $$('[data-storage-switch]').forEach(btn=>btn.onclick=async()=>{closeModal();await switchShow(btn.dataset.storageSwitch);});
  $$('[data-storage-export]').forEach(btn=>btn.onclick=async()=>{
   const targetShow=lib.shows.find(s=>s.id===btn.dataset.storageExport);
   if(targetShow)await exportPackage([targetShow]);
  });
  $$('[data-storage-delete]').forEach(btn=>btn.onclick=async()=>{
   const targetShow=lib.shows.find(s=>s.id===btn.dataset.storageDelete);
   if(!targetShow||lib.shows.length<=1)return;
   if(!await confirmAction(ui`从储存库删除「${targetShow.title}」？`))return;
   mutate(()=>{lib.shows=lib.shows.filter(s=>s.id!==targetShow.id);},false);
   if(showId===targetShow.id)await switchShow(lib.shows[0].id);
   if(connected)await saveToManagedStorage();
   else renderAll();
   await storageManagerDialog();
  });
 }

 globalThis.StagebookStorage={
  formatBytes,
  isDesktopManaged,
  isConnectedToManagedStorage,
  isBrowserStorageActive:()=>browserStorageActive,
  isAutoSaveEnabled,
  setAutoSaveEnabled,
  scheduleAutoSave,
  initManagedStorageOnBoot,
  openManagedDesktopStorage,
  saveToManagedStorage,
  saveToBrowserStorage,
  loadBrowserStorage,
  getBrowserStorageStats,
  mergeZipIntoManagedStorage,
  computeOrphans,
  updateStorageBadge,
  storageManagerDialog
 };
})();
