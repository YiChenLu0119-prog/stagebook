/* Unified scalable app storage across Desktop Native (CAS + streaming), Electron, and Browser (IDB v2 + OPFS). */
(function(){
 const LEGACY_BROWSER_DB='stagebook-managed-v1';
 const BROWSER_DB='stagebook-managed-v2';
 const OPFS_VAULT_DIR='stagebook-vault';
 const AUTO_SAVE_KEY='stagebook.autosave-enabled';
 const AUTO_BACKUP_COOLDOWN_MS=5*60*1000;
 let managedDB=null,managedRootHandle=null,managedInfo=null,browserStorageActive=false;
 let autoSaveTimer=null,lastAutoBackupAt=0,persistenceRequested=false;
 let opfsSupported=null,opfsVaultHandle=null;
 const browserShowSnapshots=new Map(); // showId -> JSON string (without song bodies)
 const browserSongSnapshots=new Map(); // `${showId}/${songId}` -> JSON string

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

 // --- Browser Storage v2: Split IndexedDB (shows/songs/assetIndex/blobs/backups) + OPFS Binary Vault ---
 async function getOPFSVault(){
  if(opfsSupported===false)return null;
  if(opfsVaultHandle)return opfsVaultHandle;
  try{
   if(typeof navigator==='undefined'||typeof navigator.storage?.getDirectory!=='function'){
    opfsSupported=false;return null;
   }
   const root=await navigator.storage.getDirectory();
   const vault=await root.getDirectoryHandle(OPFS_VAULT_DIR,{create:true});
   // Verify createWritable exists (Safari/Chrome/Edge/Firefox modern OPFS)
   const probe=await vault.getFileHandle('.probe',{create:true});
   if(typeof probe.createWritable!=='function'){
    try{await vault.removeEntry('.probe');}catch{}
    opfsSupported=false;return null;
   }
   try{await vault.removeEntry('.probe');}catch{}
   opfsSupported=true;
   opfsVaultHandle=vault;
   return vault;
  }catch{
   opfsSupported=false;return null;
  }
 }
 async function requestBrowserPersistence(){
  if(persistenceRequested)return;
  persistenceRequested=true;
  try{
   if(typeof navigator!=='undefined'&&typeof navigator.storage?.persist==='function'){
    await navigator.storage.persist();
   }
  }catch{}
 }
 async function opfsHasHash(hash){
  const vault=await getOPFSVault();if(!vault)return false;
  try{await vault.getFileHandle(hash);return true;}catch{return false;}
 }
 async function opfsWriteHash(hash,blob){
  const vault=await getOPFSVault();if(!vault)return false;
  if(await opfsHasHash(hash))return true;
  const fh=await vault.getFileHandle(hash,{create:true});
  const writable=await fh.createWritable();
  try{
   await writable.write(blob);
   await writable.close();
   return true;
  }catch(err){
   try{await writable.abort();}catch{}
   throw err;
  }
 }
 async function opfsReadHash(hash,mimeType){
  const vault=await getOPFSVault();if(!vault)return null;
  try{
   const fh=await vault.getFileHandle(hash);
   const file=await fh.getFile();
   if(!file)return null;
   if(mimeType&&file.type!==mimeType)return new Blob([file],{type:mimeType});
   return file;
  }catch{
   return null;
  }
 }
 async function opfsDeleteHash(hash){
  const vault=await getOPFSVault();if(!vault)return;
  try{await vault.removeEntry(hash);}catch{}
 }
 async function opfsListHashes(){
  const vault=await getOPFSVault();if(!vault||typeof vault.keys!=='function')return [];
  const out=[];
  try{
   for await(const name of vault.keys()){
    if(!name.startsWith('.'))out.push(name);
   }
  }catch{}
  return out;
 }

 async function hashBlobCAS(blob){
  if(typeof mediaContentHash==='function'){
   try{return await mediaContentHash(blob);}catch{}
  }
  const bytes=new Uint8Array(await blob.arrayBuffer());
  if(globalThis.crypto?.subtle){
   const digest=await crypto.subtle.digest('SHA-256',bytes);
   return [...new Uint8Array(digest)].map(n=>n.toString(16).padStart(2,'0')).join('');
  }
  let a=2166136261,b=5381;
  for(const n of bytes){a=Math.imul(a^n,16777619);b=Math.imul(b,33)^n;}
  return (a>>>0).toString(16)+(b>>>0).toString(16)+'-'+bytes.length;
 }

 async function openManagedDB(){
  if(managedDB)return managedDB;
  if(typeof indexedDB==='undefined')return null;
  managedDB=await new Promise((resolve,reject)=>{
   const req=indexedDB.open(BROWSER_DB,1);
   req.onupgradeneeded=()=>{
    const db=req.result;
    for(const name of ['meta','shows','songs','assetIndex','blobs','backups']){
     if(!db.objectStoreNames.contains(name))db.createObjectStore(name);
    }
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
 async function idbAllEntries(storeName){
  const database=await openManagedDB();if(!database)return [];
  return new Promise((resolve,reject)=>{
   const tx=database.transaction(storeName);
   const store=tx.objectStore(storeName);
   const out=[];
   const req=store.openCursor();
   req.onsuccess=()=>{
    const cursor=req.result;
    if(cursor){out.push([cursor.key,cursor.value]);cursor.continue();}
    else resolve(out);
   };
   req.onerror=()=>reject(req.error);
  });
 }

 function browserAssetHandle(key,metaEntry=null){
  return {
   kind:'file',
   name:key.split('/').at(-1)||'asset',
   browserAssetKey:key,
   async getFile(){
    const entry=metaEntry||(await idbGet('assetIndex',key));
    if(!entry?.hash)return null;
    const type=entry.mimeType||assetMimeType(key)||'application/octet-stream';
    if(entry.backend==='opfs'){
     const file=await opfsReadHash(entry.hash,type);
     if(file)return file;
    }
    const blob=await idbGet('blobs',entry.hash);
    if(!blob)return null;
    if(blob instanceof Blob&&blob.type===type)return blob;
    return new Blob([blob],{type});
   }
  };
 }

 function serializeShowHeader(showObj){
  const copy=C.clone(showObj);
  copy.songIds=(showObj.songs||[]).map(q=>q.id);
  delete copy.songs;
  return copy;
 }

 async function storeBrowserAssetCAS(key,file){
  const hash=await hashBlobCAS(file);
  const mimeType=file.type||assetMimeType(key)||'application/octet-stream';
  const size=file.size||0;
  let backend='idb';
  const vault=await getOPFSVault();
  if(vault){
   try{
    await opfsWriteHash(hash,file);
    backend='opfs';
   }catch{
    backend='idb';
   }
  }
  if(backend==='idb'){
   const exists=await idbGet('blobs',hash);
   if(!exists)await idbPut('blobs',hash,file);
  }
  const meta={hash,size,mimeType,backend,updatedAt:Date.now()};
  await idbPut('assetIndex',key,meta);
  return meta;
 }

 // Transparent one-time migration from legacy stagebook-managed-v1 -> v2 split CAS store
 async function migrateLegacyBrowserV1IfNeeded(){
  const existingIndex=await idbGet('meta','index');
  if(existingIndex?.version===2)return false;
  if(typeof indexedDB==='undefined')return false;
  let legacyDB=null;
  try{
   legacyDB=await new Promise((resolve,reject)=>{
    let createdFresh=false;
    const req=indexedDB.open(LEGACY_BROWSER_DB,1);
    req.onupgradeneeded=()=>{createdFresh=true;};
    req.onsuccess=()=>{
     if(createdFresh){req.result.close();resolve(null);}
     else resolve(req.result);
    };
    req.onerror=()=>reject(req.error);
   });
  }catch{return false;}
  if(!legacyDB)return false;
  try{
   if(!legacyDB.objectStoreNames.contains('meta')||!legacyDB.objectStoreNames.contains('assets')){
    legacyDB.close();return false;
   }
   const legacyRead=(store,key)=>new Promise((resolve,reject)=>{
    const r=legacyDB.transaction(store).objectStore(store).get(key);
    r.onsuccess=()=>resolve(r.result??null);
    r.onerror=()=>reject(r.error);
   });
   const legacyKeys=(store)=>new Promise((resolve,reject)=>{
    const r=legacyDB.transaction(store).objectStore(store).getAllKeys();
    r.onsuccess=()=>resolve(r.result||[]);
    r.onerror=()=>reject(r.error);
   });
   const record=await legacyRead('meta','library');
   if(!record?.library?.shows?.length){legacyDB.close();return false;}
   const assetKeys=await legacyKeys('assets');
   for(const key of assetKeys){
    const blob=await legacyRead('assets',key);
    if(blob)await storeBrowserAssetCAS(String(key),blob);
   }
   const database=await openManagedDB();
   const legacyBackups=(await legacyRead('meta','backups'))||[];
   await new Promise((resolve,reject)=>{
    const tx=database.transaction(['meta','shows','songs','backups'],'readwrite');
    const showsStore=tx.objectStore('shows'),songsStore=tx.objectStore('songs'),metaStore=tx.objectStore('meta'),bakStore=tx.objectStore('backups');
    const showOrder=[];
    for(const s of record.library.shows){
     showOrder.push(s.id);
     const header=serializeShowHeader(s);
     const headerBytes=encoder.encode(JSON.stringify(header)).byteLength;
     showsStore.put({show:header,bytes:headerBytes,updatedAt:record.updatedAt||Date.now()},s.id);
     for(const q of s.songs||[]){
      const songBytes=encoder.encode(JSON.stringify(q)).byteLength;
      songsStore.put({song:q,showId:s.id,bytes:songBytes,updatedAt:record.updatedAt||Date.now()},`${s.id}/${q.id}`);
     }
    }
    metaStore.put({version:2,workspace:record.library.workspace||null,showOrder,updatedAt:record.updatedAt||Date.now()},'index');
    for(const b of legacyBackups.slice(0,10)){
     if(b?.id&&b?.library)bakStore.put(b,b.id);
    }
    tx.oncomplete=resolve;
    tx.onerror=()=>reject(tx.error);
   });
   legacyDB.close();
   return true;
  }catch(err){
   try{legacyDB.close();}catch{}
   console.warn('Legacy browser storage migration skipped:',err);
   return false;
  }
 }

 async function reconstructBrowserLibrary(){
  const index=await idbGet('meta','index');
  if(!index||!Array.isArray(index.showOrder)||!index.showOrder.length)return null;
  const showEntries=new Map(await idbAllEntries('shows'));
  const songEntries=new Map(await idbAllEntries('songs'));
  const shows=[];
  browserShowSnapshots.clear();
  browserSongSnapshots.clear();
  for(const sid of index.showOrder){
   const sRec=showEntries.get(sid);
   if(!sRec?.show)continue;
   const header=C.clone(sRec.show);
   const songIds=Array.isArray(header.songIds)?header.songIds:[];
   const songs=[];
   for(const qid of songIds){
    const qRec=songEntries.get(`${sid}/${qid}`);
    if(qRec?.song){
     songs.push(C.clone(qRec.song));
     browserSongSnapshots.set(`${sid}/${qid}`,JSON.stringify(qRec.song));
    }
   }
   browserShowSnapshots.set(sid,JSON.stringify(header));
   delete header.songIds;
   header.songs=songs;
   if(header.songs.length)shows.push(header);
  }
  if(!shows.length)return null;
  return {
   version:1,
   ...(index.workspace?{workspace:index.workspace}:{}),
   shows
  };
 }

 async function saveToBrowserStorage(options={}){
  const database=await openManagedDB();
  if(!database)throw Error(tr('当前浏览器不支持本地储存库。'));
  void requestBrowserPersistence();
  const revision=editVersion,snapshotLib=C.clone(lib);
  snapshotLib.workspace={showId,songId};
  const refs=libraryMediaReferences(snapshotLib.shows),missing=[],savedAssets=new Map(pendingAssets);

  // Read tiny assetIndex metadata ONLY (zero blob reads!)
  const existingIndexMap=new Map(await idbAllEntries('assetIndex'));
  for(const ref of refs){
   const hasExisting=existingIndexMap.has(ref.key);
   if(!pendingAssets.has(ref.key)&&hasExisting)continue;
   const file=await resourceFile(ref.key);
   if(file){
    const meta=await storeBrowserAssetCAS(ref.key,file);
    existingIndexMap.set(ref.key,meta);
   }else{
    missing.push(ref.label);
   }
  }

  // Incremental diffing: write ONLY changed shows and changed songs!
  const activeShowIds=new Set();
  const activeSongKeys=new Set();
  const changedShows=[];
  const changedSongs=[];
  let anyChanged=false;

  for(const s of snapshotLib.shows){
   activeShowIds.add(s.id);
   const header=serializeShowHeader(s);
   const headerStr=JSON.stringify(header);
   if(browserShowSnapshots.get(s.id)!==headerStr){
    changedShows.push({id:s.id,show:header,str:headerStr,bytes:encoder.encode(headerStr).byteLength});
    anyChanged=true;
   }
   for(const q of s.songs||[]){
    const sk=`${s.id}/${q.id}`;
    activeSongKeys.add(sk);
    const qStr=JSON.stringify(q);
    if(browserSongSnapshots.get(sk)!==qStr){
     changedSongs.push({key:sk,showId:s.id,song:q,str:qStr,bytes:encoder.encode(qStr).byteLength});
     anyChanged=true;
    }
   }
  }

  // Create lightweight backup record when data actually changed
  let newBackup=null;
  if(!options.skipBackup&&anyChanged){
   const prevLib=await reconstructBrowserLibrary();
   if(prevLib){
    const prevStr=JSON.stringify(prevLib);
    if(prevStr!==JSON.stringify(snapshotLib)){
     newBackup={
      id:C.id('bak'),
      createdAt:new Date().toISOString(),
      bytes:encoder.encode(prevStr).byteLength,
      showCount:prevLib.shows.length,
      library:prevLib
     };
    }
   }
  }

  const existingShowKeys=await idbAllKeys('shows');
  const existingSongKeys=await idbAllKeys('songs');
  const existingBackups=await idbAllEntries('backups');

  await new Promise((resolve,reject)=>{
   const tx=database.transaction(['meta','shows','songs','backups'],'readwrite');
   const metaStore=tx.objectStore('meta');
   const showsStore=tx.objectStore('shows');
   const songsStore=tx.objectStore('songs');
   const bakStore=tx.objectStore('backups');
   const now=Date.now();
   for(const item of changedShows){
    showsStore.put({show:item.show,bytes:item.bytes,updatedAt:now},item.id);
   }
   for(const item of changedSongs){
    songsStore.put({song:item.song,showId:item.showId,bytes:item.bytes,updatedAt:now},item.key);
   }
   for(const k of existingShowKeys)if(!activeShowIds.has(String(k)))showsStore.delete(k);
   for(const k of existingSongKeys)if(!activeSongKeys.has(String(k)))songsStore.delete(k);
   metaStore.put({version:2,workspace:snapshotLib.workspace,showOrder:snapshotLib.shows.map(s=>s.id),updatedAt:now},'index');
   if(newBackup){
    bakStore.put(newBackup,newBackup.id);
    const allBaks=[...existingBackups.map(([,v])=>v),newBackup].sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));
    for(const stale of allBaks.slice(10))bakStore.delete(stale.id);
   }
   tx.oncomplete=()=>resolve();
   tx.onerror=()=>reject(tx.error);
  });

  for(const item of changedShows)browserShowSnapshots.set(item.id,item.str);
  for(const item of changedSongs)browserSongSnapshots.set(item.key,item.str);
  for(const k of [...browserShowSnapshots.keys()])if(!activeShowIds.has(k))browserShowSnapshots.delete(k);
  for(const k of [...browserSongSnapshots.keys()])if(!activeSongKeys.has(k))browserSongSnapshots.delete(k);

  rootDir=null;appRootDir=null;browserStorageActive=true;
  const nextResources=new Map();
  for(const ref of refs){
   const meta=existingIndexMap.get(ref.key);
   if(meta)nextResources.set(ref.key,browserAssetHandle(ref.key,meta));
  }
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
  await migrateLegacyBrowserV1IfNeeded();
  const reconstructed=await reconstructBrowserLibrary();
  if(!reconstructed)return false;
  const checked=C.checkStructure(C.clone(reconstructed));
  lib=checked;restorePackageFocus(lib);
  rootDir=null;appRootDir=null;browserStorageActive=true;
  // Read ONLY tiny assetIndex metadata (0 blob reads on boot!)
  const indexMap=new Map(await idbAllEntries('assetIndex'));
  const nextResources=new Map();
  for(const ref of libraryMediaReferences(lib.shows)){
   const meta=indexMap.get(ref.key);
   if(meta)nextResources.set(ref.key,browserAssetHandle(ref.key,meta));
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
  const index=await idbGet('meta','index');
  const showEntries=await idbAllEntries('shows');
  const songEntries=await idbAllEntries('songs');
  const assetEntries=await idbAllEntries('assetIndex');
  const backupEntries=await idbAllEntries('backups');
  const showsMap={};
  let jsonBytes=0;
  for(const [sid,rec]of showEntries){
   const b=rec?.bytes||0;jsonBytes+=b;
   showsMap[String(sid)]={bytes:b,files:1,mediaBytes:0};
  }
  for(const [,rec]of songEntries){
   const b=rec?.bytes||0;jsonBytes+=b;
   const sid=String(rec?.showId||'');
   if(sid){
    showsMap[sid]||={bytes:0,files:0,mediaBytes:0};
    showsMap[sid].bytes+=b;showsMap[sid].files++;
   }
  }
  if(!jsonBytes){
   for(const s of lib.shows||[]){
    const b=encoder.encode(JSON.stringify(s)).byteLength;
    jsonBytes+=b;showsMap[s.id]={bytes:b,files:1+(s.songs?.length||0),mediaBytes:0};
   }
  }
  let audioBytes=0,audioCount=0,mediaBytes=0,mediaCount=0,logicalMediaBytes=0,uniqueMediaBytes=0;
  const seenHashes=new Set();
  const allPaths=[];
  for(const [rawKey,meta]of assetEntries){
   const key=String(rawKey);
   allPaths.push(key);
   const size=meta?.size||0;
   const mime=meta?.mimeType||assetMimeType(key);
   if(mime==='audio/mpeg'||mime.startsWith('audio/')){audioBytes+=size;audioCount++;}
   else{mediaBytes+=size;mediaCount++;}
   logicalMediaBytes+=size;
   if(meta?.hash&&!seenHashes.has(meta.hash)){
    seenHashes.add(meta.hash);
    uniqueMediaBytes+=size;
   }else if(!meta?.hash){
    uniqueMediaBytes+=size;
   }
   const match=key.match(/^shows\/([^/]+)\//);
   if(match){
    showsMap[match[1]]||={bytes:0,files:0,mediaBytes:0};
    showsMap[match[1]].bytes+=size;showsMap[match[1]].files++;showsMap[match[1]].mediaBytes+=size;
   }
  }
  const backupBytes=backupEntries.reduce((n,[,b])=>n+(b?.bytes||0),0);
  const savedByDedupBytes=Math.max(0,logicalMediaBytes-uniqueMediaBytes);
  let quota=null,persisted=false;
  if(navigator?.storage?.estimate){
   try{const est=await navigator.storage.estimate();if(est?.quota)quota={usage:est.usage||0,quota:est.quota};}catch{}
  }
  if(navigator?.storage?.persisted){
   try{persisted=Boolean(await navigator.storage.persisted());}catch{}
  }
  const hasOPFS=Boolean(await getOPFSVault());
  return {
   engine:hasOPFS?'browser-opfs-cas':'browser-idb-cas',
   persisted,
   mode:'browser',
   path:hasOPFS?tr('浏览器 OPFS 文件库 + 分库引擎（离线）'):tr('浏览器 IndexedDB 分库引擎（离线）'),
   isDefault:true,
   saved:Boolean(index?.version===2),
   totalBytes:jsonBytes+uniqueMediaBytes+backupBytes,
   jsonBytes,audioBytes,audioCount,mediaBytes,mediaCount,
   logicalMediaBytes,uniqueMediaBytes,savedByDedupBytes,
   sidecarBytes:0,sidecarCount:0,
   backupBytes,backupCount:backupEntries.length,otherBytes:0,
   shows:showsMap,
   allPaths,
   quota
  };
 }

 async function optimizeBrowserStorage(){
  const activeKeys=new Set(libraryMediaReferences(lib.shows).map(r=>r.key));
  const assetEntries=await idbAllEntries('assetIndex');
  const liveHashes=new Set();
  let removedOrphans=0,prunedVaultFiles=0,freedBytes=0;
  for(const [rawKey,meta]of assetEntries){
   const key=String(rawKey);
   if(!activeKeys.has(key)){
    await idbDelete('assetIndex',key);
    removedOrphans++;
   }else if(meta?.hash){
    liveHashes.add(meta.hash);
   }
  }
  const idbBlobKeys=await idbAllKeys('blobs');
  for(const h of idbBlobKeys){
   const hash=String(h);
   if(!liveHashes.has(hash)){
    const b=await idbGet('blobs',hash);
    freedBytes+=b?.size||0;
    await idbDelete('blobs',hash);
    prunedVaultFiles++;
   }
  }
  const opfsHashes=await opfsListHashes();
  for(const hash of opfsHashes){
   if(!liveHashes.has(hash)){
    const f=await opfsReadHash(hash);
    freedBytes+=f?.size||0;
    await opfsDeleteHash(hash);
    prunedVaultFiles++;
   }
  }
  if(typeof clearStaleDraftAssets==='function')await clearStaleDraftAssets();
  return {deduplicatedFiles:removedOrphans,removedSidecars:0,prunedVaultFiles,freedBytes};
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
  await saveFolder({silent:true});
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

 async function mergeParsedPackageIntoManagedStorage(parsed){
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
  },false,true);
  if(addedShows.length){
   showId=addedShows[0].id;
   songId=addedShows[0].songs[0].id;
   selected=[];prepareHumanScene();beginSongVisit();
  }
  await saveToManagedStorage();
  await loadAudio();renderAll();
  toast(ui`已将 ${addedShows.length} 场演出导入应用储存。`);
  return addedShows;
 }

 async function mergeZipIntoManagedStorage(file){
  const parsed=await parsePackage(await readZip(file));
  return mergeParsedPackageIntoManagedStorage(parsed);
 }

 // Zero-RAM native disk-to-disk ZIP merge (no base64 IPC for multi-hundred-MB shows!)
 async function mergeExtractedDesktopZip(extracted){
  const host=desktopHost();
  if(!extracted?.dirId||!host)return [];
  const tempRoot=new StagebookDesktopBridge.DesktopDirectoryHandle(host,extracted.dirId,'',extracted.name||'ZIP',extracted.path||'');
  try{
   let dataDir=tempRoot;
   if(await diskText(tempRoot,'manifest.json')===null){
    try{dataDir=await tempRoot.getDirectoryHandle('演出资料');}catch{}
   }
   const parsed=await parsePackage(await walkDirectory(dataDir));
   return await mergeParsedPackageIntoManagedStorage(parsed);
  }finally{
   try{await host.releaseTempDirectory?.(extracted.dirId);}catch{}
  }
 }

 async function optimizeStorage(){
  if(dirty&&isConnectedToManagedStorage())await saveToManagedStorage();
  if(isDesktopManaged()&&desktopHost()?.deduplicateStorage){
   return await desktopHost().deduplicateStorage();
  }
  return await optimizeBrowserStorage();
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
     <button class="tiny" data-storage-export="${esc(s.id)}">${esc(tr('分享 ZIP'))}</button>
     <button class="tiny" data-storage-archive="${esc(s.id)}">${esc(tr('轻量归档'))}</button>
     ${lib.shows.length>1?`<button class="tiny danger" data-storage-delete="${esc(s.id)}">${esc(tr('删除'))}</button>`:''}
    </div>
   </div>`;
  }).join('');

  const engineBadge=desktop
   ?`<span class="storage-pill ok">${esc(tr('流式直读 · 去重引擎'))}</span>`
   :stats.engine==='browser-opfs-cas'
    ?`<span class="storage-pill ok">${esc(stats.persisted?tr('OPFS 文件库 · 持久保护'):tr('OPFS 文件库引擎'))}</span>`
    :`<span class="storage-pill">${esc(tr('分库储存引擎'))}</span>`;
  const dedupLine=stats.savedByDedupBytes>0
   ?`<p class="muted storage-quota">${esc(tr('内容寻址去重已省下'))}: <strong>${formatBytes(stats.savedByDedupBytes)}</strong>${stats.freeDiskBytes?` · ${esc(tr('磁盘可用'))}: ${formatBytes(stats.freeDiskBytes)}`:''}</p>`
   :stats.freeDiskBytes
    ?`<p class="muted storage-quota">${esc(tr('本地磁盘可用空间'))}: ${formatBytes(stats.freeDiskBytes)}</p>`
    :'';
  const quotaLine=stats.quota?`<p class="muted storage-quota">${esc(tr('浏览器已用空间'))}: ${formatBytes(stats.quota.usage)} / ${formatBytes(stats.quota.quota)}${stats.persisted?' · '+esc(tr('已开启防清理保护')):''}</p>`:'';
  const statusPill=connected?`<span class="storage-pill ok">${esc(tr('已连接'))}</span>`:`<span class="storage-pill">${esc(tr('未连接'))}</span>`;
  const locationButtons=desktop
   ?`<button id="storageReveal">${esc(tr('在访达中打开'))}</button>
     <button id="storageChangeDir">${esc(tr('更改储存位置…'))}</button>
     ${!stats.isDefault?`<button id="storageResetDir">${esc(tr('恢复默认位置'))}</button>`:''}
     ${!connected?`<button id="storageReconnect" class="gold">${esc(tr('切回应用储存'))}</button>`:`<button id="storageSaveNow" class="gold">${esc(tr('立即保存'))}</button>`}`
   :`<button id="storageSaveNow" class="gold">${esc(tr('保存到应用储存'))}</button>
     <button id="storageExportAll">${esc(tr('导出轻量备份 ZIP'))}</button>
     ${window.showDirectoryPicker?`<button id="storageToFolder">${esc(tr('另存到电脑文件夹…'))}</button>`:''}`;
  const optimizeLabel=stats.sidecarCount>0
   ?ui`整理与去重储存（可释放 ${formatBytes(stats.sidecarBytes)} 缓存）`
   :tr('整理与去重储存');

  modal(tr('储存管理'),`<div class="storage-manager">
   <section class="storage-location-card">
    <div class="storage-location-head">
     <strong>${esc(tr('应用储存位置'))} ${statusPill} ${engineBadge}</strong>
     <span class="storage-total">${formatBytes(stats.totalBytes)}</span>
    </div>
    <code class="storage-path">${esc(stats.path)}</code>
    ${dedupLine}
    ${quotaLine}
    <label class="smallcheck"><input type="checkbox" id="storageAutoSaveToggle" ${isAutoSaveEnabled()?'checked':''}>${esc(tr('编辑后增量自动保存到应用储存'))}</label>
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
     <button id="storageOptimize">${esc(optimizeLabel)}</button>
     <button id="storagePruneBackups" ${stats.backupCount<=3?'disabled':''}>${esc(tr('清理旧备份（保留最近 3 份）'))}</button>
     <button id="storagePruneOrphans" ${!orphans.length?'disabled':''}>${esc(tr('清理孤立素材'))}${orphans.length?' ('+orphans.length+')':''}</button>
     ${!desktop&&stats.saved?`<button id="storageClearBrowser" class="danger">${esc(tr('清空浏览器储存'))}</button>`:''}
    </div>
    <p class="footer-note">${esc(desktop?tr('采用增量保存、磁盘流式直读与内容寻址去重，支持直接管理数小时超长演出与多场剧目；重复素材仅占一份磁盘空间，随时可导出便携分享包或轻量归档包。'):tr('采用分曲目储存与内容寻址去重（支持 OPFS 文件库），避免每次保存重写全剧；如需跨设备同步或长期归档，请随时导出轻量备份 ZIP。'))}</p>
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
  $('#storageExportAll')?.addEventListener('click',()=>exportPackage(lib.shows,{archiveMode:'archive'}));
  $('#storageToFolder')?.addEventListener('click',async()=>{closeModal();try{rootDir=null;appRootDir=null;await saveFolder({portable:true});}catch(e){toast(e.message);}});
  $('#storageImportZip')?.addEventListener('click',async()=>{
   if(desktop&&desktopHost().openZipAsDirectory){
    try{
     toast(tr('正在高速解压并导入演出包…'));
     const extracted=await desktopHost().openZipAsDirectory();
     if(!extracted)return;
     await mergeExtractedDesktopZip(extracted);
     await storageManagerDialog();
    }catch(e){toast(e.message);}
   }else if(desktop&&desktopHost().openZipFile){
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
  $('#storageOptimize')?.addEventListener('click',async()=>{
   try{
    toast(tr('正在整理与去重储存…'));
    const res=await optimizeStorage();
    const parts=[];
    if(res.deduplicatedFiles)parts.push(ui`去重 ${res.deduplicatedFiles} 个重复文件`);
    if(res.removedSidecars)parts.push(ui`清理 ${res.removedSidecars} 份冗余缓存`);
    if(res.prunedVaultFiles)parts.push(ui`回收 ${res.prunedVaultFiles} 个闲置块`);
    toast(parts.length?ui`储存整理完成：${parts.join('，')}，释放 ${formatBytes(res.freedBytes||0)}。`:tr('储存结构已经很紧凑，没有需要清理的重复或冗余文件。'));
    await storageManagerDialog();
   }catch(e){toast(e.message);}
  });
  $('#storagePruneBackups')?.addEventListener('click',async()=>{
   if(!await confirmAction(tr('清理较早的历史备份，只保留最近 3 份？')))return;
   try{
    if(desktop){
     const res=await desktopHost().pruneBackups(3);
     toast(ui`已清理 ${res.removed||0} 份旧备份，释放 ${formatBytes(res.freedBytes||0)}。`);
    }else{
     const entries=await idbAllEntries('backups');
     const sorted=entries.map(([,v])=>v).sort((a,b)=>String(b?.createdAt||'').localeCompare(String(a?.createdAt||'')));
     const stale=sorted.slice(3);
     let freed=0;
     for(const b of stale){freed+=b?.bytes||0;if(b?.id)await idbDelete('backups',b.id);}
     toast(ui`已清理 ${stale.length} 份旧备份，释放 ${formatBytes(freed)}。`);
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
     if(desktopHost().deduplicateStorage)await desktopHost().deduplicateStorage();
    }else{
     for(const key of orphans)await idbDelete('assetIndex',key);
     await optimizeBrowserStorage();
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
     const tx=database.transaction(['meta','shows','songs','assetIndex','blobs','backups'],'readwrite');
     for(const store of ['meta','shows','songs','assetIndex','blobs','backups'])tx.objectStore(store).clear();
     tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
    });
    for(const hash of await opfsListHashes())await opfsDeleteHash(hash);
    browserShowSnapshots.clear();browserSongSnapshots.clear();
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
  $$('[data-storage-archive]').forEach(btn=>btn.onclick=async()=>{
   const targetShow=lib.shows.find(s=>s.id===btn.dataset.storageArchive);
   if(targetShow)await exportPackage([targetShow],{archiveMode:'archive'});
  });
  $$('[data-storage-delete]').forEach(btn=>btn.onclick=async()=>{
   const targetShow=lib.shows.find(s=>s.id===btn.dataset.storageDelete);
   if(!targetShow||lib.shows.length<=1)return;
   if(!await confirmAction(ui`从储存库删除「${targetShow.title}」？`))return;
   mutate(()=>{lib.shows=lib.shows.filter(s=>s.id!==targetShow.id);},false,true);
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
  mergeExtractedDesktopZip,
  optimizeStorage,
  computeOrphans,
  updateStorageBadge,
  storageManagerDialog
 };
})();
