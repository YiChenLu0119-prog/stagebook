/* Optional native desktop adapter (macOS Swift WKWebView & Electron).
   No-ops cleanly in standalone browser usage without touching production data. */
(function(){
 function desktopHost(){return globalThis.StagebookDesktop||null;}
 function makeDOMError(name,message){const e=new Error(message||name);e.name=name;return e;}
 function bytesToBase64(bytes){
  const parts=[];
  for(let i=0;i<bytes.length;i+=32768)parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
  return btoa(parts.join(''));
 }
 function base64ToBytes(base64){
  const binary=atob(base64||''),out=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)out[i]=binary.charCodeAt(i);
  return out;
 }
 async function chunkToBytes(chunk){
  if(typeof chunk==='string')return encoder.encode(chunk);
  if(chunk instanceof Uint8Array)return chunk;
  if(ArrayBuffer.isView(chunk))return new Uint8Array(chunk.buffer,chunk.byteOffset,chunk.byteLength);
  if(chunk instanceof ArrayBuffer)return new Uint8Array(chunk);
  if(chunk&&typeof chunk.arrayBuffer==='function')return new Uint8Array(await chunk.arrayBuffer());
  if(chunk&&chunk.type==='write'&&chunk.data!==undefined)return chunkToBytes(chunk.data);
  return encoder.encode(String(chunk??''));
 }
 function joinRel(base,child){return base?base+'/'+child:child;}
 const STREAM_CHUNK_BYTES=2*1024*1024;
 function encodeAssetRelPath(relPath){
  return String(relPath||'').split('/').map(encodeURIComponent).join('/');
 }
 function directAssetURL(key){
  if(typeof pendingAssets!=='undefined'&&pendingAssets.has(key))return null;
  const handle=typeof resources!=='undefined'?resources.get(key):null;
  if(!handle?.desktopDirId||!handle?.desktopRelPath)return null;
  const host=desktopHost();
  if(!host)return null;
  if(typeof host.getAssetUrl==='function')return host.getAssetUrl(handle.desktopDirId,handle.desktopRelPath);
  if(host.assetUrlBase)return host.assetUrlBase+encodeURIComponent(handle.desktopDirId)+'/'+encodeAssetRelPath(handle.desktopRelPath);
  return null;
 }
 async function writeBlobChunked(dirId,relPath,blobOrBytes,options={}){
  const host=desktopHost();
  if(!host)throw Error('Desktop host unavailable');
  const isBlob=blobOrBytes&&typeof blobOrBytes.slice==='function'&&typeof blobOrBytes.arrayBuffer==='function';
  const size=isBlob?blobOrBytes.size:(blobOrBytes?.byteLength||0);
  const canStream=typeof host.beginFileWrite==='function'&&typeof host.appendFileChunk==='function'&&typeof host.commitFileWrite==='function';
  if(canStream&&(options.deduplicate||size>512*1024)){
   const started=await host.beginFileWrite(dirId,relPath,{deduplicate:Boolean(options.deduplicate)});
   const uploadId=started?.uploadId;
   if(!uploadId)throw Error('Failed to start chunked file write');
   try{
    if(isBlob){
     for(let offset=0;offset<size;offset+=STREAM_CHUNK_BYTES){
      const slice=blobOrBytes.slice(offset,Math.min(size,offset+STREAM_CHUNK_BYTES));
      const bytes=new Uint8Array(await slice.arrayBuffer());
      await host.appendFileChunk(uploadId,bytesToBase64(bytes));
     }
    }else{
     const raw=blobOrBytes instanceof Uint8Array?blobOrBytes:await chunkToBytes(blobOrBytes);
     for(let offset=0;offset<raw.byteLength;offset+=STREAM_CHUNK_BYTES){
      await host.appendFileChunk(uploadId,bytesToBase64(raw.subarray(offset,Math.min(raw.byteLength,offset+STREAM_CHUNK_BYTES))));
     }
    }
    return await host.commitFileWrite(uploadId);
   }catch(err){
    try{await host.abortFileWrite?.(uploadId);}catch{}
    throw err;
   }
  }
  const bytes=isBlob?new Uint8Array(await blobOrBytes.arrayBuffer()):await chunkToBytes(blobOrBytes);
  await host.writeFile(dirId,relPath,bytesToBase64(bytes));
  return {ok:true,size:bytes.byteLength,deduplicated:false};
 }

 class DesktopFileHandle{
  constructor(host,dirId,relPath,name){
   this.kind='file';this.name=name;this.desktopDirId=dirId;this.desktopRelPath=relPath;this._host=host;
  }
  async getFile(){
   const result=await this._host.readFile(this.desktopDirId,this.desktopRelPath);
   if(!result)throw makeDOMError('NotFoundError','File not found: '+this.desktopRelPath);
   const bytes=result.bytes instanceof Uint8Array?result.bytes:base64ToBytes(result.base64);
   const type=assetMimeType(this.desktopRelPath)||'application/octet-stream';
   if(typeof File==='function')return new File([bytes],this.name,{type});
   const blob=new Blob([bytes],{type});blob.name=this.name;return blob;
  }
  async createWritable(){
   const rawParts=[];let aborted=false;
   const host=this._host,dirId=this.desktopDirId,relPath=this.desktopRelPath;
   return {
    async write(data){if(aborted)throw Error('Stream aborted');rawParts.push(data);},
    async close(){
     if(aborted)return;
     if(rawParts.length===1&&rawParts[0]&&typeof rawParts[0].slice==='function'&&typeof rawParts[0].arrayBuffer==='function'){
      await writeBlobChunked(dirId,relPath,rawParts[0],{deduplicate:false});
      return;
     }
     const chunks=[];
     for(const part of rawParts)chunks.push(await chunkToBytes(part));
     const total=chunks.reduce((n,c)=>n+c.byteLength,0),merged=new Uint8Array(total);
     let offset=0;for(const c of chunks){merged.set(c,offset);offset+=c.byteLength;}
     await writeBlobChunked(dirId,relPath,merged,{deduplicate:false});
    },
    async abort(){aborted=true;rawParts.length=0;}
   };
  }
 }

 class DesktopDirectoryHandle{
  constructor(host,dirId,relPath,name,fullPath=''){
   this.kind='directory';this.name=name;this.desktopDirId=dirId;this.desktopRelPath=relPath;this.desktopPath=fullPath;this._host=host;
  }
  async queryPermission(){return 'granted';}
  async requestPermission(){return 'granted';}
  async *entries(){
   const items=await this._host.listDirectory(this.desktopDirId,this.desktopRelPath);
   for(const item of items||[]){
    const childRel=joinRel(this.desktopRelPath,item.name);
    if(item.kind==='directory')yield [item.name,new DesktopDirectoryHandle(this._host,this.desktopDirId,childRel,item.name)];
    else yield [item.name,new DesktopFileHandle(this._host,this.desktopDirId,childRel,item.name)];
   }
  }
  async getDirectoryHandle(childName,options={}){
   const childRel=joinRel(this.desktopRelPath,childName);
   if(options.create){
    await this._host.mkdir(this.desktopDirId,childRel);
    return new DesktopDirectoryHandle(this._host,this.desktopDirId,childRel,childName);
   }
   const info=await this._host.statPath(this.desktopDirId,childRel);
   if(!info?.exists||info.kind!=='directory')throw makeDOMError('NotFoundError','Directory not found: '+childRel);
   return new DesktopDirectoryHandle(this._host,this.desktopDirId,childRel,childName);
  }
  async getFileHandle(childName,options={}){
   const childRel=joinRel(this.desktopRelPath,childName);
   if(!options.create){
    const info=await this._host.statPath(this.desktopDirId,childRel);
    if(!info?.exists||info.kind!=='file')throw makeDOMError('NotFoundError','File not found: '+childRel);
   }
   return new DesktopFileHandle(this._host,this.desktopDirId,childRel,childName);
  }
 }

 let lastStateSignature='';
 function syncDesktopState(){
  const host=desktopHost();if(!host?.setDirtyState)return;
  const activeDir=(typeof appRootDir!=='undefined'?appRootDir:null)||rootDir;
  const state={
   dirty:Boolean(dirty),
   showTitle:show()?.title||'',
   songTitle:song()?.title||'',
   folderName:activeDir?.name||'',
   folderId:activeDir?.desktopDirId||null
  };
  const sig=JSON.stringify(state);
  if(sig===lastStateSignature)return;
  lastStateSignature=sig;
  try{host.setDirtyState(state);}catch{}
 }
 function recordDesktopRecent(){
  const host=desktopHost();if(!host?.recordRecent)return;
  const activeDir=appRootDir||rootDir;
  if(!activeDir?.desktopDirId)return;
  try{void host.recordRecent(activeDir.desktopDirId,show()?.title||activeDir.name);}catch{}
 }
 async function desktopDownload(blob,name){
  const host=desktopHost();
  if(!host?.saveDownload)return false;
  const bytes=new Uint8Array(await blob.arrayBuffer());
  const res=await host.saveDownload(name,bytesToBase64(bytes),blob.type||'application/octet-stream');
  if(res?.cancelled)throw makeDOMError('AbortError',tr('已取消保存。'));
  return true;
 }
 async function openDesktopZipPayload(payload){
  if(!payload?.base64)return;
  const bytes=base64ToBytes(payload.base64);
  const file=typeof File==='function'?new File([bytes],payload.name||'production.zip',{type:'application/zip'}):new Blob([bytes],{type:'application/zip'});
  await importMap(await readZip(file));
 }
 async function openExtractedDesktopZip(extracted){
  const host=desktopHost();
  if(!extracted?.dirId||!host)return;
  if(typeof StagebookStorage!=='undefined'&&StagebookStorage.mergeExtractedDesktopZip){
   if(StagebookStorage.isConnectedToManagedStorage?.()){
    await StagebookStorage.mergeExtractedDesktopZip(extracted);
    return;
   }
  }
  const dirHandle=new DesktopDirectoryHandle(host,extracted.dirId,'',extracted.name||'ZIP',extracted.path||'');
  try{
   if(dirty&&!await confirmAction(tr('导入将替换当前工作区。继续？'))){
    await host.releaseTempDirectory?.(extracted.dirId);
    return;
   }
   let dataDir=dirHandle;
   if(await diskText(dirHandle,'manifest.json')===null){
    try{dataDir=await dirHandle.getDirectoryHandle('演出资料');}catch{}
   }
   const map=await walkDirectory(dataDir);
   await importMap(map);
   if(typeof StagebookStorage!=='undefined'&&StagebookStorage.isDesktopManaged?.()&&StagebookStorage.isConnectedToManagedStorage?.()){
    await host.releaseTempDirectory?.(extracted.dirId);
   }
  }catch(err){
   try{await host.releaseTempDirectory?.(extracted.dirId);}catch{}
   throw err;
  }
 }
 async function handleDesktopCommand(cmd){
  const host=desktopHost();if(!cmd?.type)return;
  try{
   switch(cmd.type){
   case 'open-folder':{
    if(dirty&&!await confirmAction(tr('当前有未保存修改，打开其他文件夹会替换工作区。继续？')))return;
    const dir=await showDirectoryPicker({mode:'readwrite'});
    await openDirectory(dir);closeModal();break;
   }
   case 'open-recent':{
    if(!host?.openDirectoryByPath||!cmd.path)return;
    if(dirty&&!await confirmAction(tr('当前有未保存修改，打开其他文件夹会替换工作区。继续？')))return;
    const opened=await host.openDirectoryByPath(cmd.path);
    if(!opened){toast(tr('找不到该文件夹，可能已被移动或删除。'));return;}
    await openDirectory(new DesktopDirectoryHandle(host,opened.id,'',opened.name,opened.path));
    closeModal();break;
   }
   case 'open-zip':{
    if(host?.openZipAsDirectory){
     toast(tr('正在读取 ZIP 演出包…'));
     const extracted=await host.openZipAsDirectory();
     if(extracted)await openExtractedDesktopZip(extracted);
     break;
    }
    if(!host?.openZipFile)return;
    const picked=await host.openZipFile();
    if(picked)await openDesktopZipPayload(picked);
    break;
   }
   case 'open-zip-path':{
    if(!host?.extractZipByPath||!cmd.path)return;
    toast(tr('正在读取 ZIP 演出包…'));
    const extracted=await host.extractZipByPath(cmd.path);
    if(extracted)await openExtractedDesktopZip(extracted);
    break;
   }
   case 'open-zip-payload':
    await openDesktopZipPayload(cmd);break;
   case 'save':
    await saveWork();break;
   case 'save-folder':
    await saveFolder();break;
   case 'save-copy':
    await exportPackage(lib.shows);break;
   case 'export-cast':
    exportDialog();break;
   case 'reload':
    await reloadFolder();break;
   case 'reveal-folder':{
    const activeDir=appRootDir||rootDir;
    if(!activeDir?.desktopDirId||!host?.revealDirectory){toast(tr('尚未连接演出文件夹。'));return;}
    await host.revealDirectory(activeDir.desktopDirId);break;
   }
   case 'storage-manager':
    if(typeof StagebookStorage!=='undefined')await StagebookStorage.storageManagerDialog();
    break;
   case 'team-sync':
    if(typeof StagebookTeam!=='undefined')await StagebookTeam.teamSyncDialog();
    break;
   case 'lan-status':
    if(typeof StagebookTeam!=='undefined')StagebookTeam.onHostStatusEvent?.(cmd.status);
    break;
   case 'update-download-progress':
    if(typeof StagebookUpdater!=='undefined')StagebookUpdater.onDownloadProgress?.(cmd);
    break;
   case 'check-updates':
    if(typeof StagebookUpdater!=='undefined')await StagebookUpdater.checkForUpdates({manual:true});
    break;
   case 'open-app-storage':
    if(typeof StagebookStorage!=='undefined'){
     if(dirty&&!await confirmAction(tr('当前有未保存修改，切回应用储存会替换当前工作区。继续？')))return;
     await StagebookStorage.openManagedDesktopStorage();
    }
    break;
   case 'reveal-storage':
    if(host?.revealStorage)await host.revealStorage();
    break;
   case 'save-before-close':{
    if(rootDir){await saveFolder();}
    else if(typeof StagebookStorage!=='undefined'&&StagebookStorage.isDesktopManaged()){await StagebookStorage.saveToManagedStorage();}
    else{await exportPackage(lib.shows);}
    return {saved:!dirty};
   }
   case 'mode-edit':case 'mode-rehearse':case 'mode-sing':case 'mode-song-video':case 'mode-reminder':
   case 'appearance':case 'mode-guide':case 'faq':case 'edit-shortcuts':case 'help':case 'search':case 'versions':
    await action(cmd.type);break;
   }
  }catch(e){
   if(e?.name!=='AbortError')toast(e?.message||tr('操作失败'));
  }
 }
 function installDesktopBridge(){
  const host=desktopHost();if(!host)return false;
  if(typeof window!=='undefined'){
   window.showDirectoryPicker=async()=>{
    const picked=await host.pickDirectory();
    if(!picked)throw makeDOMError('AbortError','User cancelled directory picker');
    return new DesktopDirectoryHandle(host,picked.id,'',picked.name,picked.path);
   };
   document.documentElement?.setAttribute('data-desktop',host.platform||'desktop');
  }
  if(typeof host.onCommand==='function')host.onCommand(cmd=>{void handleDesktopCommand(cmd);});
  if(typeof queueMicrotask==='function')queueMicrotask(()=>{try{syncDesktopState();}catch{}});
  else setTimeout(()=>{try{syncDesktopState();}catch{}},0);
  return true;
 }
 globalThis.StagebookDesktopBridge={
  DesktopDirectoryHandle,DesktopFileHandle,
  bytesToBase64,base64ToBytes,
  directAssetURL,writeBlobChunked,
  syncDesktopState,recordDesktopRecent,desktopDownload,
  handleDesktopCommand,installDesktopBridge,
  isDirty:()=>Boolean(dirty),
  saveBeforeClose:()=>handleDesktopCommand({type:'save-before-close'})
 };
 installDesktopBridge();
})();
