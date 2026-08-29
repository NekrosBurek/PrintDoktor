'use strict'
/**
 * Izvrsavanje recepata za instalaciju drajvera.
 * Svaki recept vraca {ok, steps:[{label, ok, detail}], message}
 */
const fs = require('fs')
const path = require('path')
const { run, which, powershell, powershellElevated, runElevated, psJson, IS_WIN, IS_LINUX } = require('../util/exec')
const downloader = require('./download')

/* ------------------------------------------------------------------ */
/* Pomocno                                                            */
/* ------------------------------------------------------------------ */

function step (label, res, extra) {
  return {
    label,
    ok: !!(res && res.ok),
    detail: ((res && (res.stdout || '')) + '\n' + (res && res.stderr || '')).trim().slice(0, 4000),
    ...(extra || {})
  }
}

/** Lista portova na Windows-u (USB001, WSD..., IP_...) */
async function listWindowsPorts () {
  const viaCmdlet = await psJson('if (Get-Command Get-PrinterPort -EA SilentlyContinue) { Get-PrinterPort | ForEach-Object { New-Object PSObject -Property @{ name = $_.Name; desc = $_.Description } } }')
  if (viaCmdlet && viaCmdlet.length) return viaCmdlet.map(p => ({ name: p.name, desc: p.desc }))

  // Win7 fallback: registry
  const reg = await psJson([
    "$roots = @('HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Monitors\\USB Monitor\\Ports','HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Monitors\\Standard TCP/IP Port\\Ports')",
    'foreach ($r in $roots) { if (Test-Path $r) { Get-ChildItem $r -EA SilentlyContinue | ForEach-Object { New-Object PSObject -Property @{ name = $_.PSChildName; desc = $r } } } }'
  ].join('\n'))
  return (reg || []).map(p => ({ name: p.name, desc: p.desc }))
}

/** Predlozi najbolji port za dati stampac */
async function suggestPort (printer) {
  if (printer && printer.port) return printer.port
  const ports = await listWindowsPorts()
  const usb = ports.find(p => /^USB\d+/i.test(p.name))
  if (usb) return usb.name
  return ports.length ? ports[0].name : 'USB001'
}

/* ------------------------------------------------------------------ */
/* WINDOWS recepti                                                    */
/* ------------------------------------------------------------------ */

async function winPnpScan () {
  const steps = []
  const pnputil = await which('pnputil')
  if (pnputil) {
    // Win10+: /scan-devices ; Win7/8: nema tu opciju, pa se ignorise greska
    const r = await runElevated('pnputil.exe', ['/scan-devices'], { timeout: 120000 })
    steps.push(step('Pretraga novih uređaja (pnputil /scan-devices)', r))
  }
  // Uvek otvori i carobnjak "Dodaj stampac" - radi od Win7 do Win11
  await run('rundll32.exe', ['printui.dll,PrintUIEntry', '/il'], { timeout: 8000 })
  steps.push(step('Otvoren Windows čarobnjak za dodavanje štampača', { ok: true, stdout: 'Prati uputstva u prozoru koji se otvorio.' }))
  return {
    ok: true,
    steps,
    message: 'Otvorio sam Windows čarobnjak "Dodaj štampač". Izaberi svoj štampač sa liste — Windows će sam povući drajver ako ga ima.'
  }
}

async function winAddPrinter (recipe, printer, opts) {
  const driverName = recipe.driverName || (printer && printer.driver)
  if (!driverName) {
    return { ok: false, steps: [], message: 'Nije poznato ime drajvera koje treba iskoristiti.' }
  }
  const port = (opts && opts.port) || await suggestPort(printer)
  const printerName = (opts && opts.printerName) || (printer && printer.name) || driverName

  const ps = [
    '$drv = ' + psq(driverName) + ';',
    '$prt = ' + psq(port) + ';',
    '$nm  = ' + psq(printerName) + ';',
    'if (Get-Command Add-PrinterDriver -EA SilentlyContinue) {',
    '  if (-not (Get-PrinterDriver -Name $drv -EA SilentlyContinue)) { Add-PrinterDriver -Name $drv -EA Stop }',
    '  if (-not (Get-PrinterPort -Name $prt -EA SilentlyContinue)) {',
    '    if ($prt -match "^(\\d{1,3}\\.){3}\\d{1,3}$") { Add-PrinterPort -Name $prt -PrinterHostAddress $prt -EA Stop }',
    '  }',
    '  if (Get-Printer -Name $nm -EA SilentlyContinue) { Set-Printer -Name $nm -DriverName $drv -PortName $prt -EA Stop }',
    '  else { Add-Printer -Name $nm -DriverName $drv -PortName $prt -EA Stop }',
    '  "OK: stampac dodat preko Add-Printer"',
    '} else {',
    '  $inf = Join-Path $env:windir "inf\\ntprint.inf";',
    '  $args = "printui.dll,PrintUIEntry /if /b `"$nm`" /f `"$inf`" /r `"$prt`" /m `"$drv`""',
    '  Start-Process rundll32.exe -ArgumentList $args -Wait -WindowStyle Hidden',
    '  "OK: stampac dodat preko printui (stariji Windows)"',
    '}'
  ].join('\n')

  const r = await powershellElevated(ps, { timeout: 180000 })
  return {
    ok: r.ok,
    steps: [step('Dodavanje štampača "' + printerName + '" (drajver: ' + driverName + ', port: ' + port + ')', r)],
    message: r.ok
      ? 'Štampač je dodat. Pošalji probnu stranu da proveriš da li radi.'
      : 'Nije uspelo. Najčešći razlog: taj drajver ne postoji na ovom Windows-u — probaj opciju "Pusti Windows da sam nađe drajver".'
  }
}

