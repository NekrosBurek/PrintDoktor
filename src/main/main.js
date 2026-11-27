'use strict'
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeTheme, nativeImage } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')
const log = require('electron-log')

const detect = require('./printers/detect')
const supplies = require('./printers/supplies')
const jobs = require('./printers/jobs')
const usbwatch = require('./printers/usbwatch')
const catalog = require('./drivers/catalog')
const installer = require('./drivers/install')
const diagnostics = require('./diagnostics')
const report = require('./diagnostics/report')
const render = require('./print/render')
const store = require('./store')
const updater = require('./updater')

log.transports.file.level = 'info'
log.catchErrors({ showDialog: false })

// Verziju citamo iz package.json, ne iz app.getVersion().
// Razlog: kada se Electron pokrene sa putanjom do FAJLA (a ne foldera),
// app.getVersion() vraca verziju samog Electron-a (22.3.27) umesto nase.
// U instaliranoj verziji su obe iste, ali ovako je uvek tacno.
const pkg = require('../../package.json')
const APP_VERSION = pkg.version || app.getVersion()

// Razvojni rezim = program nije pakovan (utice na auto-update i sl.)
const IS_DEV = !app.isPackaged
// DevTools se otvara SAMO uz izricit --dev (npm run dev), nikada sam od sebe.
const OPEN_DEVTOOLS = process.argv.includes('--dev')

let mainWindow = null
/** slike prosledjene preko "Otvori pomocu" / drag-drop na ikonicu */
let pendingFiles = []
/** UI je registrovao prijem fajlova; pre toga se cuvaju u pendingFiles */
let rendererReady = false

const IMAGE_EXT = /\.(png|jpe?g|bmp|gif|webp|tiff?)$/i

/* ------------------------------------------------------------------ */
/* Jedna instanca aplikacije                                           */
/* ------------------------------------------------------------------ */

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (event, argv) => {
    const files = collectFileArgs(argv)
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
    // UI moze jos da se ucitava (npr. vise slika iz Explorer-a odjednom) -> sacuvaj za kasnije
    if (!files.length) return
    if (mainWindow && rendererReady) mainWindow.webContents.send('files:opened', files)
    else pendingFiles = pendingFiles.concat(files)
  })
}

function collectFileArgs (argv) {
  return (argv || [])
    .slice(1)
    .filter(a => !a.startsWith('-') && IMAGE_EXT.test(a))
    .filter(a => { try { return fs.existsSync(a) } catch (e) { return false } })
    .map(a => path.resolve(a))
}

pendingFiles = collectFileArgs(process.argv)

/* ------------------------------------------------------------------ */
/* Prozor                                                              */
/* ------------------------------------------------------------------ */

function createWindow () {
  mainWindow = new BrowserWindow({
    width: 1240,
    height: 840,
    minWidth: 900,
    minHeight: 620,
    backgroundColor: '#faf7f2',
    show: false,
    autoHideMenuBar: true,
    icon: resolveIcon(),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  })

  // otvoreno desnim klikom na sliku -> odmah editor, bez pocetne strane
  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'),
    pendingFiles.length ? { query: { view: 'editor' } } : undefined)

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  // UI sam trazi fajlove kad je spreman (files:take-pending)
  mainWindow.webContents.on('did-start-loading', () => { rendererReady = false })
  mainWindow.on('closed', () => { usbwatch.stop(); mainWindow = null; rendererReady = false })

  // spoljasnji linkovi u sistemskom pregledacu, ne u aplikaciji
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  if (OPEN_DEVTOOLS) mainWindow.webContents.openDevTools({ mode: 'detach' })
  Menu.setApplicationMenu(null)
}

function resolveIcon () {
  const candidates = [
    path.join(__dirname, '..', '..', 'build', 'icon.png'),
    path.join(process.resourcesPath || '', 'build', 'icon.png')
  ]
  for (const c of candidates) { try { if (fs.existsSync(c)) return c } catch (e) {} }
  return undefined
}

/* ------------------------------------------------------------------ */
/* Kes detekcije                                                       */
/* ------------------------------------------------------------------ */

let lastScan = null

async function scan (force) {
  if (!force && lastScan && Date.now() - lastScan.ts < 4000) return lastScan.data
  const data = await detect.detect()
  lastScan = { ts: Date.now(), data }
  return data
}

function findPrinter (data, name) {
  if (!name) return data.physical[0] || data.printers[0] || null
  return data.printers.find(p => p.name === name) || null
}

/* ------------------------------------------------------------------ */
/* IPC                                                                 */
/* ------------------------------------------------------------------ */

