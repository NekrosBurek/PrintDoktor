'use strict'
const { contextBridge, ipcRenderer, webUtils } = require('electron')

/** Bezbedan most izmedju glavnog procesa i UI-ja */
const api = {
  /* sistem */
  appInfo: () => ipcRenderer.invoke('app:info'),

  /* stampaci */
  listPrinters: (opts) => ipcRenderer.invoke('printers:list', opts || {}),
  printerDetail: (name) => ipcRenderer.invoke('printers:detail', name),

  /* toner */
  readSupplies: (name) => ipcRenderer.invoke('supplies:read', name),
  resetCartridge: (name) => ipcRenderer.invoke('supplies:reset-cartridge', name),

  /* dijagnostika */
  runDiagnostics: (name) => ipcRenderer.invoke('diag:run', name),
  applyFix: (fixId, printerName) => ipcRenderer.invoke('diag:fix', { fixId, printerName }),
  exportDiagnostics: (printerName) => ipcRenderer.invoke('diag:export', printerName),
  usbSnapshot: () => ipcRenderer.invoke('usb:snapshot'),
  watchUsb: (on) => ipcRenderer.invoke('usb:watch', on),

  /* drajveri */
  driverRecipes: (arg) => ipcRenderer.invoke('drivers:recipes', arg),
  driverCatalog: () => ipcRenderer.invoke('drivers:catalog'),
  runRecipe: (recipeId, printerName, opts, modelId) => ipcRenderer.invoke('drivers:run', { recipeId, printerName, modelId, opts }),
  pickInf: () => ipcRenderer.invoke('drivers:pick-inf'),
  pickFolder: () => ipcRenderer.invoke('drivers:pick-folder'),
  listPorts: () => ipcRenderer.invoke('drivers:ports'),

  /* red za stampu i istorija */
  currentJobs: (name) => ipcRenderer.invoke('jobs:current', name),
  cancelJob: (queue, jobId) => ipcRenderer.invoke('jobs:cancel', { queue, jobId }),
  clearQueue: (queue) => ipcRenderer.invoke('jobs:clear', queue),
  pausePrinter: (queue, pause) => ipcRenderer.invoke('jobs:pause', { queue, pause }),
  enableHistoryLog: () => ipcRenderer.invoke('jobs:enable-history'),
  history: (name, limit) => ipcRenderer.invoke('jobs:history', { name, limit }),
  removeHistory: (id) => ipcRenderer.invoke('history:remove', id),
  clearHistory: () => ipcRenderer.invoke('history:clear'),

  /* stampanje */
  printTestPage: (name) => ipcRenderer.invoke('print:test-page', name),
  printLayout: (payload) => ipcRenderer.invoke('print:layout', payload),
  exportPdf: (payload) => ipcRenderer.invoke('print:export-pdf', payload),
  papers: () => ipcRenderer.invoke('print:papers'),

  /* fajlovi */
  pickImages: () => ipcRenderer.invoke('files:pick-images'),
  exportTiles: (parts) => ipcRenderer.invoke('tiles:export', { parts }),
  takePendingFiles: () => ipcRenderer.invoke('files:take-pending'),
  fileInfo: (paths) => ipcRenderer.invoke('files:info', paths),
  /** Electron 22+: pouzdano dobijanje putanje iz drag&drop File objekta */
  pathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') return webUtils.getPathForFile(file)
    } catch (e) {}
    return file && file.path ? file.path : null
  },

  /* podesavanja */
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),

  /* integracija sa desnim klikom */
  integrationStatus: () => ipcRenderer.invoke('integration:status'),
  toggleIntegration: (enable) => ipcRenderer.invoke('integration:toggle', enable),

  /* azuriranje */
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install-now'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  dismissUpdate: () => ipcRenderer.invoke('update:dismiss'),
  updateState: () => ipcRenderer.invoke('update:get-state'),

  /* sistem shell */
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  openPath: (p) => ipcRenderer.invoke('shell:open-path', p),
  showItem: (p) => ipcRenderer.invoke('shell:show-item', p),

  /* dogadjaji iz glavnog procesa */
  onFilesOpened: (cb) => {
    ipcRenderer.on('files:opened', (e, files) => cb(files))
  },
  onDriverProgress: (cb) => {
    ipcRenderer.on('drivers:progress', (e, info) => cb(info))
  },
  onUsbChanged: (cb) => {
    ipcRenderer.on('usb:changed', (e, snap) => cb(snap))
  },
  onUpdateState: (cb) => {
    ipcRenderer.on('update:state', (e, state) => cb(state))
  }
}

contextBridge.exposeInMainWorld('pd', api)
