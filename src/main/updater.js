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

// Ista prica kao u main.js: app.getVersion() ume da vrati verziju
// Electron-a umesto nase, pa citamo iz package.json.
const APP_VERSION = require('../../package.json').version

let autoUpdater = null
try {
  autoUpdater = require('electron-updater').autoUpdater
} catch (e) {
  log.warn('electron-updater nije dostupan:', e && e.message)
}

const RELEASES_URL = 'https://github.com/NekrosBurek/PrintDoktor/releases/latest'

/** Tehnicke poruke electron-updater-a prevedene u nesto upotrebljivo. */
function friendlyUpdateError (msg) {
  const m = String(msg || '')
  if (/failed to run uninstaller/i.test(m)) {
    return 'Instalater nije uspeo da ukloni prethodnu verziju. ' +
      'Najcesce je razlog to sto je aplikacija jos uvek pokrenuta ili je ' +
      'prethodna instalacija ostala nedovrsena. Zatvori PrintDoktor u ' +
      'potpunosti i pokusaj ponovo; ako se ponovi, instaliraj jednom rucno ' +
      'sa stranice ispod - posle toga ce azuriranje raditi samo.'
  }
  if (/net::|ENOTFOUND|ETIMEDOUT|ECONNRESET|getaddrinfo/i.test(m)) {
    return 'Nema veze sa internetom ili GitHub trenutno nije dostupan. Pokusaj kasnije.'
  }
  if (/sha512|checksum|integrity/i.test(m)) {
    return 'Preuzeta datoteka je ostecena. Pokusaj ponovo - ako se ponovi, preuzmi rucno sa stranice ispod.'
  }
  if (/EPERM|EACCES|access denied/i.test(m)) {
    return 'Windows nije dozvolio izmenu datoteka. Zatvori aplikaciju i pokreni je kao administrator, pa pokusaj ponovo.'
  }
  if (/no published versions|404/i.test(m)) {
    return 'Na GitHub-u trenutno nema objavljene verzije za preuzimanje.'
  }
  return 'Azuriranje nije uspelo. Mozes preuzeti novu verziju rucno sa stranice ispod.'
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
  errorFriendly: null,
  downloadUrl: null,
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
    backgroundColor: '#faf7f2',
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
      installNow()
      return { ok: true }
    }
    return { ok: false, message: 'Nova verzija još nije preuzeta.' }
  })

  ipcMain.handle('update:get-state', async () => ({ ...state, currentVersion: APP_VERSION }))

  // Korisnik je rekao "instaliraj sada" -> tek sada preuzimamo.
  ipcMain.handle('update:download', async () => {
    if (!autoUpdater) return { ok: false, message: 'Ažuriranje nije dostupno.' }
    if (!state.available) return { ok: false, message: 'Nema nove verzije za preuzimanje.' }
    try {
      state = { ...state, downloading: true, percent: 0 }
      createSplash()
      pushState()
      await autoUpdater.downloadUpdate()
      return { ok: true }
    } catch (e) {
      const msg = (e && e.message) || String(e)
      state = { ...state, downloading: false, error: msg }
      pushState()
      closeSplash()
      return { ok: false, message: 'Preuzimanje nije uspelo: ' + msg }
    }
  })

  // "Podseti me kasnije" - samo ocisti obavestenje do sledece provere.
  ipcMain.handle('update:dismiss', async () => {
    state = { ...state, available: false }
    pushState()
    return { ok: true }
  })

  if (!autoUpdater) {
    state.error = 'Modul za ažuriranje nije dostupan.'
    return
  }

  autoUpdater.logger = log
  // NE preuzimamo sami — prvo pitamo korisnika. Preuzimanje pokrece
  // update:download kada korisnik klikne "Instaliraj sada".
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false

  autoUpdater.on('checking-for-update', () => {
    state = { ...state, checking: true, error: null }
    pushState()
  })

  autoUpdater.on('update-available', (info) => {
    // Samo javljamo da postoji — odluka je korisnikova.
    state = {
      ...state,
      checking: false,
      available: true,
      downloading: false,
      version: info.version,
      releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
      releaseDate: info.releaseDate || null,
      percent: 0
    }
    log.info('Dostupna nova verzija:', info.version, '- cekam odluku korisnika')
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

    // Korisnik je vec pristao kada je pokrenuo preuzimanje, pa
    // instaliramo posle kratke pauze da vidi "Spremno".
    setTimeout(installNow, 1200)
  })

  autoUpdater.on('error', (err) => {
    const msg = (err && err.message) || String(err)
    state = {
      ...state,
      checking: false,
      downloading: false,
      error: msg,
      errorFriendly: friendlyUpdateError(msg),
      downloadUrl: RELEASES_URL
    }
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
      available: !!(r && r.updateInfo && r.updateInfo.version !== APP_VERSION),
      version: r && r.updateInfo ? r.updateInfo.version : null
    }
  } catch (e) {
    return { ok: false, message: (e && e.message) || String(e) }
  }
}

/**
 * Gasi aplikaciju ODMAH pa pokrece instalater. Bez ovoga prozori i
 * "window-all-closed" usporavaju gasenje, instalater vidi da aplikacija
 * jos radi i azuriranje padne.
 */
function installNow () {
  try {
    closeSplash()
    app.removeAllListeners('window-all-closed')
    BrowserWindow.getAllWindows().forEach(w => { try { w.destroy() } catch (e) {} })
    // isSilent=false: instalater prikazuje svoj prozor sa napretkom instalacije
    autoUpdater.quitAndInstall(false, true)
  } catch (e) {
    log.error('quitAndInstall greska:', e)
  }
}

/**
 * Tiha provera: pri startu, na svaki sat i kad se prozor vrati u fokus
 * (ako je proslo bar 30 min) — da korisnik ne mora da trazi rucno.
 */
let lastCheck = 0
function startAutoChecks () {
  if (!autoUpdater) return
  const run = () => {
    if (state.downloading || state.downloaded) return
    lastCheck = Date.now()
    check({ silent: true }).catch(() => {})
  }
  setTimeout(run, 3000)
  setInterval(run, 60 * 60 * 1000)
  app.on('browser-window-focus', () => {
    if (Date.now() - lastCheck > 30 * 60 * 1000) run()
  })
}

module.exports = { init, check, startAutoChecks, getState: () => state }
