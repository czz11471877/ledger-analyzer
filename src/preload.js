const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('ledgerAPI', {
  query: (sql, params) => ipcRenderer.invoke('db-query', sql, params),
  run: (sql, params) => ipcRenderer.invoke('db-run', sql, params),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSetting: (k, v) => ipcRenderer.invoke('settings-set', k, v),
  appInfo: () => ipcRenderer.invoke('app-info'),
  aiParse: (text, forceLocal) => ipcRenderer.invoke('ai-parse', text, !!forceLocal),
  aiTest: () => ipcRenderer.invoke('ai-test'),
  aiInsight: (forceLocal) => ipcRenderer.invoke('ai-insight', !!forceLocal),
  insightHistory: () => ipcRenderer.invoke('insight-history'),
  exportCsv: () => ipcRenderer.invoke('export-csv'),
  backupDb: () => ipcRenderer.invoke('backup-db'),
  restoreDb: () => ipcRenderer.invoke('restore-db'),
  notify: (title, body) => ipcRenderer.invoke('notify', title, body),
  checkBudget: (month, categoryId) => ipcRenderer.invoke('check-budget', month, categoryId)
});
