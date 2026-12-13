const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('donationApi', {
  getConfig: () => ipcRenderer.invoke('cfg:get'),
  saveConfig: c => ipcRenderer.invoke('cfg:save', c),
  send: p => ipcRenderer.invoke('donation:send', p),
  getTypes: () => ipcRenderer.invoke('types:get'),
  hatifLoad: c => ipcRenderer.invoke('hatif:load', c),
  checkPin: code => ipcRenderer.invoke('pin:check', code),
  getOnTop: () => ipcRenderer.invoke('ontop:get'),
  setOnTop: on => ipcRenderer.invoke('ontop:set', on)
});
