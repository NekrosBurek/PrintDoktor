'use strict'
/**
 * "Otvori pomocu PrintDoktor" u desnom kliku na sliku.
 * Windows -> HKCU registry (ne treba admin)
 * Linux   -> .desktop fajl u ~/.local/share/applications
 */
const { app } = require('electron')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { powershell, run, IS_WIN, IS_LINUX } = require('./util/exec')

const EXTS = ['.png', '.jpg', '.jpeg', '.bmp', '.gif', '.webp', '.tif', '.tiff']
const PROG_ID = 'PrintDoktor.Image'
const VERB_LABEL = 'Štampaj sa PrintDoktor'

function exePath () {
  return app.isPackaged ? process.execPath : process.execPath
}

function launchArgs () {
  // u dev rezimu treba proslediti i putanju projekta
  return app.isPackaged ? '"%1"' : '"' + app.getAppPath() + '" "%1"'
}

/* ------------------------------ Windows ------------------------------ */

async function winInstall () {
  const exe = exePath()
  const cmd = '"' + exe + '" ' + launchArgs()
  const script = [
    '$exe = ' + psq(exe),
    '$cmd = ' + psq(cmd),
    '$progId = ' + psq(PROG_ID),
    '$label = ' + psq(VERB_LABEL),
    '$base = "HKCU:\\Software\\Classes"',
    '',
    '# 1) ProgID sa komandom',
    'New-Item -Path "$base\\$progId\\shell\\open\\command" -Force | Out-Null',
    'Set-ItemProperty -Path "$base\\$progId" -Name "(Default)" -Value "Slika za PrintDoktor"',
    'Set-ItemProperty -Path "$base\\$progId\\shell\\open" -Name "(Default)" -Value $label',
    'Set-ItemProperty -Path "$base\\$progId\\shell\\open" -Name "Icon" -Value $exe',
    'Set-ItemProperty -Path "$base\\$progId\\shell\\open\\command" -Name "(Default)" -Value $cmd',
    '',
    '# 2) Registracija aplikacije u "Open with"',
    'New-Item -Path "$base\\Applications\\PrintDoktor.exe\\shell\\open\\command" -Force | Out-Null',
    'Set-ItemProperty -Path "$base\\Applications\\PrintDoktor.exe\\shell\\open\\command" -Name "(Default)" -Value $cmd',
    'Set-ItemProperty -Path "$base\\Applications\\PrintDoktor.exe" -Name "FriendlyAppName" -Value "PrintDoktor"',
    '',
    '# 3) Dodavanje u OpenWithProgids za svaku ekstenziju + stavka u desnom kliku',
    '$exts = @(' + EXTS.map(e => psq(e)).join(',') + ')',
    'foreach ($e in $exts) {',
    '  New-Item -Path "$base\\$e\\OpenWithProgids" -Force | Out-Null',
    '  New-ItemProperty -Path "$base\\$e\\OpenWithProgids" -Name $progId -Value ([byte[]]@()) -PropertyType None -Force | Out-Null',
    '  New-Item -Path "$base\\SystemFileAssociations\\$e\\shell\\PrintDoktor\\command" -Force | Out-Null',
    '  Set-ItemProperty -Path "$base\\SystemFileAssociations\\$e\\shell\\PrintDoktor" -Name "(Default)" -Value $label',
    '  Set-ItemProperty -Path "$base\\SystemFileAssociations\\$e\\shell\\PrintDoktor" -Name "Icon" -Value $exe',
    '  Set-ItemProperty -Path "$base\\SystemFileAssociations\\$e\\shell\\PrintDoktor\\command" -Name "(Default)" -Value $cmd',
    '}',
    '"OK"'
  ].join('\n')

  const r = await powershell(script, { timeout: 60000 })
  return {
    ok: r.ok && /OK/.test(r.stdout),
    message: r.ok
      ? 'Gotovo. Desni klik na sliku → "' + VERB_LABEL + '".\nNa Windows 11 je stavka u podmeniju "Prikaži još opcija".'
      : 'Nije uspelo dodavanje u desni klik: ' + (r.stderr || 'nepoznata greška')
  }
}

