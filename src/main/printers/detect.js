'use strict'
/**
 * Detekcija stampaca na Windows (7 -> 11) i Linux sistemima.
 * Vraca ujednacen model bez obzira na platformu.
 */
const { run, which, psJson, IS_WIN, IS_LINUX } = require('../util/exec')

/* ------------------------------------------------------------------ */
/* Windows: WMI status kodovi -> ljudski jezik                         */
/* ------------------------------------------------------------------ */

const WIN_PRINTER_STATUS = {
  1: 'Ostalo', 2: 'Nepoznato', 3: 'Spreman', 4: 'Štampa', 5: 'Zagreva se',
  6: 'Zaustavljeno štampanje', 7: 'Nedostupan (offline)'
}

// Win32_Printer.ExtendedPrinterStatus
const WIN_EXT_STATUS = {
  1: 'Ostalo', 2: 'Nepoznato', 3: 'Spreman', 4: 'Štampa', 5: 'Zagreva se',
  6: 'Zaustavljeno štampanje', 7: 'Nedostupan (offline)', 8: 'Pauzirano', 9: 'Greška',
  10: 'Zauzet', 11: 'Nije dostupan', 12: 'Čeka', 13: 'Obrađuje',
  14: 'Pokreće se', 15: 'Štedljivi režim', 16: 'Isključen za štampu',
  17: 'U redu čekanja', 18: 'Nema tonera', 19: 'Nema papira',
  20: 'Ručno ubacivanje papira', 21: 'Zaglavljen papir', 22: 'Čeka papir'
}

// Win32_Printer.DetectedErrorState -> konkretan problem
const WIN_ERROR_STATE = {
  0: null,
  1: null, // Other
  2: null, // Unknown
  3: null, // OK
  4: 'Nema papira u fioci',
  5: 'Fioka za papir je prazna',
  6: 'Nema tonera / mastila',
  7: 'Toner ili mastilo je potrošen',
  8: 'Poklopac štampača je otvoren',
  9: 'Zaglavljen papir',
  10: 'Izlazna fioka je puna',
  11: 'Problem sa ulaznom fiokom',
  12: 'Potrošni materijal treba zameniti',
  13: 'Izlazna fioka je skoro puna',
  14: 'Ostalo je malo papira',
  15: 'Ostalo je malo tonera',
  16: 'Štampač nema dovoljno memorije',
  17: 'Nedostaje izlazni deo štampača'
}

const WIN_CM_ERROR = {
  0: null,
  1: 'Uređaj nije ispravno podešen',
  10: 'Uređaj ne može da se pokrene (Code 10) — najčešće nedostaje ili je pogrešan drajver',
  12: 'Uređaj nema dovoljno resursa (Code 12)',
  14: 'Potrebno je restartovati računar (Code 14)',
  18: 'Drajveri se moraju ponovo instalirati (Code 18)',
  19: 'Oštećen registry zapis uređaja (Code 19)',
  21: 'Windows uklanja uređaj (Code 21)',
  22: 'Uređaj je onemogućen (Code 22)',
  28: 'Drajveri za ovaj uređaj nisu instalirani (Code 28)',
  31: 'Windows ne može da učita drajver (Code 31)',
  43: 'Windows je zaustavio uređaj zbog prijavljenog problema (Code 43)',
  45: 'Uređaj trenutno nije povezan (Code 45)'
}

/* ------------------------------------------------------------------ */
/* WINDOWS                                                             */
/* ------------------------------------------------------------------ */

const PS_LIST_PRINTERS = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $ps = Get-CimInstance Win32_Printer } else { $ps = Get-WmiObject Win32_Printer }',
  '$ps | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name          = $_.Name',
  '    driverName    = $_.DriverName',
  '    portName      = $_.PortName',
  '    shareName     = $_.ShareName',
  '    serverName    = $_.ServerName',
  '    location      = $_.Location',
  '    comment       = $_.Comment',
  '    isDefault     = [bool]$_.Default',
  '    isShared      = [bool]$_.Shared',
  '    isNetwork     = [bool]$_.Network',
  '    isLocal       = [bool]$_.Local',
  '    workOffline   = [bool]$_.WorkOffline',
  '    status        = [int]$_.PrinterStatus',
  '    extStatus     = [int]$_.ExtendedPrinterStatus',
  '    errorState    = [int]$_.DetectedErrorState',
  '    printerState  = [int]$_.PrinterState',
  '    attributes    = [int]$_.Attributes',
  '    paperSizes    = @($_.PrinterPaperNames)',
  '    horizontalDpi = [int]$_.HorizontalResolution',
  '    verticalDpi   = [int]$_.VerticalResolution',
  '  }',
  '}'
].join('\n')

