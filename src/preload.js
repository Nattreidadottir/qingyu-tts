'use strict';

const { contextBridge, ipcRenderer } = require('electron');

const ALLOWED_EVENTS = [
  'config:changed',
  'phrases:changed',
  'remote:changed',
  'overlay:shown',
  'player:play',
  'player:stop',
  'player:state',
  'app:toast',
  'shortcut:status'
];

contextBridge.exposeInMainWorld('qy', {
  platform: process.platform,
  getState: () => ipcRenderer.invoke('app:get-state'),
  synthesize: (payload) => ipcRenderer.invoke('tts:synthesize', payload),
  stop: () => ipcRenderer.invoke('tts:stop'),
  reportPlayerState: (state) => ipcRenderer.send('player:state', state),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  setShortcut: (action, accel) => ipcRenderer.invoke('shortcut:set', { action, accel }),
  resetShortcuts: () => ipcRenderer.invoke('shortcut:reset'),
  addPhrase: (text) => ipcRenderer.invoke('phrases:add', text),
  updatePhrase: (id, text) => ipcRenderer.invoke('phrases:update', { id, text }),
  removePhrase: (id) => ipcRenderer.invoke('phrases:remove', id),
  volcTest: () => ipcRenderer.invoke('volc:test'),
  remoteInfo: () => ipcRenderer.invoke('remote:info'),
  openRemote: (url) => ipcRenderer.invoke('remote:open', url),
  copyText: (text) => ipcRenderer.invoke('app:copy', text),
  openDataDir: () => ipcRenderer.invoke('app:open-data-dir'),
  showOverlay: () => ipcRenderer.send('overlay:show'),
  hideOverlay: () => ipcRenderer.send('overlay:hide'),
  on: (channel, callback) => {
    if (!ALLOWED_EVENTS.includes(channel) || typeof callback !== 'function') return () => {};
    const listener = (_event, data) => callback(data);
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  }
});
