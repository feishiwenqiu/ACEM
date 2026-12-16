// Narrow, typed surface for the character window (see src/env.d.ts). No Node APIs leak into the page.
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

  chat: (text) => ipcRenderer.invoke('chat:send', String(text)),
  chatCancel: () => ipcRenderer.invoke('chat:cancel'),
  chatHistory: () => ipcRenderer.invoke('chat:history'),
  onChatEvent: (cb) => subscribe('chat:event', cb),
  onChatCleared: (cb) => subscribe('chat:cleared', cb),

  getSettings: () => ipcRenderer.invoke('settings:public'),
  onSettings: (cb) => subscribe('settings:changed', cb),
  openSettings: () => ipcRenderer.send('app:open-settings'),
  onFocusInput: (cb) => subscribe('app:focus-input', cb),

  onCursor: (cb) => subscribe('cursor', cb),
  setIgnoreMouse: (ignore) => ipcRenderer.send('window:set-ignore-mouse', Boolean(ignore)),
  dragStart: () => ipcRenderer.send('window:drag', 'start'),
  dragEnd: () => ipcRenderer.send('window:drag', 'end'),
  scaleStep: (dir) => ipcRenderer.send('window:scale-step', dir > 0 ? 1 : -1),
  // Plain data only; electron/main.cjs re-checks every field.
  reportModels: (report) => ipcRenderer.send('renderer:models', JSON.parse(JSON.stringify(report ?? {}))),
  setVariant: (variant) => ipcRenderer.send('character:variant', variant === 'chibi' ? 'chibi' : 'regular'),
});