const PS_LIST_USB = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $d = Get-CimInstance Win32_PnPEntity } else { $d = Get-WmiObject Win32_PnPEntity }',
  '$d | Where-Object {',
  "  $_.PNPDeviceID -like 'USB*' -or $_.PNPClass -eq 'Printer' -or $_.PNPClass -eq 'USBPrint' -or $_.Service -eq 'usbprint'",
  '} | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name         = $_.Name',
  '    deviceId     = $_.PNPDeviceID',
  '    pnpClass     = $_.PNPClass',
  '    service      = $_.Service',
  '    manufacturer = $_.Manufacturer',
  '    devStatus    = $_.Status',
  '    errorCode    = [int]$_.ConfigManagerErrorCode',
  '    present      = [bool]$_.Present',
  '  }',
  '}'
].join('\n')

const PS_LIST_DRIVERS = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $d = Get-CimInstance Win32_PrinterDriver } else { $d = Get-WmiObject Win32_PrinterDriver }',
  '$d | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name              = $_.Name',
  '    version           = $_.Version',
  '    driverPath        = $_.DriverPath',
  '    infName           = $_.InfName',
  '    monitorName       = $_.MonitorName',
  '    supportedPlatform = $_.SupportedPlatform',
  '  }',
  '}'
].join('\n')

/**
 * USB habovi. Aktivni (pojacavajuci) produzetak se Windows-u prijavljuje
 * kao hab; pasivni produzni kabl je ELEKTRICNO NEVIDLJIV - njega nijedan
 * API ne prijavljuje, pa se na njega zakljucuje po potpisu greske.
 */
const PS_LIST_HUBS = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $h = Get-CimInstance Win32_USBHub } else { $h = Get-WmiObject Win32_USBHub }',
  '$h | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name     = $_.Name',
  '    deviceId = $_.DeviceID',
  '    devStatus= $_.Status',
  '    errorCode= [int]$_.ConfigManagerErrorCode',
  '  }',
  '}'
].join('\n')

/**
 * USB kontroleri. Bitno za dijagnostiku: moderne ploce imaju SAMO xHCI
 * (USB 3.x). USB 2.0 uredjaji tada idu kroz kompatibilni rezim USB 3
 * kontrolera, koji je osetljiviji na slab signal nego stari EHCI. Zato
 * kabl/produzetak koji je radio na Win7 masini ume da padne na novoj.
 */
const PS_LIST_CONTROLLERS = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $c = Get-CimInstance Win32_USBController } else { $c = Get-WmiObject Win32_USBController }',
  '$c | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name      = $_.Name',
  '    deviceId  = $_.DeviceID',
  '    errorCode = [int]$_.ConfigManagerErrorCode',
  '  }',
  '}'
].join('\n')

function controllerGeneration (name) {
  const n = String(name || '')
  if (/xhci|extensible|usb ?3|superspeed/i.test(n)) return 'xhci'
  if (/ehci|enhanced|usb ?2/i.test(n)) return 'ehci'
  if (/ohci|uhci|universal|open host/i.test(n)) return 'ohci'
  return 'unknown'
}

function parseUsbId (deviceId) {
  if (!deviceId) return {}
  const m = /VID_([0-9A-Fa-f]{4})&PID_([0-9A-Fa-f]{4})/.exec(deviceId)
  if (!m) return {}
  return { vid: m[1].toLowerCase(), pid: m[2].toLowerCase() }
}

const PRINTER_WORDS = /print|laserjet|deskjet|officejet|photosmart|envy|pixma|imageclass|stylus|ecotank|workforce|epson|canon|brother|samsung|lexmark|kyocera|xerox|ricoh|hewlett|zebra|dymo/i

/**
 * Potpis losee USB veze (predugacak kabl, produzetak, slab hab).
 * Windows tada ne uspe da procita deskriptor uredjaja i prijavi ga kao
 * "Unknown USB Device (Device Descriptor Request Failed)" ili slicno.
 */
const USB_DESCRIPTOR_FAIL = /unknown usb device|device descriptor request failed|set address failed|port reset failed|invalid configuration descriptor|nepoznat.*usb/i