function ok (data) { return { ok: true, ...data } }
function fail (message, extra) { return { ok: false, message, ...(extra || {}) } }

function registerIpc () {
  /* --- sistem --- */
  ipcMain.handle('app:info', async () => ok({
    version: APP_VERSION,
    platform: process.platform,
    arch: process.arch,
    osRelease: os.release(),
    osName: friendlyOsName(),
    electron: process.versions.electron,
    node: process.versions.node,
    hostname: os.hostname(),
    user: os.userInfo().username,
    isPackaged: app.isPackaged,
    logPath: log.transports.file.getFile().path,
    dataPath: store.path(),
    snmp: supplies.snmpAvailable()
  }))

  /* --- stampaci --- */
  ipcMain.handle('printers:list', async (e, opts = {}) => {
    try {
      const data = await scan(opts.force)
      return ok({
        printers: data.printers,
        physical: data.physical,
        usbDevices: data.usbDevices,
        driverCount: data.drivers.length,
        warning: data.warning || null,
        scannedAt: data.scannedAt
      })
    } catch (err) {
      log.error('printers:list', err)
      return fail('Greška pri traženju štampača: ' + err.message)
    }
  })

  ipcMain.handle('printers:detail', async (e, name) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, name)
      if (!printer) return fail('Štampač nije pronađen.')
      const model = catalog.findModel(printer)
      return ok({
        printer,
        model: model ? { id: model.id, label: model.label, notes: model.notes, family: model.family, supplies: model.supplies } : null
      })
    } catch (err) {
      return fail(err.message)
    }
  })

  /* --- toner --- */
  ipcMain.handle('supplies:read', async (e, name) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, name)
      if (!printer) return fail('Štampač nije pronađen.')
      const model = catalog.findModel(printer)
      const settings = store.getSettings()
      const result = await supplies.read(printer, {
        community: settings.snmpCommunity,
        counter: store.getCounter(printer.name),
        spec: model && model.supplies
      })
      store.setSupplies(printer.name, result)
      return ok({ supplies: result, counter: store.getCounter(printer.name) })
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('supplies:reset-cartridge', async (e, name) => {
    if (!name) return fail('Nije izabran štampač.')
    const c = store.resetCartridge(name)
    return ok({ counter: c, message: 'Brojač je resetovan. Procena tonera kreće od 100%.' })
  })

  /* --- dijagnostika --- */
  ipcMain.handle('diag:run', async (e, name) => {
    try {
      const data = await scan(true)
      const printer = findPrinter(data, name)
      const model = catalog.findModel(printer)
      const result = await diagnostics.runAll({
        printer,
        printers: data.printers,
        drivers: data.drivers,
        catalogModel: model,
        usbProblems: data.usbProblems,
        usbHubs: data.usbHubs,
        usbControllers: data.usbControllers
      })
      return ok({ result, printer })
    } catch (err) {
      log.error('diag:run', err)
      return fail('Dijagnostika nije uspela: ' + err.message)
    }
  })

  ipcMain.handle('diag:fix', async (e, { fixId, printerName }) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, printerName)
      const r = await diagnostics.applyFix(fixId, { printer })
      lastScan = null // stanje se promenilo
      return { ok: !!r.ok, ...r }
    } catch (err) {
      return fail(err.message)
    }
  })

  /* --- zivo pracenje USB porta (dok korisnik menja kabl) --- */
  ipcMain.handle('usb:snapshot', async () => {
    try { return ok({ snap: await usbwatch.snapshot() }) } catch (err) { return fail(err.message) }
  })

  ipcMain.handle('usb:watch', async (e, on) => {
    if (!on) { usbwatch.stop(); return ok({ watching: false }) }
    usbwatch.start((snap) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('usb:changed', snap)
      }
    }, 3000)
    return ok({ watching: true })
  })

  ipcMain.handle('diag:export', async (e, printerName) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, printerName)
      const model = catalog.findModel(printer)

      const [diagResult, jobList, supplyData] = await Promise.all([
        diagnostics.runAll({
          printer,
          printers: data.printers,
          drivers: data.drivers,
          catalogModel: model,
          usbProblems: data.usbProblems,
          usbHubs: data.usbHubs,
          usbControllers: data.usbControllers
        }),
        jobs.currentJobs(printer && printer.name).catch(() => []),
        printer
          ? supplies.read(printer, {
            community: store.getSettings().snmpCommunity,
            counter: store.getCounter(printer.name),
            spec: model && model.supplies
          }).catch(() => null)
          : Promise.resolve(null)
      ])

      const logPath = log.transports.file.getFile().path
      const text = report.build({
        appInfo: {
          version: APP_VERSION,
          platform: process.platform,
          arch: process.arch,
          osRelease: os.release(),
          osName: friendlyOsName(),
          electron: process.versions.electron,
          node: process.versions.node,
          hostname: os.hostname(),
          user: os.userInfo().username,
          isPackaged: app.isPackaged,
          snmp: supplies.snmpAvailable()
        },
        scan: data,
        diag: diagResult,
        jobs: jobList,
        supplies: supplyData,
        settings: store.getSettings(),
        logTail: report.tailLog(logPath, 80)
      })

      const r = await dialog.showSaveDialog(mainWindow, {
        title: 'Sačuvaj dijagnostički izveštaj',
        defaultPath: path.join(app.getPath('desktop'), report.defaultFileName()),
        filters: [{ name: 'Tekstualni fajl', extensions: ['txt'] }]
      })
      if (r.canceled || !r.filePath) return fail('Otkazano.')

      fs.writeFileSync(r.filePath, text, 'utf8')
      return ok({
        path: r.filePath,
        message: 'Izveštaj je sačuvan. Pošalji ovaj fajl kad tražiš pomoć.'
      })
    } catch (err) {
      log.error('diag:export', err)
      return fail('Izveštaj nije napravljen: ' + err.message)
    }
  })

  /* --- drajveri --- */
  ipcMain.handle('drivers:catalog', async () => ok({ models: catalog.listModels() }))

  ipcMain.handle('drivers:recipes', async (e, arg) => {
    try {
      // arg moze biti ime stampaca (staro ponasanje) ili {name, modelId}
      const name = typeof arg === 'string' ? arg : (arg && arg.name)
      const modelId = typeof arg === 'object' && arg ? arg.modelId : null

      // Izricito izabran model iz kataloga -> stampac ne mora ni da postoji.
      if (modelId) {
        const r = catalog.recipesForModel(modelId, process.platform)
        return ok({ ...r, printer: null, manual: true })
      }

      const data = await scan(false)
      const printer = findPrinter(data, name)
      const r = catalog.recipesFor(printer, process.platform)
      return ok({ ...r, printer, manual: false })
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('drivers:run', async (e, { recipeId, printerName, modelId, opts }) => {
    try {
      const data = await scan(false)
      const printer = modelId ? null : findPrinter(data, printerName)
      const { recipes } = modelId
        ? catalog.recipesForModel(modelId, process.platform)
        : catalog.recipesFor(printer, process.platform)
      const recipe = recipes.find(r => r.id === recipeId)
      if (!recipe) return fail('Recept nije pronađen.')

      if (recipe.kind === 'open-url') {
        await shell.openExternal(recipe.url)
        return ok({ message: 'Otvorio sam stranicu proizvođača u tvom pregledaču.', steps: [] })
      }

      const result = await installer.runRecipe(recipe, printer, Object.assign({}, opts || {}, {
        onProgress: (info) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('drivers:progress', info)
          }
        }
      }))
      lastScan = null
      if (result.openUrl) await shell.openExternal(result.openUrl)
      return { ok: !!result.ok, ...result }
    } catch (err) {
      log.error('drivers:run', err)
      return fail(err.message)
    }
  })

  ipcMain.handle('drivers:pick-inf', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Izaberi fasciklu sa drajverom ili .inf fajl',
      properties: process.platform === 'win32' ? ['openFile'] : ['openFile'],
      filters: [{ name: 'Drajver (.inf)', extensions: ['inf'] }]
    })
    if (r.canceled || !r.filePaths.length) return fail('Otkazano.')
    return ok({ path: r.filePaths[0] })
  })

  ipcMain.handle('drivers:pick-folder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Izaberi fasciklu u koju je drajver raspakovan',
      properties: ['openDirectory']
    })
    if (r.canceled || !r.filePaths.length) return fail('Otkazano.')
    return ok({ path: r.filePaths[0] })
  })

  ipcMain.handle('drivers:ports', async () => {
    if (process.platform !== 'win32') return ok({ ports: [] })
    return ok({ ports: await installer.listWindowsPorts() })
  })

  /* --- red za stampu --- */
  ipcMain.handle('jobs:current', async (e, name) => {
    try { return ok({ jobs: await jobs.currentJobs(name) }) } catch (err) { return fail(err.message) }
  })

  ipcMain.handle('jobs:cancel', async (e, { queue, jobId }) => jobs.cancelJob(queue, jobId))
  ipcMain.handle('jobs:clear', async (e, queue) => jobs.clearQueue(queue))
  ipcMain.handle('jobs:pause', async (e, { queue, pause }) => jobs.pauseResume(queue, pause))
  ipcMain.handle('jobs:enable-history', async () => jobs.enableHistoryLog())

  ipcMain.handle('jobs:history', async (e, { name, limit } = {}) => {
    try {
      const [sys, own] = await Promise.all([
        jobs.systemHistory(name, limit || 50).catch(() => []),
        Promise.resolve(store.getHistory(limit || 50, name))
      ])
      return ok({ system: sys, own, suggestions: store.suggestions(name) })
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('history:remove', async (e, id) => ok({ removed: store.removeHistory(id) }))
  ipcMain.handle('history:clear', async () => { store.clearHistory(); return ok({}) })

  /* --- stampanje --- */
  ipcMain.handle('print:test-page', async (e, name) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, name)
      if (!printer) return fail('Štampač nije pronađen.')
      const r = await render.printTestPage(printer, { appVersion: APP_VERSION, silent: true })
      if (r.ok) {
        store.addPages(printer.name, 1)
        store.addHistory({ printer: printer.name, title: 'Probna strana', kind: 'test', pages: 1, signature: 'test-page' })
      }
      return r
    } catch (err) {
      return fail(err.message)
    }
  })

  ipcMain.handle('print:layout', async (e, { layout, printerName, copies, title, color, duplex, dialog }) => {
    try {
      const data = await scan(false)
      const printer = findPrinter(data, printerName)
      if (!printer) return fail('Štampač nije pronađen.')

      const r = await render.printLayout(layout, {
        printerName: printer.name,
        copies: copies || 1,
        color: color !== false,
        duplex,
        silent: !dialog
      })

      if (r.ok) {
        store.addPages(printer.name, r.pages || 1)
        store.addHistory({
          printer: printer.name,
          title: title || 'Štampa slika',
          kind: 'layout',
          pages: r.pages || 1,
          copies: copies || 1,
          paper: layout.paper,
          orientation: layout.orientation,
          itemCount: (layout.pages || []).reduce((n, p) => n + (p.items || []).length, 0),
          signature: layoutSignature(layout),
          layout
        })
      }
      return r
    } catch (err) {
      log.error('print:layout', err)
      return fail(err.message)
    }
  })

  ipcMain.handle('print:export-pdf', async (e, { layout, defaultName }) => {
    const r = await dialog.showSaveDialog(mainWindow, {
      title: 'Sačuvaj kao PDF',
      defaultPath: path.join(app.getPath('documents'), (defaultName || 'PrintDoktor') + '.pdf'),
      filters: [{ name: 'PDF dokument', extensions: ['pdf'] }]
    })
    if (r.canceled || !r.filePath) return fail('Otkazano.')
    return render.exportPdf(layout, r.filePath)
  })

  ipcMain.handle('print:papers', async () => ok({ papers: render.PAPERS }))

  /* --- fajlovi --- */
  ipcMain.handle('files:pick-images', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Izaberi slike',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Slike', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'gif', 'webp', 'tif', 'tiff'] },
        { name: 'Svi fajlovi', extensions: ['*'] }
      ]
    })
    if (r.canceled) return fail('Otkazano.')
    return ok({ files: r.filePaths })
  })

  // delovi postera kao zasebne slike u izabrani folder (pune rezolucije originala)
  ipcMain.handle('tiles:export', async (e, { parts }) => {
    if (!Array.isArray(parts) || !parts.length) return fail('Nema delova za izvoz.')
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Izaberi folder za delove', properties: ['openDirectory', 'createDirectory']
    })
    if (r.canceled) return fail('Otkazano.')
    const dir = r.filePaths[0]
    const cache = {}
    let n = 0
    for (const p of parts) {
      const src = String(p.src || '')
      // shortcut: nativeImage cita samo JPG/PNG/BMP/ICO; webp/tif bi trazili dekodiranje u rendereru
      const img = cache[src] || (cache[src] = nativeImage.createFromPath(src))
      if (img.isEmpty()) return fail('Ne mogu da pročitam sliku (izvoz radi za JPG, PNG i BMP): ' + path.basename(src))
      const sz = img.getSize()
      const x = Math.max(0, Math.round(p.fx * sz.width))
      const y = Math.max(0, Math.round(p.fy * sz.height))
      const w = Math.min(sz.width, Math.round((p.fx + p.fw) * sz.width)) - x
      const h = Math.min(sz.height, Math.round((p.fy + p.fh) * sz.height)) - y
      if (w < 1 || h < 1) continue
      const part = img.crop({ x, y, width: w, height: h })
      const jpg = /\.jpe?g$/i.test(src)
      const name = String(p.name || 'deo').replace(/[<>:"/\\|?*]/g, '_') + (jpg ? '.jpg' : '.png')
      fs.writeFileSync(path.join(dir, name), jpg ? part.toJPEG(95) : part.toPNG())
      n++
    }
    shell.openPath(dir)
    return ok({ count: n, dir, message: 'Sačuvano delova: ' + n })
  })

  ipcMain.handle('files:take-pending', async () => {
    rendererReady = true
    const files = pendingFiles
    pendingFiles = []
    return ok({ files })
  })

  ipcMain.handle('files:info', async (e, filePaths) => {
    const out = []
    for (const f of filePaths || []) {
      try {
        const st = fs.statSync(f)
        out.push({ path: f, name: path.basename(f), size: st.size, ok: true })
      } catch (err) {
        out.push({ path: f, name: path.basename(f), ok: false, error: 'Fajl nije dostupan.' })
      }
    }
    return ok({ files: out })
  })

  /* --- podesavanja --- */
  ipcMain.handle('settings:get', async () => ok({ settings: store.getSettings() }))
  ipcMain.handle('settings:set', async (e, patch) => ok({ settings: store.setSettings(patch) }))

  ipcMain.handle('shell:open-external', async (e, url) => {
    if (!/^https?:/.test(String(url))) return fail('Nedozvoljena adresa.')
    await shell.openExternal(url)
    return ok({})
  })

  ipcMain.handle('shell:open-path', async (e, p) => {
    await shell.openPath(String(p))
    return ok({})
  })

  ipcMain.handle('shell:show-item', async (e, p) => {
    shell.showItemInFolder(String(p))
    return ok({})
  })

  /* --- integracija sa desnim klikom --- */
  ipcMain.handle('integration:status', async () => {
    const si = require('./shellIntegration')
    return ok(await si.status())
  })

  ipcMain.handle('integration:toggle', async (e, enable) => {
    const si = require('./shellIntegration')
    return enable ? si.install() : si.uninstall()
  })
}

