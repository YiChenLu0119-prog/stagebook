/* Local document storage. Disk is written only by an explicit Save / Export. */
let appRootDir=null;
const encoder=new TextEncoder(),decoder=new TextDecoder();
const json=value=>JSON.stringify(value,null,2)+'\n';
function assetMimeType(path){const ext=path.split('.').at(-1).toLowerCase();return {mp3:'audio/mpeg',wav:'audio/wav',m4a:'audio/mp4',ogg:'audio/ogg',flac:'audio/flac',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp4:'video/mp4',webm:'video/webm',mov:'video/quicktime'}[ext]||'';}
function songMediaReferences(s,q){
 const refs=[];if(q.audio)refs.push({key:`shows/${s.id}/songs/${q.id}/${q.audio.file}`,label:q.title,kind:'audio'});
 if(q.stems&&typeof q.stems==='object'){
  for(const k of C.STEM_KINDS){
   const st=q.stems[k];
   if(st?.file)refs.push({key:`shows/${s.id}/songs/${q.id}/${st.file}`,label:q.title+' / '+(st.originalName||k),kind:'stem',stemKind:k});
  }
 }
 if(q.rehearsalVideo)refs.push({key:`shows/${s.id}/songs/${q.id}/${q.rehearsalVideo.file}`,label:q.title+' / '+q.rehearsalVideo.name,kind:'rehearsal-video',mimeType:q.rehearsalVideo.mimeType});
 for(const cue of q.cues)for(const a of cue.attachments||[])refs.push({key:`shows/${s.id}/songs/${q.id}/${a.file}`,label:q.title+' / '+cue.title+' / '+a.name,kind:'attachment',attachment:a});return refs;
}
function libraryMediaReferences(shows){return productionSnapshots(shows).flatMap(s=>s.songs.flatMap(q=>songMediaReferences(s,q)));}
function embedLibrary(data){
 const safe=json(data).replace(/</g,'\\u003c'),headEnd=appHTML.indexOf('</head>');
 if(headEnd<0)throw Error(tr('应用文件不完整，无法导出。'));
 // Search only the head: the body contains this exporter's own script literals.
 const head=(typeof StageI18n==='undefined'?appHTML.slice(0,headEnd):StageI18n.exportHTML(appHTML.slice(0,headEnd))).replace(/<script id="embedded-library"[^>]*>[\s\S]*?<\/script>/,'').replace(/<script id="embedded-audio"[^>]*>[\s\S]*?<\/script>/,'').replace(/<script id="embedded-media"[^>]*>[\s\S]*?<\/script>/,'').replace(/<script id="embedded-asset-index"[^>]*>[\s\S]*?<\/script>/,'');
 return head+`<script id="embedded-library" type="application/json">${safe}</script>`+appHTML.slice(headEnd);
}
function canonicalJsonFiles(shows){
 const focused=shows.find(s=>s.id===showId)||shows[0],workspace={showId:focused.id,songId:focused.songs.find(q=>q.id===songId)?.id||focused.songs[0].id},files=new Map();
 files.set('manifest.json',json({format:'stagebook-library',version:1,workspace,shows:shows.map(s=>({id:s.id,path:`shows/${s.id}/show.json`}))}));
 for(const s of shows){const copy=C.clone(s);copy.songs=s.songs.map(q=>({id:q.id,title:q.title,path:`songs/${q.id}/song.json`}));files.set(`shows/${s.id}/show.json`,json(copy));for(const q of s.songs)files.set(`shows/${s.id}/songs/${q.id}/song.json`,json(q));}
 return {files,workspace};
}
function textFiles(shows){
 const {files,workspace}=canonicalJsonFiles(shows);
 files.set('index.html',embedLibrary({version:1,shows,workspace}));files.set('走台本.html',files.get('index.html'));files.set('AI-GUIDE.md',PAYLOAD.guide);files.set('AGENTS.md',PAYLOAD.entry||'Read AI-GUIDE.md before editing.');files.set('schema.json',json(PAYLOAD.schema));files.set('validate.py',PAYLOAD.validator);files.set('使用说明.txt',PAYLOAD.readme);
 const source=$('#embedded-source');if(source?.textContent){const encoded=JSON.parse(source.textContent),name=encoded.name||'Stagebook-rehearsal-preview-source.zip';if(!/^[A-Za-z0-9][A-Za-z0-9._-]*-source\.zip$/.test(name))throw Error(tr('不安全的保存路径。'));files.set(name,new Blob([Uint8Array.from(atob(encoded.base64),c=>c.charCodeAt(0))],{type:'application/zip'}));}return files;
}
async function mediaBase64(file){
 const bytes=new Uint8Array(await file.arrayBuffer()),parts=[];
 for(let i=0;i<bytes.length;i+=32768)parts.push(String.fromCharCode(...bytes.subarray(i,i+32768)));
 return btoa(parts.join(''));
}
function mediaSidecar(key,mimeType,base64){
 return 'globalThis.StagebookLocalAssets=globalThis.StagebookLocalAssets||Object.create(null);globalThis.StagebookLocalAssets['+
  JSON.stringify(key).replace(/</g,'\\u003c')+']='+JSON.stringify({mimeType,base64})+';\n';
}
async function embedPackageAudio(files,assets=files,refs=[]){
 const linked=[...assets].reduce((sum,[key,file])=>sum+(typeof file!=='string'&&assetMimeType(key)?file.size||0:0),0)>8*1024*1024;
 const songVideos=new Map(refs.filter(ref=>ref.kind==='rehearsal-video').map(ref=>[ref.key,ref.mimeType]));
 const audio={},media={},index={};for(const [key,file]of assets){
  if(typeof file==='string')continue;const mime=songVideos.get(key)||assetMimeType(key);if(!mime)continue;
  if(songVideos.has(key)){
   const parts=[],chunkSize=4*1024*1024;
   for(let start=0;start<file.size;start+=chunkSize){
    const path=key+'.part-'+parts.length+'.stagebook.js';
    files.set(path,new Blob([mediaSidecar(key,mime,await mediaBase64(file.slice(start,start+chunkSize)))],{type:'text/javascript'}));
    parts.push(path);
   }
   index[key]={parts,mimeType:mime};continue;
  }
  const encoded=await mediaBase64(file);
  if(linked){const path=key+'.stagebook.js';index[key]={file:path,mimeType:mime};files.set(path,mediaSidecar(key,mime,encoded));}
  else if(mime==='audio/mpeg')audio[key]=encoded;else media[key]={type:mime,base64:encoded};
 }
 if(!Object.keys(audio).length&&!Object.keys(media).length&&!Object.keys(index).length)return;
 const html=files.get('index.html'),end=html.indexOf('</head>'),scripts=(Object.keys(index).length?`<script id="embedded-asset-index" type="application/json">${JSON.stringify(index).replace(/</g,'\\u003c')}</script>`:'')+(Object.keys(audio).length?`<script id="embedded-audio" type="application/json">${JSON.stringify(audio).replace(/</g,'\\u003c')}</script>`:'')+(Object.keys(media).length?`<script id="embedded-media" type="application/json">${JSON.stringify(media).replace(/</g,'\\u003c')}</script>`:''),entry=html.slice(0,end)+scripts+html.slice(end);
 files.set('index.html',entry);files.set('走台本.html',entry);
}
function dataPackageFiles(files){
 const out=new Map(),technical=new Set(['AI-GUIDE.md','AGENTS.md','schema.json','validate.py','Stagebook-rehearsal-preview-source.zip']);
 for(const [path,value]of files){if(path==='index.html'||path==='走台本.html'||path==='使用说明.txt')continue;out.set(technical.has(path)||/^[^/]+-source\.zip$/.test(path)?'技术资料/'+path:path,value);}return out;
}
function neatPackageFiles(files){
 const html=files.get('走台本.html')||files.get('index.html'),headEnd=html.indexOf('</head>');
 const entry=html.slice(0,headEnd).replace('<script id="embedded-library"','<script id="embedded-library" data-library-root="演出资料/"')+html.slice(headEnd);
 const out=new Map([[typeof StageI18n!=='undefined'&&StageI18n.language==='en'?'Stagebook.html':'走台本.html',entry]]);
 for(const [path,value]of dataPackageFiles(files))out.set('演出资料/'+path,value);return out;
}
function packageRootMap(map){
 if(map.has('manifest.json'))return map;
 const manifests=[...map.keys()].filter(p=>p.endsWith('/manifest.json')&&!p.split('/').includes('backups'));
 if(manifests.length!==1)throw Error(tr('未找到唯一的演出资料。请选择完整演出文件夹，或其中的「演出资料」文件夹。'));
 const prefix=manifests[0].slice(0,-'manifest.json'.length);return new Map([...map].filter(([path])=>path.startsWith(prefix)).map(([path,value])=>[path.slice(prefix.length),value]));
}
async function openDialog(){
 modal(tr('打开演出文件'),ui`<p>选择完整的演出文件夹，或导入 ZIP 演出包。新版文件夹里有「走台本.html」和「演出资料」；旧版文件夹也可用。</p><div class="stack"><button id="pickDirectory" class="gold">打开可直接编辑保存的文件夹</button><button id="importFolder">导入文件夹（只读来源，编辑后另存）</button><button id="importZip">导入 ZIP 演出包</button></div><p class="footer-note">Mac 推荐使用支持文件夹读写的 Chrome / Edge。Safari 等不支持直接写回的浏览器可导入后导出 ZIP。应用没有网络请求、登录或在线依赖。</p>`);
 $('#pickDirectory').onclick=async()=>{if(!window.showDirectoryPicker)return toast(tr('当前浏览器不支持直接文件夹读写，请用导入／导出方式或 Chrome / Edge。'));if(dirty&&!await confirmAction(tr('当前有未保存修改，打开其他文件夹会替换工作区。继续？')))return;try{const dir=await showDirectoryPicker({mode:'readwrite'});await openDirectory(dir);closeModal();}catch(e){if(e.name!=='AbortError')toast(e.message);}};
 $('#importFolder').onclick=()=>$('#folderInput').click();$('#importZip').onclick=()=>$('#zipInput').click();
}
async function walkDirectory(dir,prefix='',map=new Map()){
 for await(const [name,entry]of dir.entries()){if(name.startsWith('.')||name==='backups')continue;const path=prefix+name;if(entry.kind==='directory')await walkDirectory(entry,path+'/',map);else map.set(path,entry);}return map;
}
async function parsePackage(map){
 map=packageRootMap(map);const strings=new Map(),batchCache=new Map();
 const desktopHost=globalThis.StagebookDesktop||null;
 async function preloadDesktopBatch(paths){
  if(!desktopHost?.readTextBatch||!paths.length)return;
  const byDir=new Map();
  for(const p of paths){
   const handle=map.get(p);
   if(handle?.desktopDirId&&handle?.desktopRelPath){
    let bucket=byDir.get(handle.desktopDirId);
    if(!bucket){bucket=[];byDir.set(handle.desktopDirId,bucket);}
    bucket.push({path:p,relPath:handle.desktopRelPath});
   }
  }
  for(const [dirId,items]of byDir){
   try{
    const res=await desktopHost.readTextBatch(dirId,items.map(i=>i.relPath));
    const got=res?.files||{};
    for(const item of items){
     if(typeof got[item.relPath]==='string')batchCache.set(item.path,got[item.relPath]);
    }
   }catch{}
  }
 }
 async function read(path){
  if(!C.safePath(path))throw Error(tr('不安全的文件路径：')+path);
  let text=batchCache.get(path);
  if(text===undefined){
   const v=map.get(path);if(!v)throw Error(tr('找不到文件：')+path);
   const f=v.getFile?await v.getFile():v;
   text=typeof f==='string'?f:await f.text();
  }
  strings.set(path,text);
  try{return JSON.parse(text);}catch{throw Error(path+tr('：JSON 无法解析。'));}
 }
 await preloadDesktopBatch(['manifest.json']);
 const manifest=await read('manifest.json');if(manifest.version!==1||manifest.format!=='stagebook-library'||!Array.isArray(manifest.shows))throw Error(tr('不支持的演出文件版本。'));
 await preloadDesktopBatch(manifest.shows.map(e=>e?.path).filter(p=>C.safePath(p)));
 const rawShows=[];
 const songBatchPaths=[];
 for(const entry of manifest.shows){
  const s=await read(entry.path);
  if(s.id!==entry.id)throw Error(tr('演出 ID 与 manifest 不一致。'));
  const base=entry.path.slice(0,entry.path.lastIndexOf('/')+1);
  for(const q of s.songs||[]){if(!C.safePath(q.path))throw Error(tr('曲目路径无效。'));songBatchPaths.push(base+q.path);}
  rawShows.push({s,base});
 }
 await preloadDesktopBatch(songBatchPaths);
 const next={version:1,shows:[]};
 for(const {s,base}of rawShows){
  const songs=[];
  for(const q of s.songs)songs.push(await read(base+q.path));
  s.songs=songs;next.shows.push(s);
 }
 if(!next.shows.length||next.shows.some(s=>!s.songs.length))throw Error(tr('每个演出库需要演出，每场演出至少保留一首曲目。'));if(manifest.workspace&&next.shows.some(s=>s.id===manifest.workspace.showId&&s.songs.some(q=>q.id===manifest.workspace.songId)))next.workspace={showId:manifest.workspace.showId,songId:manifest.workspace.songId};C.checkStructure(next);return{library:next,snapshots:strings,resources:map};
}
async function openDirectory(dir){
 let dataDir=dir,parent=null;if(await diskText(dir,'manifest.json')===null){try{dataDir=await dir.getDirectoryHandle('演出资料');parent=dir;}catch{throw Error(tr('请选择包含「走台本.html」和「演出资料」的完整文件夹。'));}}
 const parsed=await parsePackage(await walkDirectory(dataDir));saveSongVisit();pause();resetTransportLoop();snapshot();lib=parsed.library;restorePackageFocus(lib);rootDir=dataDir;appRootDir=parent;resources=parsed.resources;pendingAssets=new Map();diskSnapshots=parsed.snapshots;repairSelection();beginSongVisit();clean();renderAll();if(typeof StagebookDesktopBridge!=='undefined'){StagebookDesktopBridge.recordDesktopRecent();StagebookDesktopBridge.syncDesktopState();}await loadAudio();if(lib!==parsed.library)return;renderAll();toast(tr('已打开 ')+dir.name+' · '+lib.shows.length+tr(' 场演出'));
}
async function importMap(map){if(dirty&&!await confirmAction(tr('导入将替换当前工作区。继续？')))return;const parsed=await parsePackage(map);saveSongVisit();pause();resetTransportLoop();snapshot();lib=parsed.library;restorePackageFocus(lib);resources=parsed.resources;rootDir=null;appRootDir=null;const mediaKeys=new Set(libraryMediaReferences(lib.shows).map(r=>r.key));pendingAssets=new Map([...resources].filter(([key,file])=>mediaKeys.has(key)&&typeof file?.arrayBuffer==='function'));diskSnapshots=new Map();repairSelection();beginSongVisit();changed();renderAll();closeModal();await loadAudio();if(lib!==parsed.library)return;renderAll();toast(tr('演出已导入；可以选择文件夹保存，或导出新演出包。'));}
$('#folderInput').onchange=async e=>{try{const map=new Map();for(const f of e.target.files){const path=f.webkitRelativePath.split('/').slice(1).join('/');if(C.safePath(path))map.set(path,f);}await importMap(map);}catch(error){toast(error.message);}e.target.value='';};
async function diskText(dir,path){
 if(dir?.desktopDirId&&globalThis.StagebookDesktop?.readTextBatch){
  const rel=dir.desktopRelPath?dir.desktopRelPath+'/'+path:path;
  try{
   const res=await globalThis.StagebookDesktop.readTextBatch(dir.desktopDirId,[rel]);
   return Object.prototype.hasOwnProperty.call(res?.files||{},rel)?res.files[rel]:null;
  }catch{return null;}
 }
 try{const parts=path.split('/');let d=dir;for(const n of parts.slice(0,-1))d=await d.getDirectoryHandle(n);return await(await(await d.getFileHandle(parts.at(-1))).getFile()).text();}catch(e){if(e.name==='NotFoundError')return null;throw e;}
}
async function writeDisk(dir,path,value){if(!C.safePath(path))throw Error(tr('不安全的保存路径。'));const parts=path.split('/');let d=dir;for(const n of parts.slice(0,-1))d=await d.getDirectoryHandle(n,{create:true});const handle=await d.getFileHandle(parts.at(-1),{create:true});const writer=await handle.createWritable();try{await writer.write(value);await writer.close();}catch(e){try{await writer.abort();}catch{}throw e;}}
// Choose a file destination only when no writable folder is connected.
async function saveWork(){
 if(rootDir){await saveFolder();return;}
 if(typeof StagebookStorage!=='undefined'&&StagebookStorage.isBrowserStorageActive()){await StagebookStorage.saveToManagedStorage();return;}
 modal(tr('保存走台'),ui`<p>保存到应用内置储存库，或下载整个演出库 ZIP。只发当前演出，请用「发给演员」。</p><div class="stack"><button id="saveAppStorage" class="gold">保存到应用储存</button><button id="downloadWork">下载演出包</button><button id="connectSaveFolder" ${!window.showDirectoryPicker?'disabled':''}>保存到文件夹…</button></div><p class="footer-note">应用储存会在下次打开时自动恢复；正式归档和发给团队，可随时导出 ZIP 演出包。</p>`);
 $('#saveAppStorage').onclick=async()=>{closeModal();try{await StagebookStorage.saveToManagedStorage();}catch(e){toast(e.message);}};
 $('#downloadWork').onclick=()=>exportPackage(lib.shows);
 $('#connectSaveFolder').onclick=async()=>{closeModal();try{await saveFolder();}catch(e){toast(e.message);}};
}
let folderSaving=false;
async function saveFolder(options={}){
 if(folderSaving)return;
 if(!window.showDirectoryPicker){exportDialog();toast(tr('此浏览器采用导出演出包保存。'));return;}
 folderSaving=true;const revision=editVersion,savedLibrary=C.clone(lib),savedAssets=new Map(pendingAssets);let dir=rootDir,parent=appRootDir;try{if(!dir){const picked=await showDirectoryPicker({mode:'readwrite'});if(await diskText(picked,'manifest.json')!==null){dir=picked;parent=null;}else{parent=picked;dir=await picked.getDirectoryHandle('演出资料',{create:true});}}else if(await dir.queryPermission({mode:'readwrite'})!=='granted'&&await dir.requestPermission({mode:'readwrite'})!=='granted')return;
  const same=dir===rootDir;
  const desktopHost=globalThis.StagebookDesktop||null;
  const dirId=dir?.desktopDirId||null;
  const dirRelPrefix=dir?.desktopRelPath?dir.desktopRelPath+'/':'';
  const isManagedAppDir=Boolean(typeof StagebookStorage!=='undefined'&&StagebookStorage.isDesktopManaged?.()&&StagebookStorage.isConnectedToManagedStorage?.()&&same&&!parent&&!options.portable&&dirId);
  const oldManifest=same&&diskSnapshots.has('manifest.json')?diskSnapshots.get('manifest.json'):await diskText(dir,'manifest.json');
  if(!same&&oldManifest&&!await confirmAction(tr('这个文件夹已有演出库。保存当前工作区将更新它的 manifest；旧数据会先备份。继续？')))return;
  if(same&&diskSnapshots.size){
   if(dirId&&desktopHost?.readTextBatch){
    const snapPaths=[...diskSnapshots.keys()];
    const batch=await desktopHost.readTextBatch(dirId,snapPaths.map(p=>dirRelPrefix+p));
    const latestFiles=batch?.files||{};
    for(const [path,before]of diskSnapshots){
     const rel=dirRelPrefix+path;
     const latest=Object.prototype.hasOwnProperty.call(latestFiles,rel)?latestFiles[rel]:null;
     if(latest!==before){toast(tr('文件已被外部修改。请先“重新加载”，或导出当前版本为另一份演出包。'));return;}
    }
   }else{
    for(const [path,before]of diskSnapshots){const latest=await diskText(dir,path);if(latest!==before){toast(tr('文件已被外部修改。请先“重新加载”，或导出当前版本为另一份演出包。'));return;}}
   }
  }
  const mediaRefs=libraryMediaReferences(savedLibrary.shows),missing=[];
  if(isManagedAppDir){
   // High-speed incremental Managed App Storage path:
   // - Zero base64 .stagebook.js sidecar bloat, zero duplicate HTML writes
   // - Zero re-reads of unchanged audio/video files
   // - Dirty-only atomic JSON batch writes + CAS hardlink deduplication for media
   const {files:jsonFiles}=canonicalJsonFiles(savedLibrary.shows);
   const assetsToWrite=[];
   for(const ref of mediaRefs){
    const key=ref.key;
    if(pendingAssets.has(key)){
     assetsToWrite.push({key,source:pendingAssets.get(key),label:ref.label});
    }else if(resources.has(key)){
     continue;
    }else{
     const f=await resourceFile(key);
     if(f)assetsToWrite.push({key,source:f,label:ref.label});
     else missing.push(ref.label);
    }
   }
   if(missing.length&&!options.silent&&!await confirmAction(tr('这些媒体文件未连接：')+missing.join('、')+tr('。仍保存走台和歌词，保留文件引用？')))return;
   const changedJson=[...jsonFiles].filter(([p,txt])=>diskSnapshots.get(p)!==txt);
   if(oldManifest&&!options.skipBackup&&changedJson.length){
    const stamp=new Date().toISOString().replace(/[:.]/g,'-');
    const backupEntries=[];
    for(const [p]of changedJson){
     const prevText=diskSnapshots.get(p);
     if(typeof prevText==='string')backupEntries.push({relPath:dirRelPrefix+`backups/${stamp}/${p}`,text:prevText});
    }
    if(backupEntries.length&&!backupEntries.some(e=>e.relPath.endsWith('/manifest.json'))&&typeof diskSnapshots.get('manifest.json')==='string'){
     backupEntries.push({relPath:dirRelPrefix+`backups/${stamp}/manifest.json`,text:diskSnapshots.get('manifest.json')});
    }
    if(backupEntries.length){
     if(desktopHost?.writeTextBatch)await desktopHost.writeTextBatch(dirId,backupEntries);
     else for(const b of backupEntries)await writeDisk(dir,b.relPath.slice(dirRelPrefix.length),b.text);
    }
   }
   const nextResources=new Map(resources);
   for(const item of assetsToWrite){
    const relTarget=dirRelPrefix+item.key;
    if(item.source?.desktopDirId&&item.source?.desktopRelPath&&desktopHost?.copyAssetBetweenDirs){
     await desktopHost.copyAssetBetweenDirs(item.source.desktopDirId,item.source.desktopRelPath,dirId,relTarget,{deduplicate:true});
    }else{
     const blob=item.source?.getFile?await item.source.getFile():item.source;
     if(!blob){missing.push(item.label);continue;}
     if(typeof StagebookDesktopBridge!=='undefined'&&StagebookDesktopBridge.writeBlobChunked){
      await StagebookDesktopBridge.writeBlobChunked(dirId,relTarget,blob,{deduplicate:true});
     }else{
      await writeDisk(dir,item.key,blob);
     }
    }
    if(typeof StagebookDesktopBridge!=='undefined'){
     nextResources.set(item.key,new StagebookDesktopBridge.DesktopFileHandle(desktopHost,dirId,relTarget,item.key.split('/').at(-1)||'asset'));
    }
   }
   const nonManifestChanged=changedJson.filter(([p])=>p!=='manifest.json').map(([p,text])=>({relPath:dirRelPrefix+p,text}));
   const manifestChanged=changedJson.find(([p])=>p==='manifest.json');
   if(nonManifestChanged.length){
    if(desktopHost?.writeTextBatch)await desktopHost.writeTextBatch(dirId,nonManifestChanged);
    else for(const entry of nonManifestChanged)await writeDisk(dir,entry.relPath.slice(dirRelPrefix.length),entry.text);
   }
   if(manifestChanged){
    if(desktopHost?.writeTextBatch)await desktopHost.writeTextBatch(dirId,[{relPath:dirRelPrefix+'manifest.json',text:manifestChanged[1]}]);
    else await writeDisk(dir,'manifest.json',manifestChanged[1]);
   }
   if(typeof StagebookDesktopBridge!=='undefined'){
    for(const [p]of jsonFiles){
     if(!nextResources.has(p))nextResources.set(p,new StagebookDesktopBridge.DesktopFileHandle(desktopHost,dirId,dirRelPrefix+p,p.split('/').at(-1)||p));
    }
   }
   rootDir=dir;appRootDir=null;diskSnapshots=jsonFiles;resources=nextResources;
   for(const [key,file]of savedAssets)if(pendingAssets.get(key)===file)pendingAssets.delete(key);
   if(!missing.length&&revision===editVersion){clean();if(options.auto)$('#saveState').textContent=tr('已自动保存');}
   renderAll();
   if(typeof StagebookDesktopBridge!=='undefined'){StagebookDesktopBridge.recordDesktopRecent();StagebookDesktopBridge.syncDesktopState();}
   if(typeof StagebookTeam!=='undefined')void StagebookTeam.notifyLocalSaved?.();
   if(!options.silent||missing.length)toast(missing.length?tr('走台已保存，但缺少媒体文件。补齐后请重新保存。'):revision===editVersion?tr('已保存到 ')+dir.name:tr('文件已保存；保存期间的新修改仍需保存。'));
   return;
  }
  const canonical=textFiles(savedLibrary.shows),files=parent?dataPackageFiles(canonical):canonical,audioFiles=new Map();
  for(const ref of mediaRefs){const key=ref.key,f=await resourceFile(key);if(f){audioFiles.set(key,f);if(!same||pendingAssets.has(key)||!resources.has(key))files.set(key,f);}else if(!same||!resources.has(key))missing.push(ref.label);}
  if(missing.length&&!options.silent&&!await confirmAction(tr('这些媒体文件未连接：')+missing.join('、')+tr('。仍保存走台和歌词，保留文件引用？')))return;
  await embedPackageAudio(canonical,audioFiles,mediaRefs);
  if(parent)for(const [path,value]of canonical)if(path.endsWith('.stagebook.js'))files.set(path,value);
  if(oldManifest&&!options.skipBackup){const stamp=new Date().toISOString().replace(/[:.]/g,'-');const existing=await walkDirectory(dir);for(const [path,h]of existing)if(path.endsWith('.json')&&!path.startsWith('backups/'))await writeDisk(dir,`backups/${stamp}/${path}`,await(await h.getFile()).text());}
  for(const [path,value]of files)if(typeof value!=='string')await writeDisk(dir,path,value);
  for(const [path,value]of files)if(typeof value==='string'&&path!=='manifest.json'){if(same&&path.endsWith('.json')&&diskSnapshots.get(path)===value)continue;await writeDisk(dir,path,value);}
  if(parent){const entries=neatPackageFiles(canonical),html=entries.get('Stagebook.html')||entries.get('走台本.html'),name=await diskText(parent,'走台本.html')!==null?'走台本.html':entries.has('Stagebook.html')?'Stagebook.html':'走台本.html';await writeDisk(parent,name,html);}await writeDisk(dir,'manifest.json',files.get('manifest.json'));
  rootDir=dir;appRootDir=parent;diskSnapshots=new Map([...files].filter(([k,v])=>k.endsWith('.json')&&typeof v==='string'&&!k.endsWith('schema.json')));resources=await walkDirectory(dir);for(const [key,file]of savedAssets)if(pendingAssets.get(key)===file)pendingAssets.delete(key);if(!missing.length&&revision===editVersion){clean();if(options.auto)$('#saveState').textContent=tr('已自动保存');}renderAll();if(typeof StagebookDesktopBridge!=='undefined'){StagebookDesktopBridge.recordDesktopRecent();StagebookDesktopBridge.syncDesktopState();}if(typeof StagebookTeam!=='undefined')void StagebookTeam.notifyLocalSaved?.();if(!options.silent||missing.length)toast(missing.length?tr('走台已保存，但缺少媒体文件。补齐后请重新保存。'):revision===editVersion?tr('已保存到 ')+dir.name:tr('文件已保存；保存期间的新修改仍需保存。'));
 }catch(e){if(e.name==='AbortError')toast(tr('未选择文件夹；仍可下载演出包保存。'));else throw e;}finally{folderSaving=false;}
}
async function reloadFolder(){
 if(!rootDir){toast(tr('尚未连接演出文件夹，请先打开文件夹；导入 ZIP 的工作区可重新导入新 ZIP。'));return;}
 if(dirty&&!await confirmAction(tr('当前有未保存修改。重新加载将以磁盘文件替换工作区；可通过撤销恢复当前内容。继续？')))return;
 const map=await walkDirectory(rootDir),parsed=await parsePackage(map);pause();snapshot();const oldShow=showId,oldSong=songId;lib=parsed.library;resources=parsed.resources;pendingAssets.clear();diskSnapshots=parsed.snapshots;showId=oldShow;songId=oldSong;repairSelection();clean();renderAll();await loadAudio();if(lib!==parsed.library)return;renderAll();toast(tr('已重新读取文件；结构问题会阻止加载，走台问题会标红并保留。'));
}
function exportDialog(){
 const date=new Date(),stamp=[date.getFullYear(),String(date.getMonth()+1).padStart(2,'0'),String(date.getDate()).padStart(2,'0')].join('-');
 modal(tr('发给演员'),ui`<p>下载当前演出，包含走台、歌词和已连接的音乐。解压后直接打开 HTML。</p><details class="advanced-details"><summary>版次与改动摘要（可选）</summary><label class="field"><span>资料版名</span><input id="shareLabel" aria-label="资料版名" maxlength="120" value="${esc(tr('排练稿')+' '+stamp)}"></label><label class="field"><span>本版改动摘要</span><textarea id="shareSummary" aria-label="本版改动摘要" maxlength="6000" placeholder="例如：第二段入场改从右后口；结尾队形已调整。"></textarea></label></details><button id="exportShow" class="gold full">下载「${esc(show().title)}」</button><button id="exportShowArchive" class="full">导出轻量归档包（不膨胀，适合大剧目 / App 互传）</button><p class="footer-note">分享包只含当前版本。历史记录留在你的保存文件中；若需回溯，可在“更多”中打开版本记录。</p><button data-action="video-export" class="full">导出排练视频</button>`);
 $('#exportShow').onclick=()=>exportPackage([show()],{handoff:{label:$('#shareLabel').value,summary:$('#shareSummary').value},includeVersions:false});
 $('#exportShowArchive').onclick=()=>exportPackage([show()],{handoff:{label:$('#shareLabel').value,summary:$('#shareSummary').value},includeVersions:false,archiveMode:'archive'});
}
function productionSnapshots(shows){return shows.flatMap(s=>[s,...(s.versions||[]).map(v=>v.snapshot)]);}