async function winUninstall () {
  const script = [
    '$progId = ' + psq(PROG_ID),
    '$base = "HKCU:\\Software\\Classes"',
    'Remove-Item -Path "$base\\$progId" -Recurse -Force -EA SilentlyContinue',
    'Remove-Item -Path "$base\\Applications\\PrintDoktor.exe" -Recurse -Force -EA SilentlyContinue',
    '$exts = @(' + EXTS.map(e => psq(e)).join(',') + ')',
    'foreach ($e in $exts) {',
    '  Remove-ItemProperty -Path "$base\\$e\\OpenWithProgids" -Name $progId -Force -EA SilentlyContinue',
    '  Remove-Item -Path "$base\\SystemFileAssociations\\$e\\shell\\PrintDoktor" -Recurse -Force -EA SilentlyContinue',
    '}',
    '"OK"'
  ].join('\n')
  const r = await powershell(script, { timeout: 60000 })
  return { ok: r.ok, message: r.ok ? 'Stavka je uklonjena iz desnog klika.' : 'Uklanjanje nije uspelo.' }
}

async function winStatus () {
  const r = await powershell('if (Test-Path "HKCU:\\Software\\Classes\\' + PROG_ID + '\\shell\\open\\command") { "YES" } else { "NO" }', { timeout: 20000 })
  return { installed: /YES/.test(r.stdout), platform: 'win32', label: VERB_LABEL }
}

/* ------------------------------- Linux ------------------------------- */

function desktopPath () {
  return path.join(os.homedir(), '.local', 'share', 'applications', 'printdoktor.desktop')
}

async function linuxInstall () {
  const exe = exePath()
  const content = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=PrintDoktor',
    'Comment=Štampanje slika sa rasporedom',
    'Exec="' + exe + '" %F',
    'Icon=printdoktor',
    'Terminal=false',
    'Categories=Utility;Printing;Graphics;',
    'MimeType=image/png;image/jpeg;image/bmp;image/gif;image/webp;image/tiff;',
    'NoDisplay=false'
  ].join('\n') + '\n'

  try {
    fs.mkdirSync(path.dirname(desktopPath()), { recursive: true })
    fs.writeFileSync(desktopPath(), content, 'utf8')
    fs.chmodSync(desktopPath(), 0o755)
    await run('update-desktop-database', [path.dirname(desktopPath())], { timeout: 20000 })
    return { ok: true, message: 'Gotovo. Desni klik na sliku → "Otvori pomoću" → PrintDoktor.' }
  } catch (e) {
    return { ok: false, message: 'Nije uspelo: ' + e.message }
  }
}

async function linuxUninstall () {
  try {
    if (fs.existsSync(desktopPath())) fs.unlinkSync(desktopPath())
    await run('update-desktop-database', [path.dirname(desktopPath())], { timeout: 20000 })
    return { ok: true, message: 'Uklonjeno.' }
  } catch (e) {
    return { ok: false, message: 'Nije uspelo: ' + e.message }
  }
}

async function linuxStatus () {
  return { installed: fs.existsSync(desktopPath()), platform: 'linux', label: 'Otvori pomoću → PrintDoktor' }
}

/* ------------------------------ Dispatcher --------------------------- */

async function install () { return IS_WIN ? winInstall() : (IS_LINUX ? linuxInstall() : { ok: false, message: 'Nije podržano.' }) }
async function uninstall () { return IS_WIN ? winUninstall() : (IS_LINUX ? linuxUninstall() : { ok: false, message: 'Nije podržano.' }) }
async function status () {
  try {
    return IS_WIN ? await winStatus() : (IS_LINUX ? await linuxStatus() : { installed: false, platform: process.platform })
  } catch (e) {
    return { installed: false, platform: process.platform, error: e.message }
  }
}

function psq (s) { return "'" + String(s).replace(/'/g, "''") + "'" }

module.exports = { install, uninstall, status, EXTS }
