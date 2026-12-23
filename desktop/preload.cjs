const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('codexMonitor', Object.freeze({
  saveModel: ({ id, slug, vendor, baseURL, protocol, key }) =>
    ipcRenderer.invoke('monitor:save', { id, slug, vendor, baseURL, protocol, key }),
  setDefault: id => ipcRenderer.invoke('monitor:switch', id),
  restoreOfficial: () => ipcRenderer.invoke('monitor:switch', 'openai'),
  listQuotaAccounts: () => ipcRenderer.invoke('monitor:quota', 'list'),
  authorizeChatGPT: (id = '') => ipcRenderer.invoke('monitor:quota', 'login', id),
  cancelChatGPT: () => ipcRenderer.invoke('monitor:quota', 'cancel'),
  refreshQuota: id => ipcRenderer.invoke('monitor:quota', 'refresh', id),
  removeQuotaAccount: id => ipcRenderer.invoke('monitor:quota', 'remove', id),
}));
