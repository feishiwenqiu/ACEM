// Narrow, typed surface for the renderer (see src/env.d.ts). No Node APIs leak into the page.
'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, cb) {
  const handler = (_event, payload) => cb(payload);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
}

contextBridge.exposeInMainWorld('acem', {
  speak: (text, emotion) => ipcRenderer.invoke('voice:speak', String(text), String(emotion)),
  health: () => ipcRenderer.invoke('voice:health'),
  getBridgeState: () => ipcRenderer.invoke('bridge:get-state'),
  onBridgeState: (cb) => subscribe('bridge:state', cb),
  onCursor: (cb) => subscribe('cursor', cb),
  setIgnoreMouse: (ignore) => ipcRenderer.send('window:set-ignore-mouse', Boolean(ignore)),
  dragStart: () => ipcRenderer.send('window:drag', 'start'),
  dragEnd: () => ipcRenderer.send('window:drag', 'end'),
});
