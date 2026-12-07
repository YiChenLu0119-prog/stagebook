'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const commandListeners = new Set();
ipcRenderer.on('stagebook:command', (_event, cmd) => {
  for (const listener of commandListeners) {
    try { listener(cmd); } catch (err) { console.error(err); }
  }
});

contextBridge.exposeInMainWorld('StagebookDesktop', Object.freeze({
  platform: 'electron',
  version: process.env.STAGEBOOK_APP_VERSION || '10.1.2',
  pickDirectory: () => ipcRenderer.invoke('stagebook:pickDirectory'),
  openDirectoryByPath: (dirPath) => ipcRenderer.invoke('stagebook:openDirectoryByPath', dirPath),
  openZipFile: () => ipcRenderer.invoke('stagebook:openZipFile'),
  listDirectory: (dirId, relPath) => ipcRenderer.invoke('stagebook:listDirectory', dirId, relPath || ''),
  statPath: (dirId, relPath) => ipcRenderer.invoke('stagebook:statPath', dirId, relPath || ''),
  readFile: (dirId, relPath) => ipcRenderer.invoke('stagebook:readFile', dirId, relPath),
  writeFile: (dirId, relPath, base64) => ipcRenderer.invoke('stagebook:writeFile', dirId, relPath, base64),
  mkdir: (dirId, relPath) => ipcRenderer.invoke('stagebook:mkdir', dirId, relPath),
  deletePath: (dirId, relPath) => ipcRenderer.invoke('stagebook:deletePath', dirId, relPath),
  saveDownload: (filename, base64, mimeType) => ipcRenderer.invoke('stagebook:saveDownload', filename, base64, mimeType || 'application/octet-stream'),
  revealDirectory: (dirId) => ipcRenderer.invoke('stagebook:revealDirectory', dirId),
  recordRecent: (dirId, label) => ipcRenderer.invoke('stagebook:recordRecent', dirId, label || ''),
  getStorageInfo: () => ipcRenderer.invoke('stagebook:getStorageInfo'),
  getStorageStats: () => ipcRenderer.invoke('stagebook:getStorageStats'),
  pruneBackups: (keepCount) => ipcRenderer.invoke('stagebook:pruneBackups', keepCount),
  changeStorageLocation: () => ipcRenderer.invoke('stagebook:changeStorageLocation'),
  resetStorageLocation: () => ipcRenderer.invoke('stagebook:resetStorageLocation'),
  revealStorage: () => ipcRenderer.invoke('stagebook:revealStorage'),
  lanStartRoom: (payload) => ipcRenderer.invoke('stagebook:lanStartRoom', payload || {}),
  lanStopRoom: () => ipcRenderer.invoke('stagebook:lanStopRoom'),
  lanGetStatus: () => ipcRenderer.invoke('stagebook:lanGetStatus'),
  lanUpdateLibrary: (payload) => ipcRenderer.invoke('stagebook:lanUpdateLibrary', payload || {}),
  lanStageAsset: (relPath, base64) => ipcRenderer.invoke('stagebook:lanStageAsset', relPath, base64),
  lanBroadcastState: (state) => ipcRenderer.invoke('stagebook:lanBroadcastState', state || {}),
  gitSyncStatus: () => ipcRenderer.invoke('stagebook:gitSyncStatus'),
  gitSyncInit: (opts) => ipcRenderer.invoke('stagebook:gitSyncInit', opts || {}),
  gitSyncPull: () => ipcRenderer.invoke('stagebook:gitSyncPull'),
  gitSyncPush: (opts) => ipcRenderer.invoke('stagebook:gitSyncPush', opts || {}),
  setDirtyState: (state) => { ipcRenderer.send('stagebook:setDirtyState', state || {}); },
  onCommand: (fn) => { if (typeof fn === 'function') commandListeners.add(fn); }
}));
