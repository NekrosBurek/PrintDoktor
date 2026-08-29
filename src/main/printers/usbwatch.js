'use strict'
/**
 * Zivo pracenje USB porta.
 *
 * Svrha: dok korisnik menja kabl, port ili sklanja produzetak, aplikacija
 * odmah javlja rezultat — bez klikanja na "proveri ponovo". To pretvara
 * dosadno pogadjanje u merenje: promeni jednu stvar, vidi ishod.
 */
const { psJson, IS_WIN } = require('../util/exec')

const PS_SNAPSHOT = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $d = Get-CimInstance Win32_PnPEntity } else { $d = Get-WmiObject Win32_PnPEntity }',
  '$d | Where-Object {',
  "  $_.PNPDeviceID -like 'USB*' -or $_.PNPClass -eq 'Printer' -or $_.PNPClass -eq 'USBPrint' -or $_.Service -eq 'usbprint'",
  '} | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    name      = $_.Name',
  '    deviceId  = $_.PNPDeviceID',
  '    pnpClass  = $_.PNPClass',
  '    service   = $_.Service',
  '    errorCode = [int]$_.ConfigManagerErrorCode',
  '  }',
  '}'
].join('\n')

const DESCRIPTOR_FAIL = /unknown usb device|device descriptor request failed|set address failed|port reset failed|invalid configuration descriptor/i
const PRINTER_WORDS = /print|laserjet|deskjet|officejet|pixma|epson|canon|brother|samsung|lexmark|kyocera|xerox|ricoh|hewlett|zebra|dymo/i

const CM_ERROR = {
  1: 'Uređaj nije ispravno podešen',
  10: 'Code 10 — uređaj ne može da se pokrene',
  12: 'Code 12 — nema dovoljno resursa',
  14: 'Code 14 — potreban restart računara',
  18: 'Code 18 — drajveri se moraju reinstalirati',
  19: 'Code 19 — oštećen registry zapis',
  21: 'Code 21 — Windows uklanja uređaj',
  22: 'Code 22 — uređaj je onemogućen',
  28: 'Code 28 — drajveri nisu instalirani',
  31: 'Code 31 — Windows ne može da učita drajver',
  43: 'Code 43 — Windows je zaustavio uređaj',
  45: 'Code 45 — uređaj trenutno nije povezan'
}

async function snapshot () {
  if (!IS_WIN) return { supported: false, devices: [], verdict: 'skip' }

  const rows = await psJson(PS_SNAPSHOT, { timeout: 20000 })
  const devices = (rows || []).map(d => {
    const name = d.name || 'Nepoznat uređaj'
    const err = d.errorCode || 0
    return {
      name,
      deviceId: d.deviceId,
      errorCode: err,
      errorText: CM_ERROR[err] || null,
      descriptorFailure: DESCRIPTOR_FAIL.test(name),
      isPrinter: PRINTER_WORDS.test(name) || d.pnpClass === 'Printer' ||
        d.pnpClass === 'USBPrint' || d.service === 'usbprint'
    }
  })

  const failing = devices.filter(d => d.descriptorFailure || d.errorCode)
  const printers = devices.filter(d => d.isPrinter && !d.errorCode && !d.descriptorFailure)

  let verdict, headline
  if (failing.some(d => d.descriptorFailure)) {
    verdict = 'fail'
    headline = 'Windows i dalje ne prepoznaje uređaj na USB portu.'
  } else if (failing.length) {
    verdict = 'warn'
    headline = 'Uređaj je prepoznat, ali javlja grešku: ' + (failing[0].errorText || 'nepoznata')
  } else if (printers.length) {
    verdict = 'ok'
    headline = 'Štampač je ispravno prepoznat: ' + printers[0].name
  } else {
    verdict = 'none'
    headline = 'Nijedan USB štampač trenutno nije povezan.'
  }

  return {
    supported: true,
    verdict,
    headline,
    at: new Date().toISOString(),
    devices: failing.concat(printers),
    counts: {
      ukupno: devices.length,
      stampaca: printers.length,
      problematicnih: failing.length
    },
    // otisak stanja — po njemu se prepoznaje da se nesto promenilo
    fingerprint: devices
      .map(d => d.deviceId + ':' + d.errorCode)
      .sort()
      .join('|')
  }
}

/* ------------------------------------------------------------------ */

let timer = null
let lastPrint = null

/**
 * Pokrece pracenje. onChange se zove SAMO kada se stanje stvarno promeni,
 * da UI ne trepce svake tri sekunde bez razloga.
 */
function start (onChange, intervalMs) {
  stop()
  const tick = async () => {
    try {
      const snap = await snapshot()
      if (snap.fingerprint !== lastPrint) {
        const previous = lastPrint
        lastPrint = snap.fingerprint
        snap.changed = previous !== null
        onChange(snap)
      }
    } catch (e) { /* tiho — pracenje ne sme da srusi aplikaciju */ }
  }
  tick()
  timer = setInterval(tick, intervalMs || 3000)
  return true
}

function stop () {
  if (timer) { clearInterval(timer); timer = null }
  lastPrint = null
}

module.exports = { snapshot, start, stop }