async function winInstallInf (recipe, printer, opts) {
  const infPath = opts && opts.infPath
  if (!infPath || !fs.existsSync(infPath)) {
    return { ok: false, steps: [], message: 'Nije izabran .inf fajl ili fascikla sa drajverom.' }
  }
  const stat = fs.statSync(infPath)
  const steps = []

  let target = infPath
  if (stat.isDirectory()) {
    const infs = fs.readdirSync(infPath).filter(f => /\.inf$/i.test(f))
    if (!infs.length) {
      return { ok: false, steps: [], message: 'U izabranoj fascikli nema .inf fajla. Izaberi fasciklu u koju je drajver raspakovan.' }
    }
    target = path.join(infPath, infs[0])
  }

  // Win10+ sintaksa, pa fallback na Win7 sintaksu
  let r = await runElevated('pnputil.exe', ['/add-driver', target, '/install'], { timeout: 240000 })
  steps.push(step('Ubacivanje drajvera u Windows bazu (pnputil /add-driver)', r))
  if (!r.ok) {
    r = await runElevated('pnputil.exe', ['-i', '-a', target], { timeout: 240000 })
    steps.push(step('Ponovni pokušaj starijom sintaksom (pnputil -i -a)', r))
  }

  if (r.ok && recipe.driverName) {
    const add = await winAddPrinter({ driverName: recipe.driverName }, printer, opts)
    steps.push(...add.steps)
  }

  return {
    ok: r.ok,
    steps,
    message: r.ok
      ? 'Drajver je instaliran u sistem. Sada otvori "Dodaj štampač" ili priključi štampač da ga Windows poveže sa drajverom.'
      : 'Instalacija .inf fajla nije uspela. Proveri da li drajver odgovara tvojoj verziji Windows-a (32/64-bit).'
  }
}

/* ------------------------------------------------------------------ */
/* LINUX recepti                                                      */
/* ------------------------------------------------------------------ */

async function detectPackageManager () {
  const managers = [
    { bin: 'apt-get', key: 'apt', install: ['install', '-y'] },
    { bin: 'dnf', key: 'dnf', install: ['install', '-y'] },
    { bin: 'yum', key: 'dnf', install: ['install', '-y'] },
    { bin: 'pacman', key: 'pacman', install: ['-S', '--noconfirm'] },
    { bin: 'zypper', key: 'zypper', install: ['install', '-y'] }
  ]
  for (const m of managers) {
    const p = await which(m.bin)
    if (p) return { ...m, path: p }
  }
  return null
}

async function linuxInstallPackages (recipe) {
  const pm = await detectPackageManager()
  if (!pm) return { ok: false, steps: [], message: 'Nije prepoznat menadžer paketa (apt/dnf/pacman/zypper).' }

  const pkgs = (recipe.packages && recipe.packages[pm.key]) || []
  if (!pkgs.length) return { ok: false, steps: [], message: 'Za tvoju distribuciju nije definisan paket u receptu.' }

  const steps = []
  const r = await runElevated(pm.bin, [...pm.install, ...pkgs], { timeout: 600000 })
  steps.push(step('Instalacija paketa: ' + pkgs.join(', '), r))

  if (r.ok && recipe.postInstall) {
    for (const pi of recipe.postInstall) {
      const exists = fs.existsSync(pi.cmd)
      if (!exists && pi.optional) {
        steps.push({ label: pi.describe || pi.cmd, ok: false, detail: 'Preskočeno — ' + pi.cmd + ' ne postoji na sistemu.' })
        continue
      }
      const pr = await runElevated(pi.cmd, pi.args || [], { timeout: 300000 })
      steps.push(step(pi.describe || pi.cmd, pr))
    }
  }

  return {
    ok: r.ok,
    steps,
    message: r.ok ? 'Paketi su instalirani. Sledeći korak: dodaj štampač u CUPS.' : 'Instalacija paketa nije uspela — pogledaj detalje.'
  }
}