function layoutSignature (layout) {
  const n = (layout.pages || []).reduce((a, p) => a + (p.items || []).length, 0)
  return [layout.paper, layout.orientation, n + 'sl'].join('-')
}

function friendlyOsName () {
  if (process.platform === 'win32') {
    const r = os.release()
    const major = parseInt(r.split('.')[0], 10)
    const build = parseInt(r.split('.')[2] || '0', 10)
    if (major === 10 && build >= 22000) return 'Windows 11'
    if (major === 10) return 'Windows 10'
    if (major === 6) {
      const minor = parseInt(r.split('.')[1], 10)
      if (minor === 1) return 'Windows 7'
      if (minor === 2) return 'Windows 8'
      if (minor === 3) return 'Windows 8.1'
    }
    return 'Windows ' + r
  }
  if (process.platform === 'linux') return 'Linux ' + os.release()
  return process.platform
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

app.whenReady().then(() => {
  log.info('PrintDoktor ' + APP_VERSION + ' — ' + friendlyOsName() + ' ' + process.arch +
    ' — Electron ' + process.versions.electron + (app.isPackaged ? ' (instalirano)' : ' (razvoj)'))
  nativeTheme.themeSource = 'light'
  registerIpc()
  updater.init()
  createWindow()

  const settings = store.getSettings()
  if (settings.autoUpdate !== false) updater.startAutoChecks()

  // Pri PRVOM pokretanju sami ukljucimo "Stampaj sa PrintDoktor" u desnom
  // kliku na sliku. Pise samo u HKCU pa ne trazi admin prava. Radi se
  // jednom; ako korisnik posle to iskljuci, ne vracamo mu ga.
  if (!settings.shellIntegrationTried) {
    setTimeout(async () => {
      try {
        const si = require('./shellIntegration')
        const st = await si.status()
        if (!st.installed) {
          const r = await si.install()
          log.info('Desni klik na sliku:', r.ok ? 'ukljucen automatski' : 'nije uspelo — ' + r.message)
        }
      } catch (e) {
        log.warn('Automatsko ukljucivanje desnog klika nije uspelo:', e && e.message)
      } finally {
        store.setSettings({ shellIntegrationTried: true })
      }
    }, 2500)
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  store.saveNow()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => store.saveNow())

process.on('uncaughtException', (err) => {
  log.error('uncaughtException', err)
})
