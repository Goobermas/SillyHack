'use strict';
// Sandbox + context isolation remain enabled. Expose only a narrow, CDN-scoped call.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('__sillyValveBridge', {
  download: url => ipcRenderer.invoke('valve:download', url)
});
