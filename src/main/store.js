'use strict'
/**
 * Jednostavno skladiste podesavanja i istorije (JSON u userData folderu).
 * Bez dodatnih zavisnosti - radi identicno na Win7 i Linux-u.
 */
const fs = require('fs')
const path = require('path')
const { app } = require('electron')

const DEFAULTS = {
  version: 1,
  settings: {
    language: 'sr',
    advancedMode: false,
    autoUpdate: true,
    lastPrinter: null,
    snmpCommunity: 'public',
    defaultPaper: 'A4',
    defaultCopies: 1,
    defaultMarginMm: 10,
    theme: 'light',
    // Desni klik na sliku se ukljucuje sam pri prvom pokretanju.
    // Ovo pamti da smo to vec probali, da ne gnjavimo korisnika ako ga iskljuci.
    shellIntegrationTried: false
  },
  /** brojaci strana po stampacu: { [printerName]: { pagesPrinted, pagesSinceCartridge, cartridgeChangedAt } } */
  counters: {},
  /** nasa sopstvena istorija stampanja (uvek radi, i na Windows-u gde sistem ne belezi) */
  history: [],
  /** poslednje poznato stanje tonera po stampacu */
  supplies: {}
}

let cache = null
let filePath = null

function file () {
  if (!filePath) filePath = path.join(app.getPath('userData'), 'printdoktor.json')
  return filePath
}

function load () {
  if (cache) return cache
  try {
    const raw = fs.readFileSync(file(), 'utf8')
    const parsed = JSON.parse(raw)
    cache = deepMerge(clone(DEFAULTS), parsed)
  } catch (e) {
    cache = clone(DEFAULTS)
  }
  return cache
}

let saveTimer = null
function save () {
  if (saveTimer) clearTimeout(saveTimer)
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true })
      fs.writeFileSync(file(), JSON.stringify(cache, null, 2), 'utf8')
    } catch (e) { /* tiho */ }
  }, 250)
}

function saveNow () {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true })
    fs.writeFileSync(file(), JSON.stringify(cache, null, 2), 'utf8')
  } catch (e) {}
}

/* --------------------------- API --------------------------- */

function getSettings () {
  return clone(load().settings)
}

function setSettings (patch) {
  const s = load()
  s.settings = { ...s.settings, ...patch }
  save()
  return clone(s.settings)
}

function getCounter (printerName) {
  const s = load()
  if (!s.counters[printerName]) {
    s.counters[printerName] = {
      pagesPrinted: 0,
      pagesSinceCartridge: 0,
      cartridgeChangedAt: null
    }
  }
  return clone(s.counters[printerName])
}

function addPages (printerName, pages) {
  const s = load()
  const c = s.counters[printerName] || { pagesPrinted: 0, pagesSinceCartridge: 0, cartridgeChangedAt: null }
  c.pagesPrinted += pages
  c.pagesSinceCartridge += pages
  s.counters[printerName] = c
  save()
  return clone(c)
}

function resetCartridge (printerName) {
  const s = load()
  const c = s.counters[printerName] || { pagesPrinted: 0, pagesSinceCartridge: 0, cartridgeChangedAt: null }
  c.pagesSinceCartridge = 0
  c.cartridgeChangedAt = new Date().toISOString()
  s.counters[printerName] = c
  save()
  return clone(c)
}

/**
 * Zapis u nasu istoriju. Cuva i "recept" (raspored slika) da bi
 * korisnik mogao da ponovi isto stampanje jednim klikom.
 */
function addHistory (entry) {
  const s = load()
  s.history.unshift({
    id: 'h' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
    at: new Date().toISOString(),
    ...entry
  })
  if (s.history.length > 300) s.history.length = 300
  save()
  return s.history[0]
}

function getHistory (limit = 100, printerName) {
  const s = load()
  let h = s.history
  if (printerName) h = h.filter(x => x.printer === printerName)
  return clone(h.slice(0, limit))
}

function removeHistory (id) {
  const s = load()
  const i = s.history.findIndex(x => x.id === id)
  if (i >= 0) { s.history.splice(i, 1); save(); return true }
  return false
}

function clearHistory () {
  const s = load()
  s.history = []
  save()
}

function setSupplies (printerName, data) {
  const s = load()
  s.supplies[printerName] = { at: new Date().toISOString(), data }
  save()
}

function getSupplies (printerName) {
  const s = load()
  return s.supplies[printerName] || null
}

/**
 * Predlog "sta da stampam" - na osnovu istorije.
 * Vraca najcesce koriscene rasporede + one koje korisnik nije skoro stampao.
 */
function suggestions (printerName, limit = 6) {
  const h = getHistory(200, printerName)
  if (!h.length) return []

  const groups = {}
  for (const item of h) {
    const key = item.signature || (item.title || 'bez naziva')
    if (!groups[key]) {
      groups[key] = { key, count: 0, last: item.at, sample: item }
    }
    groups[key].count++
    if (item.at > groups[key].last) { groups[key].last = item.at; groups[key].sample = item }
  }

  const now = Date.now()
  return Object.values(groups)
    .map(g => {
      const daysAgo = Math.round((now - new Date(g.last).getTime()) / 86400000)
      let reason
      if (g.count >= 3 && daysAgo >= 14) reason = 'Štampaš ovo često, a nisi već ' + daysAgo + ' dana'
      else if (g.count >= 3) reason = 'Štampaš ovo često (' + g.count + ' puta)'
      else if (daysAgo >= 30) reason = 'Poslednji put pre ' + daysAgo + ' dana'
      else reason = 'Štampano ' + g.count + (g.count === 1 ? ' put' : ' puta')
      return {
        title: g.sample.title || 'Bez naziva',
        reason,
        count: g.count,
        daysAgo,
        score: g.count * 10 - Math.min(daysAgo, 60) / 10,
        entry: g.sample
      }
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}

/* --------------------------- util --------------------------- */

function clone (o) { return JSON.parse(JSON.stringify(o)) }

function deepMerge (base, patch) {
  for (const k of Object.keys(patch || {})) {
    if (patch[k] && typeof patch[k] === 'object' && !Array.isArray(patch[k]) &&
        base[k] && typeof base[k] === 'object' && !Array.isArray(base[k])) {
      deepMerge(base[k], patch[k])
    } else {
      base[k] = patch[k]
    }
  }
  return base
}

module.exports = {
  getSettings, setSettings,
  getCounter, addPages, resetCartridge,
  addHistory, getHistory, removeHistory, clearHistory,
  setSupplies, getSupplies,
  suggestions,
  saveNow,
  path: file
}
