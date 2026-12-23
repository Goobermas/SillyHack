const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktop', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getModStatus: () => ipcRenderer.invoke('mods:status'),
  onModStatus: fn => ipcRenderer.on('mods:status', (_event, state) => fn(state)),
  saveSettings: value => ipcRenderer.invoke('settings:save', value),
  play: () => ipcRenderer.invoke('game:play'),
  clearCache: () => ipcRenderer.invoke('cache:clear'),
  resetProfile: () => ipcRenderer.invoke('cache:reset'),
  cacheSize: () => ipcRenderer.invoke('cache:size'),
  checkUpdates: () => ipcRenderer.invoke('updates:check'),
  getUpdateStatus: () => ipcRenderer.invoke('updates:status'),
  onUpdateStatus: fn => ipcRenderer.on('update-status', (_event, status) => fn(status))
});
