'use strict'
/**
 * Izvoz kompletnog dijagnostickog izvestaja u jedan tekstualni fajl.
 *
 * Svrha: kada nesto ne radi, korisnik posalje OVAJ fajl umesto da opisuje
 * problem recima. Sadrzi sve sto je potrebno da se problem razume bez
 * pristupa racunaru.
 */
const os = require('os')
const fs = require('fs')
const path = require('path')

function line (char, n) { return new Array((n || 72) + 1).join(char) }

function section (title) {
  return '\n' + line('=') + '\n' + title + '\n' + line('=') + '\n'
}

function sub (title) {
  return '\n' + title + '\n' + line('-', title.length) + '\n'
}

function kv (k, v) {
  return '  ' + String(k).padEnd(22) + ' : ' + (v == null || v === '' ? '—' : String(v)) + '\n'
}

/**
 * @param {object} ctx
 *   appInfo, scan (rezultat detect()), diag (rezultat runAll), jobs,
 *   supplies, settings, logTail
 */
function build (ctx) {
  const {
    appInfo = {}, scan = {}, diag = null, jobs = [],
    supplies = null, settings = {}, logTail = ''
  } = ctx || {}

  let out = ''

  out += 'PRINTDOKTOR — DIJAGNOSTICKI IZVESTAJ\n'
  out += line('=') + '\n'
  out += 'Napravljen: ' + new Date().toLocaleString('sr-RS') + '\n'
  out += 'Ovaj fajl mozes poslati kao prilog kada trazis pomoc.\n'

  /* ---------------- sistem ---------------- */
  out += section('1. SISTEM')
  out += kv('Verzija programa', appInfo.version)
  out += kv('Operativni sistem', appInfo.osName + ' (' + appInfo.osRelease + ')')
  out += kv('Arhitektura', appInfo.arch)
  out += kv('Racunar', appInfo.hostname)
  out += kv('Korisnik', appInfo.user)
  out += kv('Electron / Node', appInfo.electron + ' / ' + appInfo.node)
  out += kv('Instalirana verzija', appInfo.isPackaged ? 'da' : 'ne (razvojni rezim)')
  out += kv('SNMP dostupan', appInfo.snmp ? 'da' : 'ne')
  out += kv('Ukupno RAM', Math.round(os.totalmem() / 1073741824) + ' GB')

  /* ---------------- zakljucak ---------------- */
  if (diag) {
    out += section('2. ZAKLJUCAK DIJAGNOSTIKE')
    out += '  ' + diag.summary + '\n'
    out += kv('Ocena', diag.verdict)
    out += kv('Vreme provere', diag.ranAt)

    const errors = diag.checks.filter(c => c.status === 'error')
    const warns = diag.checks.filter(c => c.status === 'warn')
    out += kv('Gresaka', errors.length)
    out += kv('Upozorenja', warns.length)

    out += sub('Sve provere')
    diag.checks.forEach(c => {
      if (c.status === 'skip') {
        out += '  [ - ]  ' + c.title + ': ' + c.message + '\n'
        return
      }
      const mark = c.status === 'ok' ? 'OK ' : (c.status === 'error' ? 'GRE' : (c.status === 'warn' ? 'UPZ' : 'INF'))
      out += '  [' + mark + ']  ' + c.title + '\n'
      out += '         ' + c.message + '\n'
      if (c.explain) {
        out += String(c.explain).split('\n').map(l => '         ' + l).join('\n') + '\n'
      }
      if (c.fixes && c.fixes.length) {
        out += '         Ponudjene popravke: ' + c.fixes.map(f => f.label).join(' | ') + '\n'
      }
      out += '\n'
    })
  }

  /* ---------------- stampaci ---------------- */
  out += section('3. STAMPACI (' + (scan.printers || []).length + ')')
  ;(scan.printers || []).forEach((p, i) => {
    out += sub((i + 1) + '. ' + p.name)
    out += kv('Vrsta', p.virtual ? 'VIRTUELNI (pravi PDF)' : 'fizicki')
    out += kv('Stanje', p.statusText)
    out += kv('Greska uredjaja', p.errorText)
    out += kv('Ocena', p.health)
    out += kv('Veza', p.connection)
    out += kv('Adresa/host', p.host)
    out += kv('Port', p.port)
    out += kv('Drajver', p.driver)
    out += kv('Podrazumevani', p.isDefault ? 'da' : 'ne')
    out += kv('Offline', p.offline ? 'DA' : 'ne')
    out += kv('Pauziran', p.paused ? 'DA' : 'ne')
    out += kv('Deljeni', p.isShared ? 'da' : 'ne')
    if (p.usbDevice) {
      out += kv('USB uredjaj', p.usbDevice.name)
      out += kv('USB VID:PID', (p.usbDevice.vid || '?') + ':' + (p.usbDevice.pid || '?'))
      out += kv('USB kod greske', p.usbDevice.errorCode || 0)
    }
    out += kv('WMI status/ext', p.statusCode + ' / ' + (p.raw && p.raw.extStatus))
    out += kv('WMI errorState', p.errorState)
  })

  /* ---------------- USB ---------------- */
  out += section('4. USB UREDJAJI')
  out += sub('Uredjaji koji lice na stampac (' + (scan.usbDevices || []).length + ')')
  if (!(scan.usbDevices || []).length) out += '  (nema)\n'
  ;(scan.usbDevices || []).forEach(u => {
    out += '  • ' + u.name + '\n'
    out += '      VID:PID   ' + (u.vid || '?') + ':' + (u.pid || '?') + '\n'
    out += '      DeviceID  ' + u.deviceId + '\n'
    out += '      Greska    ' + (u.errorCode || 0) + (u.errorText ? ' — ' + u.errorText : '') + '\n'
  })

  out += sub('Uredjaji sa problemom (' + (scan.usbProblems || []).length + ')')
  if (!(scan.usbProblems || []).length) out += '  (nema)\n'
  ;(scan.usbProblems || []).forEach(u => {
    out += '  ! ' + u.name + '\n'
    out += '      Kod       ' + (u.errorCode || 0) + (u.errorText ? ' — ' + u.errorText : '') + '\n'
    out += '      Deskriptor' + (u.descriptorFailure ? ' NEUSPEO (znak loseg kabla/produzetka)' : ' ok') + '\n'
    out += '      DeviceID  ' + u.deviceId + '\n'
  })

  out += sub('USB kontroleri (' + (scan.usbControllers || []).length + ')')
  if (!(scan.usbControllers || []).length) out += '  (nema)\n'
  ;(scan.usbControllers || []).forEach(c => {
    out += '  \u2022 [' + String(c.generation).toUpperCase() + '] ' + c.name +
      (c.errorCode ? '   greska=' + c.errorCode : '') + '\n'
  })
  {
    const g = (scan.usbControllers || [])
    if (g.length && g.every(c => c.generation === 'xhci')) {
      out += '  NAPOMENA: samo xHCI (USB 3.x) kontroleri - nema starog EHCI.\n'
      out += '  USB 2.0 uredjaji idu kroz kompatibilni rezim, osetljiviji na slab signal.\n'
    }
  }

  out += sub('USB habovi (' + (scan.usbHubs || []).length + ')')
  if (!(scan.usbHubs || []).length) out += '  (nema)\n'
  ;(scan.usbHubs || []).forEach(h => {
    out += '  • ' + h.name + (h.external ? '  [SPOLJNI]' : '  [na maticnoj ploci]') +
      (h.errorCode ? '  greska=' + h.errorCode : '') + '\n'
  })

  /* ---------------- red za stampu ---------------- */
  out += section('5. RED ZA STAMPU (' + (jobs || []).length + ')')
  if (!(jobs || []).length) out += '  (prazan)\n'
  ;(jobs || []).forEach(j => {
    out += '  • ' + j.document + '\n'
    out += '      Stampac   ' + j.queue + '\n'
    out += '      Stanje    ' + j.status + (j.stuck ? '  [ZAGLAVLJEN]' : '') + '\n'
    out += '      Poslato   ' + (j.submittedAt || '—') + '\n'
  })

  /* ---------------- toner ---------------- */
  if (supplies) {
    out += section('6. TONER')
    out += kv('Izvor podatka', supplies.source)
    out += kv('Tacno ocitano', supplies.accurate ? 'da' : 'NE (procena)')
    if (supplies.reason) out += '  ' + supplies.reason + '\n'
    ;(supplies.supplies || []).forEach(s => {
      out += kv(s.name, (s.percent == null ? 'nepoznato' : s.percent + '%') + '  [' + s.state + ']')
    })
  }

  /* ---------------- drajveri ---------------- */
  out += section('7. INSTALIRANI DRAJVERI (' + (scan.drivers || []).length + ')')
  ;(scan.drivers || []).slice(0, 60).forEach(d => {
    out += '  • ' + d.name + (d.infName ? '   (' + d.infName + ')' : '') + '\n'
  })
  if ((scan.drivers || []).length > 60) {
    out += '  ... i jos ' + ((scan.drivers || []).length - 60) + '\n'
  }

  /* ---------------- podesavanja ---------------- */
  out += section('8. PODESAVANJA APLIKACIJE')
  Object.keys(settings || {}).forEach(k => { out += kv(k, settings[k]) })

  /* ---------------- log ---------------- */
  if (logTail) {
    out += section('9. POSLEDNJI ZAPISI IZ LOGA')
    out += logTail + '\n'
  }

  out += '\n' + line('=') + '\nKRAJ IZVESTAJA\n'
  return out
}

/** Poslednjih N linija log fajla */
function tailLog (logPath, lines = 80) {
  try {
    const txt = fs.readFileSync(logPath, 'utf8')
    return txt.split(/\r?\n/).slice(-lines).join('\n')
  } catch (e) {
    return '(log nije dostupan: ' + e.message + ')'
  }
}

function defaultFileName () {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return 'PrintDoktor-izvestaj-' +
    d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' +
    p(d.getHours()) + p(d.getMinutes()) + '.txt'
}

module.exports = { build, tailLog, defaultFileName }