async function detectWindows () {
  const [printers, usb, drivers, hubs, controllers] = await Promise.all([
    psJson(PS_LIST_PRINTERS),
    psJson(PS_LIST_USB),
    psJson(PS_LIST_DRIVERS),
    psJson(PS_LIST_HUBS),
    psJson(PS_LIST_CONTROLLERS)
  ])

  const usbDevices = (usb || []).map(d => {
    const ids = parseUsbId(d.deviceId)
    return {
      name: d.name || 'Nepoznat uređaj',
      deviceId: d.deviceId,
      pnpClass: d.pnpClass,
      service: d.service,
      manufacturer: d.manufacturer,
      present: d.present !== false,
      errorCode: d.errorCode || 0,
      errorText: WIN_CM_ERROR[d.errorCode] || null,
      vid: ids.vid || null,
      pid: ids.pid || null,
      // Windows nije uspeo da procita ko je uredjaj -> skoro uvek kabl/napajanje
      descriptorFailure: USB_DESCRIPTOR_FAIL.test(d.name || ''),
      looksLikePrinter: PRINTER_WORDS.test(d.name || '') ||
        d.pnpClass === 'Printer' || d.pnpClass === 'USBPrint' || d.service === 'usbprint'
    }
  })

  // Svi USB uredjaji u nevolji, ne samo stampaci: kada kabl/produzetak
  // pravi problem, obicno padne i nesto drugo na istoj magistrali.
  const usbProblems = usbDevices.filter(u => u.descriptorFailure || (u.errorCode && u.errorCode !== 0))

  // PAZNJA: Win32_USBHub vraca i "USB Composite Device" (obicne uredjaje
  // sa vise funkcija - mis, tastatura, stampac). Oni NISU habovi. Spoljni
  // hab mora da ima "hub" u imenu i da nije root hab maticne ploce.
  const usbHubs = (hubs || [])
    .filter(h => /hub/i.test(String(h.name || '')))
    .map(h => ({
      name: h.name || 'USB hab',
      deviceId: h.deviceId,
      errorCode: h.errorCode || 0,
      external: !/ROOT_HUB/i.test(String(h.deviceId || ''))
    }))

  const list = (printers || []).map(p => {
    const errorText = WIN_ERROR_STATE[p.errorState] || null
    // ExtendedPrinterStatus 1/2 = Other/Unknown -> tada je PrinterStatus pouzdaniji
    const statusText = (p.extStatus > 2 ? WIN_EXT_STATUS[p.extStatus] : null) ||
      WIN_PRINTER_STATUS[p.status] || 'Nepoznato'
    const offline = !!p.workOffline || p.status === 7 || p.extStatus === 7
    const usbMatch = matchUsb(usbDevices, p.name) || matchUsb(usbDevices, p.driverName)

    return {
      id: p.name,
      name: p.name,
      driver: p.driverName || null,
      port: p.portName || null,
      connection: classifyConnection(p.portName, p.isNetwork),
      host: extractHost(p.portName) || extractHost(p.location),
      isDefault: !!p.isDefault,
      isShared: !!p.isShared,
      isNetwork: !!p.isNetwork,
      offline,
      paused: ((p.printerState || 0) & 1) === 1 || p.extStatus === 8,
      statusCode: p.status,
      statusText,
      errorState: p.errorState,
      errorText,
      health: computeHealth({ offline, errorText, statusText }),
      paperSizes: Array.isArray(p.paperSizes) ? p.paperSizes.filter(Boolean) : [],
      dpi: p.horizontalDpi ? { x: p.horizontalDpi, y: p.verticalDpi } : null,
      location: p.location || null,
      comment: p.comment || null,
      usbDevice: usbMatch,
      raw: p
    }
  })

  const usbControllers = (controllers || []).map(c => ({
    name: c.name || 'USB kontroler',
    deviceId: c.deviceId,
    errorCode: c.errorCode || 0,
    generation: controllerGeneration(c.name)
  }))

  return {
    platform: 'win32',
    printers: list,
    usbDevices: usbDevices.filter(u => u.looksLikePrinter),
    usbProblems,
    usbHubs,
    usbControllers,
    drivers: (drivers || []).map(d => ({
      name: String(d.name || '').split(',')[0],
      full: d.name,
      infName: d.infName,
      version: d.version,
      platform: d.supportedPlatform
    }))
  }
}

function matchUsb (usbDevices, label) {
  if (!label) return null
  const key = normalize(label)
  if (key.length < 5) return null
  return usbDevices.find(u => {
    if (!u.looksLikePrinter) return false
    const un = normalize(u.name)
    return un.indexOf(key.slice(0, 10)) >= 0 || key.indexOf(un.slice(0, 10)) >= 0
  }) || null
}

/* ------------------------------------------------------------------ */
/* LINUX (CUPS)                                                        */
/* ------------------------------------------------------------------ */