async function linuxCupsAuto (recipe, printer, opts) {
  const steps = []
  const lpinfo = await run('lpinfo', ['-v'], { timeout: 30000 })
  steps.push(step('Traženje povezanih štampača (lpinfo -v)', lpinfo))

  const lines = String(lpinfo.stdout || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  const candidates = lines
    .map(l => {
      const m = /^(direct|network|serial|usb)\s+(\S+)/.exec(l)
      return m ? { kind: m[1], uri: m[2] } : null
    })
    .filter(Boolean)
    .filter(c => !/^(file|cups-brf|beh)/.test(c.uri))

  const chosen = (opts && opts.deviceUri) ||
    (candidates.find(c => c.kind === 'direct' || /^usb|^hp:/.test(c.uri)) || candidates[0] || {}).uri

  if (!chosen) {
    return { ok: false, steps, message: 'CUPS ne vidi nijedan povezan štampač. Proveri USB kabl ili mrežnu vezu.' }
  }

  const queueName = sanitizeQueue((opts && opts.printerName) || (printer && printer.name) || 'Stampac')

  // Prvo probaj konkretan PPD iz baze, pa "everywhere" (IPP)
  const model = opts && opts.ppd
  const args = ['-p', queueName, '-E', '-v', chosen]
  if (model) args.push('-m', model)
  else args.push('-m', 'everywhere')

  let r = await runElevated('lpadmin', args, { timeout: 120000 })
  steps.push(step('Dodavanje reda za štampu "' + queueName + '" (' + chosen + ')', r))

  if (!r.ok && !model) {
    // fallback: pusti CUPS da sam bira drajver
    r = await runElevated('lpadmin', ['-p', queueName, '-E', '-v', chosen], { timeout: 120000 })
    steps.push(step('Ponovni pokušaj bez izričitog drajvera', r))
  }

  if (r.ok) {
    const en = await runElevated('cupsenable', [queueName], { timeout: 30000 })
    steps.push(step('Uključivanje štampača', en))
    const ac = await runElevated('cupsaccept', [queueName], { timeout: 30000 })
    steps.push(step('Prihvatanje poslova', ac))
  }

  return {
    ok: r.ok,
    steps,
    message: r.ok ? 'Štampač je dodat u CUPS kao "' + queueName + '".' : 'Dodavanje u CUPS nije uspelo — pogledaj detalje.'
  }
}

function sanitizeQueue (name) {
  return String(name).replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'Stampac'
}

/** Lista dostupnih PPD/drajvera na Linux-u, filtrirana po pojmu */
async function linuxListPpds (filter) {
  const r = await run('lpinfo', ['-m'], { timeout: 60000 })
  const lines = String(r.stdout || '').split(/\r?\n/).filter(Boolean)
  const f = String(filter || '').toLowerCase()
  return lines
    .map(l => {
      const i = l.indexOf(' ')
      return i > 0 ? { ppd: l.slice(0, i), label: l.slice(i + 1).trim() } : null
    })
    .filter(Boolean)
    .filter(x => !f || x.label.toLowerCase().includes(f) || x.ppd.toLowerCase().includes(f))
    .slice(0, 200)
}

/* ------------------------------------------------------------------ */
/* Dispatcher                                                         */
/* ------------------------------------------------------------------ */

async function runRecipe (recipe, printer, opts = {}) {
  try {
    switch (recipe.kind) {
      case 'pnp-scan':
        return IS_WIN ? await winPnpScan() : await linuxCupsAuto(recipe, printer, opts)
      case 'add-printer':
        return IS_WIN ? await winAddPrinter(recipe, printer, opts) : await linuxCupsAuto(recipe, printer, opts)
      case 'inf':
        return await winInstallInf(recipe, printer, opts)
      case 'download-inf':
        if (!IS_WIN) return { ok: false, steps: [], message: 'Dostupno samo na Windows-u.' }
        return await downloader.downloadAndInstall(recipe, printer, opts)
      case 'pkg':
        return await linuxInstallPackages(recipe)
      case 'cups-auto':
        return await linuxCupsAuto(recipe, printer, opts)
      case 'open-url':
        return { ok: true, steps: [], openUrl: recipe.url, message: 'Otvaram stranicu proizvođača u tvom pregledaču.' }
      default:
        return { ok: false, steps: [], message: 'Nepoznata vrsta recepta: ' + recipe.kind }
    }
  } catch (e) {
    return { ok: false, steps: [], message: 'Greška: ' + (e && e.message ? e.message : String(e)) }
  }
}

function psq (s) {
  return "'" + String(s).replace(/'/g, "''") + "'"
}

module.exports = {
  runRecipe,
  listWindowsPorts,
  linuxListPpds,
  detectPackageManager,
  suggestPort
}
