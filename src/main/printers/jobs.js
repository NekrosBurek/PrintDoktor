'use strict'
/**
 * Red za stampu (trenutni poslovi) + istorija.
 */
const { run, psJson, powershellElevated, runElevated, IS_WIN, IS_LINUX } = require('../util/exec')

const WIN_JOB_STATUS = {
  Printing: 'Štampa se',
  Paused: 'Pauziran',
  Error: 'Greška',
  Deleting: 'Briše se',
  Spooling: 'Priprema se',
  Offline: 'Štampač nedostupan',
  PaperOut: 'Nema papira',
  Printed: 'Odštampan',
  Deleted: 'Obrisan',
  'Blocked DeviceQueue': 'Blokiran red za štampu',
  'User Intervention Req': 'Potrebna intervencija korisnika',
  Restart: 'Ponovo pokrenut'
}

const PS_JOBS = [
  '$useCim = $null -ne (Get-Command Get-CimInstance -EA SilentlyContinue)',
  'if ($useCim) { $j = Get-CimInstance Win32_PrintJob } else { $j = Get-WmiObject Win32_PrintJob }',
  '$j | ForEach-Object {',
  '  New-Object PSObject -Property @{',
  '    jobId       = [int]$_.JobId',
  '    printer     = $_.DriverName',
  '    queue       = ($_.Name -split ",")[0]',
  '    document    = $_.Document',
  '    owner       = $_.Owner',
  '    status      = $_.JobStatus',
  '    statusMask  = [int]$_.StatusMask',
  '    pages       = [int]$_.TotalPages',
  '    pagesPrinted= [int]$_.PagesPrinted',
  '    size        = [int]$_.Size',
  '    submitted   = $(try { $_.TimeSubmitted.ToString("o") } catch { [string]$_.TimeSubmitted })',
  '    elapsed     = $_.ElapsedTime',
  '  }',
  '}'
].join('\n')

async function currentJobs (printerName) {
  if (IS_WIN) {
    const rows = await psJson(PS_JOBS)
    return (rows || [])
      .filter(j => !printerName || String(j.queue || '').toLowerCase() === String(printerName).toLowerCase())
      .map(j => ({
        id: String(j.jobId),
        queue: j.queue,
        document: j.document || '(bez naziva)',
        owner: j.owner,
        status: WIN_JOB_STATUS[j.status] || j.status || 'U redu čekanja',
        rawStatus: j.status,
        pages: j.pages || null,
        pagesPrinted: j.pagesPrinted || 0,
        sizeBytes: j.size || null,
        submittedAt: j.submitted || null,
        stuck: isStuck(j)
      }))
  }

  if (IS_LINUX) {
    const r = await run('lpstat', printerName ? ['-o', printerName] : ['-o'], { timeout: 15000 })
    return parseLpJobs(r.stdout, false)
  }
  return []
}

function isStuck (j) {
  const s = String(j.status || '')
  if (/Error|Offline|PaperOut|Blocked|User Intervention/i.test(s)) return true
  if (!j.submitted) return false
  const age = Date.now() - new Date(j.submitted).getTime()
  return age > 5 * 60 * 1000 && (j.pagesPrinted || 0) === 0
}

function parseLpJobs (txt, completed) {
  const out = []
  const lines = String(txt || '').split(/\r?\n/).filter(Boolean)
  for (const line of lines) {
    // "HP_P1005-12  nekro  1024  Fri 29 Aug 2026 10:00:00 AM CEST"
    const m = /^(\S+?)-(\d+)\s+(\S+)\s+(\d+)\s+(.*)$/.exec(line.trim())
    if (!m) continue
    out.push({
      id: m[1] + '-' + m[2],
      queue: m[1],
      document: '(CUPS posao ' + m[2] + ')',
      owner: m[3],
      status: completed ? 'Odštampan' : 'U redu čekanja',
      rawStatus: completed ? 'completed' : 'pending',
      pages: null,
      pagesPrinted: 0,
      sizeBytes: parseInt(m[4], 10) || null,
      submittedAt: parseDateLoose(m[5]),
      stuck: false
    })
  }
  return out
}

function parseDateLoose (s) {
  const d = new Date(String(s).replace(/\s+[A-Z]{2,5}$/, ''))
  return isNaN(d.getTime()) ? null : d.toISOString()
}

/** Istorija iz sistema (Linux/CUPS je pamti; Windows po pravilu ne) */
async function systemHistory (printerName, limit = 50) {
  if (IS_LINUX) {
    const r = await run('lpstat', ['-W', 'completed', '-o'].concat(printerName ? [printerName] : []), { timeout: 20000 })
    return parseLpJobs(r.stdout, true).slice(0, limit)
  }
  if (IS_WIN) {
    // Radi samo ako je ukljucen "PrintService/Operational" log
    const rows = await psJson([
      'try {',
      '  Get-WinEvent -FilterHashtable @{LogName="Microsoft-Windows-PrintService/Operational"; Id=307} -MaxEvents ' + Number(limit) + ' -EA Stop |',
      '  ForEach-Object {',
      '    $x = [xml]$_.ToXml()',
      '    $d = @{}',
      '    foreach ($n in $x.Event.UserData.DocumentPrinted.ChildNodes) { $d[$n.Name] = $n.InnerText }',
      '    New-Object PSObject -Property @{',
      '      time = $_.TimeCreated.ToString("o")',
      '      document = $d["Param2"]',
      '      user = $d["Param3"]',
      '      queue = $d["Param5"]',
      '      pages = $d["Param8"]',
      '    }',
      '  }',
      '} catch { }'
    ].join('\n'))
    return (rows || [])
      .filter(r => !printerName || String(r.queue || '').toLowerCase() === String(printerName).toLowerCase())
      .map(r => ({
        id: 'evt-' + r.time,
        queue: r.queue,
        document: r.document || '(bez naziva)',
        owner: r.user,
        status: 'Odštampan',
        pages: parseInt(r.pages, 10) || null,
        submittedAt: r.time,
        source: 'eventlog'
      }))
  }
  return []
}