function parseLpstatPrinters (txt) {
  // "printer HP_LaserJet_P1005 is idle.  enabled since ..."
  const out = []
  const lines = String(txt || '').split(/\r?\n/)
  for (const line of lines) {
    const m = /^printer\s+(\S+)\s+(?:is\s+)?(.*)$/.exec(line.trim())
    if (m) out.push({ name: m[1], state: m[2].replace(/\.$/, '').trim() })
  }
  return out
}

async function detectLinux () {
  const hasLpstat = await which('lpstat')
  if (!hasLpstat) {
    return {
      platform: 'linux',
      printers: [],
      usbDevices: [],
      drivers: [],
      warning: 'CUPS alati (lpstat) nisu pronađeni. Instaliraj paket "cups-client".'
    }
  }

  const [pAll, pDefault, pAccept, lsusb, ppds] = await Promise.all([
    run('lpstat', ['-p']),
    run('lpstat', ['-d']),
    run('lpstat', ['-a']),
    run('lsusb', []),
    run('lpinfo', ['-v'])
  ])

  const defMatch = /system default destination:\s*(\S+)/i.exec(pDefault.stdout)
  const defName = defMatch ? defMatch[1] : null
  const parsed = parseLpstatPrinters(pAll.stdout)
  const acceptingTxt = pAccept.stdout || ''

  const details = {}
  for (const p of parsed) {
    const r = await run('lpstat', ['-v', p.name])
    const um = /device for [^:]+:\s*(.+)/.exec(r.stdout)
    details[p.name] = { uri: um ? um[1].trim() : null }
  }

  const usbDevices = String(lsusb.stdout || '').split(/\r?\n/).map(line => {
    const m = /Bus (\d+) Device (\d+): ID ([0-9a-fA-F]{4}):([0-9a-fA-F]{4})\s*(.*)/.exec(line)
    if (!m) return null
    const label = (m[5] || '').trim()
    return {
      name: label || (m[3] + ':' + m[4]),
      deviceId: 'usb:' + m[3] + ':' + m[4],
      vid: m[3].toLowerCase(),
      pid: m[4].toLowerCase(),
      present: true,
      errorCode: 0,
      errorText: null,
      looksLikePrinter: PRINTER_WORDS.test(label)
    }
  }).filter(Boolean)

  const printers = parsed.map(p => {
    const state = p.state.toLowerCase()
    const disabled = /disabled/.test(state)
    const accepting = new RegExp(escapeRe(p.name) + '\\s+accepting', 'i').test(acceptingTxt)
    const errorText = extractLinuxError(p.state)
    const uri = details[p.name] ? details[p.name].uri : null
    return {
      id: p.name,
      name: p.name,
      driver: null,
      port: uri,
      connection: classifyConnection(uri, false),
      host: extractHost(uri),
      isDefault: p.name === defName,
      isShared: false,
      isNetwork: /^(ipp|ipps|socket|http|https|lpd|dnssd)/.test(uri || ''),
      offline: disabled,
      paused: /paused|stopped/.test(state) || !accepting,
      statusCode: /idle/.test(state) ? 3 : (/printing/.test(state) ? 4 : 2),
      statusText: /idle/.test(state) ? 'Spreman' : (/printing/.test(state) ? 'Štampa' : p.state),
      errorState: errorText ? 9 : 0,
      errorText,
      health: computeHealth({ offline: disabled, errorText, statusText: p.state }),
      paperSizes: [],
      dpi: null,
      location: null,
      comment: p.state,
      usbDevice: usbDevices.find(u => u.looksLikePrinter) || null,
      raw: p
    }
  })

  const drivers = String(ppds.stdout || '').split(/\r?\n/)
    .filter(l => /^(direct|network|serial|usb|file)/.test(l))
    .map(l => ({ name: l.trim(), full: l.trim(), infName: null, version: null, platform: 'linux' }))

  return {
    platform: 'linux',
    printers,
    usbDevices: usbDevices.filter(u => u.looksLikePrinter),
    drivers
  }
}