async function download(blob,name){if(typeof StagebookDesktopBridge!=='undefined'&&await StagebookDesktopBridge.desktopDownload(blob,name))return;const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);}
const crcTable=(()=>{const table=new Uint32Array(256);for(let i=0;i<256;i++){let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[i]=c>>>0;}return table;})();
async function zipCrc32(blob){
 let crc=0xffffffff;
 const reader=blob.stream().getReader();
 for(let part=await reader.read();!part.done;part=await reader.read()){
  for(const byte of part.value)crc=crcTable[(crc^byte)&255]^(crc>>>8);
 }
 return (crc^0xffffffff)>>>0;
}
async function makeZip(files){
 const chunks=[],central=[];let offset=0,sizeTotal=0;
 if(files.size>10000)throw Error(tr('ZIP 文件数量过多。'));
 for(const [path,value] of files){
  const name=encoder.encode(path),blob=typeof value==='string'?new Blob([encoder.encode(value)]):value;
  sizeTotal+=blob.size;
  if(sizeTotal>2*1024**3)throw Error(tr('ZIP 解压后超过 2GB，请使用文件夹方式。'));
  const crc=await zipCrc32(blob),header=new Uint8Array(30),v=new DataView(header.buffer);
  v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);
  v.setUint32(14,crc,true);v.setUint32(18,blob.size,true);v.setUint32(22,blob.size,true);v.setUint16(26,name.length,true);
  chunks.push(header,name,blob);
  const dir=new Uint8Array(46),d=new DataView(dir.buffer);
  d.setUint32(0,0x02014b50,true);d.setUint16(4,20,true);d.setUint16(6,20,true);d.setUint16(8,0x800,true);
  d.setUint32(16,crc,true);d.setUint32(20,blob.size,true);d.setUint32(24,blob.size,true);d.setUint16(28,name.length,true);d.setUint32(42,offset,true);
  central.push(dir,name);offset+=header.length+name.length+blob.size;
 }
 const size=central.reduce((n,b)=>n+b.length,0),end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,files.size,true);e.setUint16(10,files.size,true);e.setUint32(12,size,true);e.setUint32(16,offset,true);return new Blob([...chunks,...central,end],{type:'application/zip'});
}
async function readZip(file){
 const tailOffset=Math.max(0,file.size-65557),tail=new DataView(await file.slice(tailOffset).arrayBuffer());
 let end=tail.byteLength-22;
 while(end>=0&&(tail.getUint32(end,true)!==0x06054b50||end+22+tail.getUint16(end+20,true)!==tail.byteLength))end--;
 if(end<0)throw Error(tr('找不到 ZIP 目录。'));
 const count=tail.getUint16(end+10,true),directorySize=tail.getUint32(end+12,true),directoryStart=tail.getUint32(end+16,true);
 if(count>10000)throw Error(tr('ZIP 文件数量过多。'));
 if(directoryStart+directorySize>tailOffset+end)throw Error(tr('ZIP 目录损坏。'));
 const bytes=new Uint8Array(await file.slice(directoryStart,directoryStart+directorySize).arrayBuffer()),v=new DataView(bytes.buffer);
 let pos=0,sizeTotal=0;const map=new Map();
 for(let n=0;n<count;n++){
  if(pos+46>bytes.length||v.getUint32(pos,true)!==0x02014b50)throw Error(tr('ZIP 目录损坏。'));
  const method=v.getUint16(pos+10,true),compressed=v.getUint32(pos+20,true),expected=v.getUint32(pos+24,true);
  const nameLen=v.getUint16(pos+28,true),extra=v.getUint16(pos+30,true),comment=v.getUint16(pos+32,true),offset=v.getUint32(pos+42,true);
  const nameStart=pos+46;pos=nameStart+nameLen+extra+comment;
  if(pos>bytes.length)throw Error(tr('ZIP 目录损坏。'));
  const path=decoder.decode(bytes.subarray(nameStart,nameStart+nameLen));
  if(path.endsWith('/'))continue;
  if(!C.safePath(path))throw Error(tr('ZIP 包含无效路径。'));
  sizeTotal+=expected;if(sizeTotal>2*1024**3)throw Error(tr('ZIP 解压后超过 2GB，请使用文件夹方式。'));
  if(offset+30>directoryStart)throw Error(tr('ZIP 目录损坏。'));
  const header=new DataView(await file.slice(offset,offset+30).arrayBuffer());
  if(header.getUint32(0,true)!==0x04034b50)throw Error(tr('ZIP 目录损坏。'));
  const start=offset+30+header.getUint16(26,true)+header.getUint16(28,true);
  if(start+compressed>directoryStart)throw Error(tr('ZIP 目录损坏。'));
  let blob=file.slice(start,start+compressed,assetMimeType(path));
  if(method===8){
   if(!globalThis.DecompressionStream)throw Error(tr('浏览器不支持此压缩包，请先手动解压，再导入文件夹。'));
   blob=await new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
   if(assetMimeType(path))blob=new Blob([blob],{type:assetMimeType(path)});
  }else if(method!==0)throw Error(tr('此 ZIP 压缩方式不受支持。'));
  if(blob.size!==expected)throw Error(tr('ZIP 文件长度校验失败。'));
  map.set(path,blob);
 }
 if(!map.has('manifest.json')){const candidates=[...map.keys()].filter(p=>p.endsWith('/manifest.json'));if(candidates.length===1){const prefix=candidates[0].slice(0,-'manifest.json'.length),clean=new Map();for(const [k,val]of map)if(k.startsWith(prefix))clean.set(k.slice(prefix.length),val);return clean;}}return map;
}
let exporting=false;
async function tryNativeStreamingExport(snapshotShows,mediaRefs,filename,options={}){
 const host=globalThis.StagebookDesktop||null;
 if(!host?.exportNativeZip||options.forceBlob)return null;
 // Ensure every media ref can be streamed from disk without touching JS RAM
 const resolved=new Map(),missing=[];
 let totalMediaBytes=0;
 for(const ref of mediaRefs){
  if(resolved.has(ref.key))continue;
  if(pendingAssets.has(ref.key)){
   const pending=pendingAssets.get(ref.key);
   if(pending?.desktopDirId&&pending?.desktopRelPath){
    const sz=host.statFileSize?await host.statFileSize(pending.desktopDirId,pending.desktopRelPath):0;
    resolved.set(ref.key,{dirId:pending.desktopDirId,relPath:pending.desktopRelPath,size:Number(sz)||0,ref});
    totalMediaBytes+=Number(sz)||0;
    continue;
   }
   // Has in-memory unsaved blob: fall back to JS makeZip only if small, or let user save first
   return null;
  }
  const handle=resources.get(ref.key);
  if(handle?.desktopDirId&&handle?.desktopRelPath){
   const sz=host.statFileSize?await host.statFileSize(handle.desktopDirId,handle.desktopRelPath):0;
   resolved.set(ref.key,{dirId:handle.desktopDirId,relPath:handle.desktopRelPath,size:Number(sz)||0,ref});
   totalMediaBytes+=Number(sz)||0;
  }else{
   missing.push(ref.label);
  }
 }
 if(missing.length&&!await confirmAction(tr('以下媒体文件缺失：')+missing.join('、')+tr('。仍要下载不含这些文件的走台数据包吗？')))return {cancelled:true};
 toast(tr('正在高速流式打包，请稍候…'));
 const files=textFiles(snapshotShows);
 const diskEntries=[];
 const archiveOnly=options.archiveMode==='archive';
 const songVideos=new Map(mediaRefs.filter(r=>r.kind==='rehearsal-video').map(r=>[r.key,r.mimeType]));
 const index={},inlineAudio={},inlineMedia={};
 const useLinked=totalMediaBytes>8*1024*1024;
 const chunkSize=4*1024*1024;

 for(const [key,info]of resolved){
  diskEntries.push({arcPath:'演出资料/'+key,dirId:info.dirId,relPath:info.relPath});
  if(archiveOnly)continue;
  const mime=songVideos.get(key)||assetMimeType(key);
  if(!mime)continue;
  if(songVideos.has(key)){
   const parts=[];
   for(let start=0;start<info.size;start+=chunkSize){
    const partPath=key+'.part-'+parts.length+'.stagebook.js';
    diskEntries.push({arcPath:'演出资料/'+partPath,dirId:info.dirId,relPath:info.relPath,sidecarKey:key,mimeType:mime,chunkStart:start,chunkLength:Math.min(chunkSize,info.size-start)});
    parts.push(partPath);
   }
   index[key]={parts,mimeType:mime};
  }else if(useLinked){
   const sidecarPath=key+'.stagebook.js';
   diskEntries.push({arcPath:'演出资料/'+sidecarPath,dirId:info.dirId,relPath:info.relPath,sidecarKey:key,mimeType:mime});
   index[key]={file:sidecarPath,mimeType:mime};
  }else{
   const f=await resourceFile(key);
   if(f){
    const encoded=await mediaBase64(f);
    if(mime==='audio/mpeg')inlineAudio[key]=encoded;
    else inlineMedia[key]={type:mime,base64:encoded};
   }
  }
 }
 if(!archiveOnly&&(Object.keys(index).length||Object.keys(inlineAudio).length||Object.keys(inlineMedia).length)){
  const html=files.get('index.html'),end=html.indexOf('</head>');
  const scripts=(Object.keys(index).length?`<script id="embedded-asset-index" type="application/json">${JSON.stringify(index).replace(/</g,'\\u003c')}</script>`:'')+(Object.keys(inlineAudio).length?`<script id="embedded-audio" type="application/json">${JSON.stringify(inlineAudio).replace(/</g,'\\u003c')}</script>`:'')+(Object.keys(inlineMedia).length?`<script id="embedded-media" type="application/json">${JSON.stringify(inlineMedia).replace(/</g,'\\u003c')}</script>`:'');
  const entry=html.slice(0,end)+scripts+html.slice(end);
  files.set('index.html',entry);files.set('走台本.html',entry);
 }
 const neat=neatPackageFiles(files);
 const textEntries=[];
 for(const [arcPath,val]of neat){
  if(typeof val==='string')textEntries.push({arcPath,text:val});
 }
 const res=await host.exportNativeZip({suggestedName:filename,textEntries,diskEntries});
 if(res?.cancelled)return {cancelled:true};
 return {saved:true,missing};
}
async function exportPackage(shows,options={}){
 if(exporting)return;exporting=true;
 const revision=editVersion,complete=!options.handoff&&!options.archivedEdition&&shows.length===lib.shows.length&&shows.every(s=>lib.shows.some(x=>JSON.stringify(x)===JSON.stringify(s))),snapshotShows=C.clone(shows);
 if(options.includeVersions===false)for(const s of snapshotShows)delete s.versions;
 if(options.handoff)for(const s of snapshotShows){const h=options.handoff;s.handoff={id:C.id('share'),label:String(h.label||tr('排练稿')).trim()||tr('排练稿'),summary:String(h.summary||''),createdAt:new Date().toISOString(),fingerprint:C.showFingerprint(s)};}
 if(options.archivedEdition)for(const s of snapshotShows){const v=options.archivedEdition;s.handoff={id:v.id,label:v.label||tr('未命名版本'),summary:v.summary,createdAt:v.createdAt,fingerprint:C.showFingerprint(s)};}
 try{
  const mediaRefs=libraryMediaReferences(snapshotShows);
  const label=options.handoff||options.archivedEdition?'-'+snapshotShows[0].handoff.label+'-'+snapshotShows[0].handoff.id.slice(-6):'';
  const suffix=options.archiveMode==='archive'?'-archive':'';
  const filename=((shows.length===1?shows[0].title:tr('走台演出库'))+label+suffix).replace(/[\\/:*?"<>|]/g,'-')+'.zip';
  const nativeRes=await tryNativeStreamingExport(snapshotShows,mediaRefs,filename,options);
  if(nativeRes?.cancelled)return;
  let missing=nativeRes?.missing||[];
  if(!nativeRes){
   const files=textFiles(snapshotShows);missing=[];
   for(const ref of mediaRefs){const f=await resourceFile(ref.key);if(f)files.set(ref.key,f);else missing.push(ref.label);}
   if(missing.length&&!await confirmAction(tr('以下媒体文件缺失：')+missing.join('、')+tr('。仍要下载不含这些文件的走台数据包吗？')))return;
   toast(tr('正在打包，请稍候…'));
   if(options.archiveMode!=='archive')await embedPackageAudio(files,files,mediaRefs);
   const blob=await makeZip(neatPackageFiles(files));
   await download(blob,filename);
  }
  closeModal();if(options.handoff){snapshot(true);for(const shared of snapshotShows){const live=lib.shows.find(s=>s.id===shared.id);if(live)live.handoff=C.clone(shared.handoff);}changed();renderAll();}if(complete&&!missing.length&&!rootDir&&revision===editVersion)clean();toast(missing.length?tr('已下载走台数据，但缺少媒体文件。补齐后请重新保存。'):options.archiveMode==='archive'?tr('轻量归档包已导出，体积更小且完整保留所有走台与素材。'):options.handoff?tr('分享包已下载，资料版次已记录。'):revision===editVersion?tr('演出包已下载，包含走台、歌词和已连接的音乐。'):tr('演出包已下载；打包期间的新修改仍需保存。'));
 }catch(e){if(e?.name!=='AbortError')toast(e.message);}finally{exporting=false;}
}
$('#zipInput').onchange=async e=>{try{if(e.target.files[0])await importMap(await readZip(e.target.files[0]));}catch(error){toast(error.message);}e.target.value='';};
function restorePackageFocus(data){const s=data.shows.find(s=>s.id===data.workspace?.showId),q=s?.songs.find(q=>q.id===data.workspace?.songId);if(s&&q){showId=s.id;songId=q.id;selected=[];prepareHumanScene();}}
function interfaceReadme(){return PAYLOAD.readmes?.[StageI18n.language]||PAYLOAD.readme;}
function interfaceAIGuide(){return PAYLOAD.guides?.[StageI18n.language]||PAYLOAD.guide;}
function helpDialog(){modal(tr('使用说明与 AI 编辑指南'),ui`<div class="row wrap"><button id="helpReadme" class="selected">使用说明</button><button id="helpAI">大模型指南</button><button id="downloadGuide">下载指南与格式</button></div><pre id="helpText">${esc(interfaceReadme())}</pre><p class="footer-note">应用不内置联网 AI。把演出文件交给外部 AI 修改；先保存你的界面编辑，AI 完成后点“重新加载”。</p>`);$('#helpReadme').onclick=()=>$('#helpText').textContent=interfaceReadme();$('#helpAI').onclick=()=>$('#helpText').textContent=interfaceAIGuide();$('#downloadGuide').onclick=async()=>{download(await makeZip(new Map([['AI-GUIDE.md',PAYLOAD.guide],['schema.json',json(PAYLOAD.schema)],['validate.py',PAYLOAD.validator]])),'Stagebook-AI-Guide.zip');};}
let draftDB;
const draftSavedAssetRefs=new Map();
async function db(){if(draftDB)return draftDB;draftDB=await new Promise((resolve,reject)=>{const r=indexedDB.open('stagebook-offline-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});return draftDB;}
async function dbRead(key){const database=await db();return new Promise((resolve,reject)=>{const r=database.transaction('state').objectStore('state').get(key);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}
async function clearStaleDraftAssets(){
 try{
  const database=await db();
  const keys=await new Promise((resolve,reject)=>{const r=database.transaction('state').objectStore('state').getAllKeys();r.onsuccess=()=>resolve(r.result||[]);r.onerror=()=>reject(r.error);});
  const stale=keys.filter(k=>typeof k==='string'&&k.startsWith('audio:'));
  if(!stale.length)return;
  await new Promise((resolve,reject)=>{const tx=database.transaction('state','readwrite'),store=tx.objectStore('state');for(const k of stale)store.delete(k);tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);});
  draftSavedAssetRefs.clear();
 }catch{}
}
async function saveDraft(){
 if(restoring)return;try{
  const database=await db();
  const managedDesktopAuto=Boolean(typeof StagebookStorage!=='undefined'&&StagebookStorage.isDesktopManaged?.()&&StagebookStorage.isConnectedToManagedStorage?.()&&StagebookStorage.isAutoSaveEnabled?.());
  const draftPayload=dirty?{library:lib,showId,songId,dirty:true,when:Date.now(),sourceName:rootDir?.name||null}:{dirty:false,showId,songId,when:Date.now(),sourceName:rootDir?.name||null};
  const newAssets=[];
  if(dirty&&!managedDesktopAuto){
   for(const [key,file]of pendingAssets){
    if(!file||file.desktopDirId)continue;
    if((file.size||0)>24*1024*1024)continue;
    if(draftSavedAssetRefs.get(key)===file)continue;
    newAssets.push([key,file]);
   }
  }
  await new Promise((resolve,reject)=>{
   const tx=database.transaction('state','readwrite'),store=tx.objectStore('state');
   store.put(draftPayload,'draft');
   for(const [key,file]of newAssets)store.put(file,'audio:'+key);
   tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error);
  });
  for(const [key,file]of newAssets)draftSavedAssetRefs.set(key,file);
  if(!dirty)void clearStaleDraftAssets();
  if(dirty){$('#saveState').textContent=tr('未保存 · 有恢复草稿');$('#saveState').title=tr('浏览器已暂存恢复草稿；点击保存，下载正式演出包。');}
 }catch(e){if(!saveDraft.warned){toast(tr('浏览器未能保留恢复草稿，请及时手动保存或导出。'));saveDraft.warned=true;}}
}
function recoverySummary(library,sid,qid,label){
 const shows=library?.shows||[],s=shows.find(s=>s.id===sid)||shows[0],q=s?.songs?.find(q=>q.id===qid)||s?.songs?.[0],songs=shows.reduce((n,s)=>n+(s.songs?.length||0),0);
 return ui`<section class="recovery-choice"><b>${label}</b><strong>${esc(q?.title||s?.title||tr('未命名演出'))}</strong><span>${songs} 首曲目 · 当前 ${q?.cues?.length||0} 步 · ${q?.lyrics?.length||0} 句歌词</span></section>`;
}
async function boot(){
 const embedded=$('#embedded-library');if(embedded)try{lib=C.checkStructure(JSON.parse(embedded.textContent));showId=lib.shows[0].id;songId=lib.shows[0].songs[0].id;restorePackageFocus(lib);}catch(e){toast(tr('嵌入数据无效，已打开示例：')+e.message);}
 prepareHumanScene();beginSongVisit();renderAll();if(embedded)$('#saveState').textContent=tr('已打开');
 if(typeof StagebookUpdater!=='undefined')StagebookUpdater.initOnBoot();
 if(typeof StagebookStorage!=='undefined')await StagebookStorage.initManagedStorageOnBoot();
 if(typeof StagebookTeam!=='undefined')await StagebookTeam.initOnBoot();
 try{const saved=await dbRead('draft');if(saved?.dirty){restoring=true;modal(tr('发现未保存的恢复草稿'),ui`<div class="recovery-comparison">${recoverySummary(lib,showId,songId,tr('当前文件'))}${recoverySummary(saved.library,saved.showId,saved.songId,tr('未保存草稿'))}</div><p class="footer-note">草稿时间：${esc(new Date(saved.when).toLocaleString(StageI18n.language))}。恢复草稿不会覆盖磁盘文件。</p><div class="dialogactions"><button id="discardDraft">使用当前文件</button><button id="restoreDraft" class="gold">恢复草稿</button></div>`);$('#discardDraft').onclick=()=>{restoring=false;closeModal();saveDraft();};$('#restoreDraft').onclick=async()=>{try{lib=restoreVocalNotation(C.checkStructure(saved.library),lib);showId=saved.showId;songId=saved.songId;repairSelection();beginSongVisit();for(const ref of libraryMediaReferences(lib.shows)){const blob=await dbRead('audio:'+ref.key);if(blob)pendingAssets.set(ref.key,blob);}restoring=false;changed();closeModal();renderAll();await loadAudio();renderAll();toast(tr('草稿已恢复，请保存到新文件夹或导出演出包。'));}catch(e){toast(e.message);}};}}
 catch(e){/* Draft recovery is optional; all explicit file operations remain available. */}
 await loadAudio();updateTransport();
}
window.addEventListener('beforeunload',e=>{if(dirty&&!globalThis.StagebookDesktop){e.preventDefault();e.returnValue='';}});
// Fit labels and time coordinates to the actual editing surfaces after layout changes.
// Observing the containers also covers panel resize and lyrics visibility, not just window resize.
if(typeof ResizeObserver==='function'){
 let layoutFrame=0;
 const layoutObserver=new ResizeObserver(()=>{
  cancelAnimationFrame(layoutFrame);
  layoutFrame=requestAnimationFrame(()=>{
   if(!drag&&!singing)renderStage();
   updateSongTitleOverflow();updateLyricsFocus(true);updateSingingFocus(true);
   if(singingVocal)renderVocalScore(vocalClip());
   if(reminderOpen)updateReminderRail(reminderPlaybackEnd());
   if(bottomTab==='timeline'&&!timelineDrag)renderTimeline();
   else updatePlayhead();
  });
 });
 layoutObserver.observe($('#stageWrap'));layoutObserver.observe($('#bottomContent'));layoutObserver.observe($('#leftContent'));layoutObserver.observe($('#lyricsList'));layoutObserver.observe($('#singingList'));layoutObserver.observe(reminderRail);layoutObserver.observe($('#vocalPractice'));
}else window.addEventListener('resize',()=>{if(reminderOpen)updateReminderRail(reminderPlaybackEnd());if(!drag)renderStage();if(bottomTab==='timeline'&&!timelineDrag)renderTimeline();else updatePlayhead();});
boot().catch(e=>{console.error(e);toast(tr('启动失败：')+e.message);});