/** Da li je Windows log istorije stampe ukljucen */
async function historyLogEnabled () {
  if (!IS_WIN) return true
  const rows = await psJson('$l = Get-WinEvent -ListLog "Microsoft-Windows-PrintService/Operational" -EA SilentlyContinue; if ($l) { New-Object PSObject -Property @{ enabled = [bool]$l.IsEnabled } }')
  return !!(rows && rows[0] && rows[0].enabled)
}

/** Ukljuci Windows log istorije stampe (trazi admin prava) */
async function enableHistoryLog () {
  if (!IS_WIN) return { ok: true, message: 'Na Linux-u CUPS već čuva istoriju.' }
  const r = await powershellElevated([
    '$log = "Microsoft-Windows-PrintService/Operational"',
    '$cfg = New-Object System.Diagnostics.Eventing.Reader.EventLogConfiguration $log',
    '$cfg.IsEnabled = $true',
    '$cfg.SaveChanges()',
    '"OK"'
  ].join('\n'), { timeout: 60000 })
  return {
    ok: r.ok,
    message: r.ok
      ? 'Istorija štampe je uključena. Od sada će se beležiti svaki odštampan dokument.'
      : 'Nije uspelo uključivanje istorije (potrebna su administratorska prava).'
  }
}

/* ---------------- akcije nad redom za stampu ---------------- */

async function cancelJob (queue, jobId) {
  if (IS_WIN) {
    const r = await powershellElevated([
      '$id = ' + parseInt(String(jobId).replace(/\D/g, ''), 10),
      'if (Get-Command Remove-PrintJob -EA SilentlyContinue) {',
      '  Remove-PrintJob -PrinterName ' + psq(queue) + ' -ID $id -EA Stop',
      '} else {',
      '  $j = Get-WmiObject Win32_PrintJob | Where-Object { $_.JobId -eq $id }',
      '  if ($j) { $j.Delete() }',
      '}',
      '"OK"'
    ].join('\n'))
    return { ok: r.ok, message: r.ok ? 'Posao je otkazan.' : 'Otkazivanje nije uspelo.' }
  }
  const r = await run('cancel', [String(jobId)], { timeout: 20000 })
  return { ok: r.ok, message: r.ok ? 'Posao je otkazan.' : (r.stderr || 'Otkazivanje nije uspelo.') }
}

async function clearQueue (queue) {
  if (IS_WIN) {
    const r = await powershellElevated([
      'if (Get-Command Get-PrintJob -EA SilentlyContinue) {',
      '  Get-PrintJob -PrinterName ' + psq(queue) + ' -EA SilentlyContinue | Remove-PrintJob -EA SilentlyContinue',
      '} else {',
      '  Get-WmiObject Win32_PrintJob | Where-Object { ($_.Name -split ",")[0] -eq ' + psq(queue) + ' } | ForEach-Object { $_.Delete() }',
      '}',
      '"OK"'
    ].join('\n'))
    return { ok: r.ok, message: r.ok ? 'Red za štampu je ispražnjen.' : 'Nije uspelo pražnjenje reda.' }
  }
  const r = await runElevated('cancel', ['-a', queue], { timeout: 30000 })
  return { ok: r.ok, message: r.ok ? 'Red za štampu je ispražnjen.' : (r.stderr || 'Nije uspelo.') }
}

async function pauseResume (queue, pause) {
  if (IS_WIN) {
    const r = await powershellElevated([
      'if (Get-Command Suspend-PrintJob -EA SilentlyContinue) {',
      (pause ? '  Suspend-Printer' : '  Resume-Printer') + ' -Name ' + psq(queue) + ' -EA SilentlyContinue',
      '}',
      '$p = Get-WmiObject Win32_Printer | Where-Object { $_.Name -eq ' + psq(queue) + ' }',
      'if ($p) { ' + (pause ? '$p.Pause()' : '$p.Resume()') + ' }',
      '"OK"'
    ].join('\n'))
    return { ok: r.ok, message: r.ok ? (pause ? 'Štampač je pauziran.' : 'Štampač je nastavljen.') : 'Nije uspelo.' }
  }
  const r = await runElevated(pause ? 'cupsdisable' : 'cupsenable', [queue], { timeout: 20000 })
  return { ok: r.ok, message: r.ok ? (pause ? 'Štampač je pauziran.' : 'Štampač je nastavljen.') : (r.stderr || 'Nije uspelo.') }
}

function psq (s) {
  return "'" + String(s).replace(/'/g, "''") + "'"
}

module.exports = {
  currentJobs,
  systemHistory,
  historyLogEnabled,
  enableHistoryLog,
  cancelJob,
  clearQueue,
  pauseResume
}