function escapeRe (s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function extractLinuxError (stateText) {
  const t = String(stateText || '').toLowerCase()
  if (/out of paper|media-empty/.test(t)) return 'Nema papira'
  if (/marker-supply-empty|toner-empty/.test(t)) return 'Toner je prazan'
  if (/marker-supply-low|toner-low/.test(t)) return 'Ostalo je malo tonera'
  if (/cover|door-open/.test(t)) return 'Poklopac štampača je otvoren'
  if (/jam/.test(t)) return 'Zaglavljen papir'
  if (/offline|unable to connect|not connected/.test(t)) return 'Štampač nije povezan'
  if (/filter failed/.test(t)) return 'Greška u drajveru (filter failed) — najčešće nedostaje firmware ili je pogrešan PPD'
  return null
}

/* ------------------------------------------------------------------ */
/* Zajednicko                                                          */
/* ------------------------------------------------------------------ */

/**
 * Da li je adresa IPv6 "link-local" (pocinje sa fe80::).
 *
 * Windows ume da doda stampac preko WSD-a bas na ovakvu adresu. Ona vazi
 * samo unutar jednog mreznog segmenta, menja se, i vezana je za konkretan
 * mrezni adapter (zato joj treba %scope). Kada korisnik vidi "fe80" u
 * imenu ili portu stampaca, to je znak da stampac NIJE uredno dodat.
 */
function isLinkLocal (host) {
  return /^fe80:/i.test(String(host || ''))
}

/** Izvlaci IP ili hostname iz porta / URI-ja (za SNMP i mrezne provere) */
function extractHost (s) {
  const t = String(s || '')
  const ip = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})/.exec(t)
  if (ip) return ip[1]
  // IPv6 u uglastim zagradama: http://[fe80::1%12]:3911/
  const v6b = /\[([0-9a-f:]+(?:%[0-9a-z]+)?)\]/i.exec(t)
  if (v6b) return v6b[1]
  // goli fe80:: oblik (npr. u imenu porta)
  const v6 = /(fe80:[0-9a-f:]*[0-9a-f](?:%[0-9a-z]+)?)/i.exec(t)
  if (v6) return v6[1]
  const uri = /^(?:ipp|ipps|http|https|socket|lpd):\/\/([^/:]+)/i.exec(t)
  if (uri) return uri[1]
  const unc = /^\\\\([^\\]+)/.exec(t)
  if (unc) return unc[1]
  return null
}

function classifyConnection (port, isNetwork) {
  const p = String(port || '').toLowerCase()
  if (!p) return 'nepoznato'
  if (/^usb|usbprint|^dot4|^hpfax/.test(p)) return 'USB'
  if (/^wsd/.test(p)) return 'Mreža (WSD)'
  if (/^(ipp|ipps|http|https)/.test(p)) return 'Mreža (IPP)'
  if (/^socket|9100|_tcp|^ip_/.test(p)) return 'Mreža (TCP/IP)'
  if (/^lpd/.test(p)) return 'Mreža (LPD)'
  if (/^dnssd/.test(p)) return 'Mreža (AirPrint)'
  if (/^\\\\/.test(p) || isNetwork) return 'Deljeni (mreža)'
  if (/^lpt|^com\d/.test(p)) return 'Paralelni/Serijski'
  if (/^file:|^nul|portprnt|pdf|xps|onenote|fax/.test(p)) return 'Virtuelni'
  return 'Ostalo'
}

function computeHealth (o) {
  if (o.errorText) return 'error'
  if (o.offline) return 'offline'
  if (/pauz|paused|stopped|greška|greska/i.test(o.statusText || '')) return 'warn'
  return 'ok'
}

function normalize (s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Virtuelni stampac (PDF/XPS/Fax) - nije hardver */
function isVirtual (printer) {
  const blob = (printer.name || '') + ' ' + (printer.driver || '') + ' ' + (printer.port || '')
  return /pdf|xps|onenote|fax|microsoft print to|send to onenote|cups-pdf|virtual|remote desktop/i.test(blob)
}

async function detect () {
  let result
  if (IS_WIN) result = await detectWindows()
  else if (IS_LINUX) result = await detectLinux()
  else result = { platform: process.platform, printers: [], usbDevices: [], drivers: [], warning: 'Ova platforma nije podržana.' }

  result.printers.forEach(p => { p.virtual = isVirtual(p) })
  result.physical = result.printers.filter(p => !p.virtual)
  // Linux i nepodrzane platforme nemaju ove liste - normalizuj da
  // potrosaci nikad ne moraju da proveravaju postojanje.
  result.usbProblems = result.usbProblems || []
  result.usbHubs = result.usbHubs || []
  result.usbControllers = result.usbControllers || []
  result.scannedAt = new Date().toISOString()
  return result
}

module.exports = {
  detect,
  detectWindows,
  detectLinux,
  classifyConnection,
  isVirtual,
  extractHost,
  isLinkLocal,
  controllerGeneration,
  WIN_ERROR_STATE,
  WIN_CM_ERROR,
  WIN_EXT_STATUS
}
