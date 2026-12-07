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
  saveDownload: (filename, base64, mimeType) => ipcRenderer.invoke('stagebook:saveDownload', filename, base64, mimeType || 'application/octet-stream'),
  revealDirectory: (dirId) => ipcRenderer.invoke('stagebook:revealDirectory', dirId),
  recordRecent: (dirId, label) => ipcRenderer.invoke('stagebook:recordRecent', dirId, label || ''),
  setDirtyState: (state) => { ipcRenderer.send('stagebook:setDirtyState', state || {}); },
  onCommand: (fn) => { if (typeof fn === 'function') commandListeners.add(fn); }
}));
