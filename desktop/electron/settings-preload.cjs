// Surface for the settings window (settings.html). The API key goes in here and never comes back out:
// the page only ever sees whether one is saved and its last four characters.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('acemSettings', {
  get: () => ipcRenderer.invoke('settings:get'),
  save: (patch) => ipcRenderer.invoke('settings:save', patch),
  setKey: (key) => ipcRenderer.invoke('settings:set-key', String(key)),
  clearKey: () => ipcRenderer.invoke('settings:clear-key'),
  testChat: () => ipcRenderer.invoke('settings:test-chat'),
  clearHistory: () => ipcRenderer.invoke('settings:clear-history'),
  chooseLadyRoot: () => ipcRenderer.invoke('settings:choose-lady'),
  restartVoice: () => ipcRenderer.invoke('settings:restart-voice'),
  onState: (cb) => {
    const handler = (_event, state) => cb(state);
    ipcRenderer.on('settings:state', handler);
    return () => ipcRenderer.removeListener('settings:state', handler);
  },
});
