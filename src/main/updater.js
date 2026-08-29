'use strict'
/**
 * Automatsko azuriranje sa GitHub Releases.
 *
 * Tok koji korisnik vidi:
 *   1. Pri startu se u pozadini proverava da li ima nova verzija.
 *   2. Ako ima -> otvara se mali "loading" prozor sa procentom preuzimanja.
 *   3. Kada se preuzme -> aplikacija se sama restartuje i instalira novu verziju.
 * Korisnik ne skida i ne instalira nista rucno.
 */
const { BrowserWindow, app, ipcMain, dialog } = require('electron')
const path = require('path')
const log = require('electron-log')

let autoUpdater = null
try {
  autoUpdater = require('electron-updater').autoUpdater
} catch (e) {
  log.warn('electron-updater nije dostupan:', e && e.message)
}

let splash = null
let state = {
  checking: false,
  available: false,
  downloading: false,
  downloaded: false,
  percent: 0,
  version: null,
  error: null,
  bytesPerSecond: 0,
  transferred: 0,
  total: 0
}

function send (channel, payload) {
  BrowserWindow.getAllWindows().forEach(w => {
    if (!w.isDestroyed()) w.webContents.send(channel, payload)
  })
}

function pushState () {
  send('update:state', state)
  if (splash && !splash.isDestroyed()) {
    splash.webContents.send('update:state', state)
  }
}

function createSplash () {
  if (splash && !splash.isDestroyed()) return splash
  splash = new BrowserWindow({
    width: 460,
    height: 260,
    frame: false,
    resizable: false,
    center: true,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#141821',
    skipTaskbar: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  splash.loadFile(path.join(__dirname, '..', 'renderer', 'update.html'))
  splash.once('ready-to-show', () => splash.show())
  splash.on('closed', () => { splash = null })
  return splash
}

function closeSplash () {
  if (splash && !splash.isDestroyed()) splash.close()
  splash = null
}

/**
 * @param {object} opts
 * @param {boolean} opts.silent  - true = ne prikazuj nista ako nema azuriranja
 * @param {boolean} opts.autoInstall - true = instaliraj cim se preuzme
 */
function init (opts = {}) {
  // IPC se registruje UVEK — i kada electron-updater nije dostupan —
  // da UI dobije uredan odgovor umesto "No handler registered" greske.
  ipcMain.handle('update:check', async () => check({ silent: false }))

  ipcMain.handle('update:install-now', async () => {
    if (autoUpdater && state.downloaded) {
      closeSplash()
      autoUpdater.quitAndInstall(true, true)
      return { ok: true }
    }
    return { ok: false, message: 'Nova verzija još nije preuzeta.' }
  })

  ipcMain.handle('update:get-state', async () => ({ ...state, currentVersion: app.getVersion() }))

  if (!autoUpdater) {
    state.error = 'Modul za ažuriranje nije dostupan.'
    return
  }

  autoUpdater.logger = log
  autoUpdater.autoDownload = true          // preuzimanje krece samo od sebe
  autoUpdater.autoInstallOnAppQuit = true  // ako korisnik ne restartuje sada, instalira se pri izlasku
  autoUpdater.allowDowngrade = false

  autoUpdater.on('checking-for-update', () => {
    state = { ...state, checking: true, error: null }
    pushState()
  })

  autoUpdater.on('update-available', (info) => {
    state = { ...state, checking: false, available: true, downloading: true, version: info.version, percent: 0 }
    log.info('Dostupna nova verzija:', info.version)
    createSplash()
    pushState()
  })

  autoUpdater.on('update-not-available', () => {
    state = { ...state, checking: false, available: false, downloading: false }
    pushState()
    closeSplash()
  })

  autoUpdater.on('download-progress', (p) => {
    state = {
      ...state,
      downloading: true,
      percent: Math.round(p.percent || 0),
      bytesPerSecond: p.bytesPerSecond || 0,
      transferred: p.transferred || 0,
      total: p.total || 0
    }
    pushState()
  })

  autoUpdater.on('update-downloaded', (info) => {
    state = { ...state, downloading: false, downloaded: true, percent: 100, version: info.version }
    pushState()
    log.info('Nova verzija preuzeta:', info.version)

    // Kratka pauza da korisnik vidi "Spremno", pa restart.
    setTimeout(() => {
      try {
        closeSplash()
        autoUpdater.quitAndInstall(true, true)
      } catch (e) {
        log.error('quitAndInstall greska:', e)
      }
    }, 1200)
  })

  autoUpdater.on('error', (err) => {
    const msg = (err && err.message) || String(err)
    state = { ...state, checking: false, downloading: false, error: msg }
    log.error('Greska pri azuriranju:', msg)
    pushState()
    closeSplash()
  })

}

async function check (opts = {}) {
  if (!autoUpdater) {
    return { ok: false, message: 'Automatsko ažuriranje nije dostupno u ovom režimu.' }
  }
  if (!app.isPackaged && !process.env.PRINTDOKTOR_FORCE_UPDATE) {
    return { ok: false, message: 'Ažuriranje radi samo u instaliranoj verziji aplikacije.' }
  }
  try {
    const r = await autoUpdater.checkForUpdates()
    return {
      ok: true,
      available: !!(r && r.updateInfo && r.updateInfo.version !== app.getVersion()),
      version: r && r.updateInfo ? r.updateInfo.version : null
    }
  } catch (e) {
    return { ok: false, message: (e && e.message) || String(e) }
  }
}

/** Provera pri startu (tiho) + periodicna provera na svaka 4 sata */
function startAutoChecks () {
  if (!autoUpdater) return
  const run = () => { check({ silent: true }).catch(() => {}) }
  setTimeout(run, 8000)
  setInterval(run, 4 * 60 * 60 * 1000)
}

module.exports = { init, check, startAutoChecks, getState: () => state }
