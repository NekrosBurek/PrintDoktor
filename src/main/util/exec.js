'use strict'
const { execFile, spawn } = require('child_process')
const os = require('os')

const IS_WIN = process.platform === 'win32'
const IS_LINUX = process.platform === 'linux'
const IS_MAC = process.platform === 'darwin'

/**
 * Pokrece proces i uvek se resolvuje (nikad ne baca) -> {code, stdout, stderr, ok}
 */
function run (cmd, args = [], opts = {}) {
  return new Promise((resolve) => {
    const child = execFile(cmd, args, {
      windowsHide: true,
      maxBuffer: 24 * 1024 * 1024,
      timeout: opts.timeout || 45000,
      encoding: 'utf8',
      ...opts
    }, (err, stdout, stderr) => {
      resolve({
        ok: !err,
        code: err ? (err.code == null ? -1 : err.code) : 0,
        stdout: (stdout || '').toString(),
        stderr: (stderr || '').toString() + (err && err.killed ? '\n[timeout]' : '')
      })
    })
    if (opts.stdin != null) {
      try { child.stdin.write(opts.stdin); child.stdin.end() } catch (e) {}
    }
  })
}

/** Da li komanda uopste postoji na sistemu */
async function which (cmd) {
  if (IS_WIN) {
    const r = await run('where', [cmd], { timeout: 5000 })
    return r.ok ? r.stdout.trim().split(/\r?\n/)[0] : null
  }
  const r = await run('which', [cmd], { timeout: 5000 })
  return r.ok ? r.stdout.trim() : null
}

/**
 * PowerShell preko -EncodedCommand (bez problema sa navodnicima i cirilicom/dijakriticima).
 * Radi identicno na Win7 (PS 2.0) i Win11 (PS 5.1).
 */
async function powershell (script, opts = {}) {
  if (!IS_WIN) return { ok: false, code: -1, stdout: '', stderr: 'not windows' }
  const prelude = '$ErrorActionPreference="SilentlyContinue";$ProgressPreference="SilentlyContinue";'
  const b64 = Buffer.from(prelude + script, 'utf16le').toString('base64')
  return run('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-OutputFormat', 'Text', '-EncodedCommand', b64
  ], opts)
}

/** PowerShell koji vraca JSON; uvek vraca niz ili null */
async function psJson (script, opts = {}) {
  const wrapped = `$__r = @(${script});
if ($__r -eq $null) { "[]" } else { ConvertTo-Json -InputObject $__r -Depth 4 -Compress }`
  const r = await powershell(wrapped, opts)
  if (!r.ok && !r.stdout.trim()) return null
  const txt = r.stdout.trim()
  if (!txt) return []
  try {
    const parsed = JSON.parse(txt)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch (e) {
    return null
  }
}

/**
 * Pokrece komandu sa administratorskim pravima.
 * Windows -> UAC prompt (Start-Process -Verb RunAs)
 * Linux   -> pkexec (grafi\u010dki prompt) sa fallback-om na sudo -A / gksudo
 */
async function runElevated (cmd, args = [], opts = {}) {
  if (IS_WIN) {
    const script = `
$p = Start-Process -FilePath '${String(cmd).replace(/'/g, "''")}' -ArgumentList @(${args.map(a => "'" + String(a).replace(/'/g, "''") + "'").join(',')}) -Verb RunAs -WindowStyle Hidden -PassThru -Wait
if ($p) { "EXITCODE=" + $p.ExitCode } else { "EXITCODE=-1" }`
    const r = await powershell(script, { timeout: opts.timeout || 300000 })
    const m = /EXITCODE=(-?\d+)/.exec(r.stdout)
    const code = m ? parseInt(m[1], 10) : -1
    return {
      ok: code === 0,
      code,
      stdout: r.stdout,
      stderr: r.stderr || (code === -1 ? 'Korisnik je odbio administratorska prava (UAC).' : '')
    }
  }
  if (IS_LINUX) {
    const pk = await which('pkexec')
    if (pk) return run('pkexec', [cmd, ...args], { timeout: opts.timeout || 300000 })
    const st = await which('sudo')
    if (st) return run('sudo', ['-n', cmd, ...args], { timeout: opts.timeout || 300000 })
    return { ok: false, code: -1, stdout: '', stderr: 'Nije pronadjen pkexec ni sudo.' }
  }
  return run(cmd, args, opts)
}

/** Pokretanje PowerShell skripte kao admin (za slozenije popravke) */
async function powershellElevated (script, opts = {}) {
  const b64 = Buffer.from(
    '$ErrorActionPreference="Stop";' + script,
    'utf16le'
  ).toString('base64')
  return runElevated('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', b64
  ], opts)
}

module.exports = { run, which, powershell, psJson, runElevated, powershellElevated, IS_WIN, IS_LINUX, IS_MAC }
