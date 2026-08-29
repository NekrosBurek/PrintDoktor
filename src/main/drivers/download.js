'use strict'
/**
 * Automatsko preuzimanje i instalacija drajvera sa sajta proizvodjaca.
 *
 * VAZNO za razumevanje: paket se preuzima sa ZVANICNOG servera proizvodjaca,
 * na korisnikovom racunaru, na njegov izricit zahtev. Nista se ne pakuje uz
 * aplikaciju i nista se ne redistribuira — aplikacija samo automatizuje
 * korake koje bi korisnik inace radio rucno.
 *
 * Lanac za HP LaserJet P1005 (proveren na Windows 11):
 *   1. preuzmi .exe sa ftp.hp.com  (HP ga i dalje servira)
 *   2. .exe je 7-Zip SFX — nadji 7z potpis i iseci payload
 *   3. raspakuj UGRADJENIM Windows "tar" alatom (bsdtar ume 7z)
 *      -> nikakav 7-Zip ni druga alatka nije potrebna
 *   4. instaliraj INF preko pnputil, zaobilazeci HP-ov instalater
 *      (INF je WHQL potpisan i NIJE zakljucan na verziju Windows-a,
 *       pa se uredno instalira i na Win10/11 — pada HP-ov instalater,
 *       ne sam drajver)
 */
const fs = require('fs')
const os = require('os')
const path = require('path')
const https = require('https')
const crypto = require('crypto')
const { run, runElevated } = require('../util/exec')

/** Potpis 7z arhive unutar samoraspakujuceg .exe fajla */
const SEVENZIP_SIG = Buffer.from([0x37, 0x7A, 0xBC, 0xAF, 0x27, 0x1C])

/**
 * Preuzimanje sa pracenjem napretka. Prati preusmerenja.
 * @returns {Promise<{ok, path?, size?, sha256?, message?}>}
 */
function download (url, destPath, onProgress, redirectsLeft) {
  if (redirectsLeft === undefined) redirectsLeft = 5

  return new Promise((resolve) => {
    if (redirectsLeft < 0) {
      return resolve({ ok: false, message: 'Previše preusmerenja pri preuzimanju.' })
    }

    const req = https.get(url, {
      headers: {
        // Neki serveri odbijaju zahteve bez prepoznatljivog klijenta
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) PrintDoktor',
        Accept: '*/*'
      },
      timeout: 60000
    }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        const next = new URL(res.headers.location, url).toString()
        return resolve(download(next, destPath, onProgress, redirectsLeft - 1))
      }
      if (res.statusCode !== 200) {
        res.resume()
        return resolve({ ok: false, message: 'Server je odgovorio sa greškom ' + res.statusCode + '.' })
      }

      const total = parseInt(res.headers['content-length'], 10) || 0
      let received = 0
      const hash = crypto.createHash('sha256')
      const out = fs.createWriteStream(destPath)

      res.on('data', (chunk) => {
        received += chunk.length
        hash.update(chunk)
        if (onProgress) {
          onProgress({
            received,
            total,
            percent: total ? Math.round(received / total * 100) : 0
          })
        }
      })
      res.pipe(out)

      out.on('finish', () => {
        out.close(() => resolve({
          ok: true,
          path: destPath,
          size: received,
          sha256: hash.digest('hex')
        }))
      })
      out.on('error', (e) => resolve({ ok: false, message: 'Greška pri upisu: ' + e.message }))
    })

    req.on('timeout', () => {
      req.destroy()
      resolve({ ok: false, message: 'Isteklo je vreme za preuzimanje.' })
    })
    req.on('error', (e) => resolve({ ok: false, message: 'Preuzimanje nije uspelo: ' + e.message }))
  })
}

/**
 * Iseca 7z arhivu iz samoraspakujuceg .exe fajla.
 * Trazi potpis dinamicki — ako proizvodjac osvezi paket, offset se menja.
 */
function extractSfxPayload (exePath, outPath) {
  const buf = fs.readFileSync(exePath)
  const offset = buf.indexOf(SEVENZIP_SIG)
  if (offset < 0) return { ok: false, message: 'U preuzetom fajlu nije pronađena 7z arhiva.' }
  fs.writeFileSync(outPath, buf.slice(offset))
  return { ok: true, offset, size: buf.length - offset }
}

/** Rekurzivno trazi fajl po imenu (bez obzira na velika/mala slova) */
function findFile (dir, fileName, depth) {
  if (depth === undefined) depth = 4
  if (depth < 0) return null
  let entries
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch (e) { return null }

  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isFile() && e.name.toLowerCase() === fileName.toLowerCase()) return p
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      const hit = findFile(path.join(dir, e.name), fileName, depth - 1)
      if (hit) return hit
    }
  }
  return null
}

function rmrf (p) {
  try {
    if (fs.rmSync) fs.rmSync(p, { recursive: true, force: true })
    else fs.rmdirSync(p, { recursive: true })
  } catch (e) { /* nije kriticno */ }
}

/**
 * Ceo lanac: preuzmi -> raspakuj -> instaliraj INF -> dodaj stampac.
 *
 * @param {object} recipe  mora imati: url, infName; opciono sha256, driverName, arch
 * @param {object} printer detektovani stampac (moze biti null)
 * @param {object} opts    { port, printerName, onProgress }
 */
async function downloadAndInstall (recipe, printer, opts) {
  opts = opts || {}
  const report = opts.onProgress || function () {}
  const steps = []
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'printdoktor-drv-'))

  const finish = (result) => {
    setTimeout(() => rmrf(workDir), 60000)
    return result
  }

  try {
    // --- 1. arhitektura -------------------------------------------------
    if (recipe.arch && recipe.arch !== process.arch) {
      return finish({
        ok: false,
        steps,
        message: 'Ovaj paket je za ' + recipe.arch + ' Windows, a ti imaš ' + process.arch +
          '. Koristi opciju „Instaliraj iz .inf fajla" i sam preuzmi odgovarajući paket.'
      })
    }

    // --- 2. preuzimanje -------------------------------------------------
    report({ phase: 'download', percent: 0, text: 'Preuzimam drajver sa sajta proizvođača…' })
    const exePath = path.join(workDir, 'driver-package.exe')
    const dl = await download(recipe.url, exePath, (p) => {
      report({
        phase: 'download',
        percent: p.percent,
        text: 'Preuzimam drajver… ' + p.percent + '%  (' +
          (p.received / 1048576).toFixed(1) + ' / ' + (p.total / 1048576).toFixed(1) + ' MB)'
      })
    })

    steps.push({
      label: 'Preuzimanje sa ' + new URL(recipe.url).host,
      ok: dl.ok,
      detail: dl.ok ? (dl.size + ' bajtova\nsha256: ' + dl.sha256) : dl.message
    })
    if (!dl.ok) return finish({ ok: false, steps, message: dl.message })

    // --- 3. provera otiska ----------------------------------------------
    if (recipe.sha256) {
      const match = dl.sha256.toLowerCase() === recipe.sha256.toLowerCase()
      steps.push({
        label: 'Provera ispravnosti preuzetog fajla',
        ok: match,
        detail: match
          ? 'Otisak odgovara očekivanom.'
          : 'Očekivano: ' + recipe.sha256 + '\nDobijeno: ' + dl.sha256
      })
      if (!match) {
        return finish({
          ok: false,
          steps,
          message: 'Preuzeti fajl ne odgovara očekivanom otisku. Proizvođač je verovatno objavio novu verziju paketa — javi ovo, treba osvežiti recept.'
        })
      }
    }

    // --- 4. raspakivanje -------------------------------------------------
    report({ phase: 'extract', percent: 0, text: 'Raspakujem…' })
    const payload = path.join(workDir, 'payload.7z')
    const sfx = extractSfxPayload(exePath, payload)
    steps.push({
      label: 'Vađenje arhive iz instalacionog fajla',
      ok: sfx.ok,
      detail: sfx.ok ? ('7z arhiva pronađena na offsetu ' + sfx.offset) : sfx.message
    })
    if (!sfx.ok) return finish({ ok: false, steps, message: sfx.message })

    const outDir = path.join(workDir, 'raspakovano')
    fs.mkdirSync(outDir, { recursive: true })

    // Windows 10/11 ima ugradjen bsdtar koji ume 7z — nikakva dodatna alatka.
    const tarPath = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
    const tarExists = fs.existsSync(tarPath)
    let ex = tarExists
      ? await run(tarPath, ['-xf', payload], { cwd: outDir, timeout: 180000 })
      : { ok: false, stderr: 'tar.exe ne postoji na ovom Windows-u (stariji od Windows 10 1803).' }

    // Rezerva: 7-Zip ako je slucajno instaliran
    if (!ex.ok) {
      const cands = [
        'C:\\Program Files\\7-Zip\\7z.exe',
        'C:\\Program Files (x86)\\7-Zip\\7z.exe'
      ].filter(p => fs.existsSync(p))
      if (cands.length) {
        ex = await run(cands[0], ['x', '-y', '-o' + outDir, payload], { timeout: 180000 })
      }
    }

    steps.push({ label: 'Raspakivanje drajvera', ok: ex.ok, detail: (ex.stdout || '') + (ex.stderr || '') })
    if (!ex.ok) {
      return finish({
        ok: false,
        steps,
        message: 'Raspakivanje nije uspelo. Preuzmi paket ručno, raspakuj ga (7-Zip ume da otvori .exe) i koristi opciju „Instaliraj iz .inf fajla".'
      })
    }

    // --- 5. pronalazenje INF-a -------------------------------------------
    const infPath = findFile(outDir, recipe.infName)
    steps.push({
      label: 'Traženje ' + recipe.infName,
      ok: !!infPath,
      detail: infPath || 'Nije pronađen u raspakovanom paketu.'
    })
    if (!infPath) {
      return finish({ ok: false, steps, message: 'U paketu nije pronađen ' + recipe.infName + '.' })
    }

    // --- 6. instalacija INF-a --------------------------------------------
    report({ phase: 'install', percent: 0, text: 'Instaliram drajver — potvrdi Windows dozvolu…' })
    let ins = await runElevated('pnputil.exe', ['/add-driver', infPath, '/install'], { timeout: 300000 })
    if (!ins.ok) {
      ins = await runElevated('pnputil.exe', ['-i', '-a', infPath], { timeout: 300000 })
    }
    steps.push({
      label: 'Ubacivanje drajvera u Windows bazu',
      ok: ins.ok,
      detail: (ins.stdout || '') + (ins.stderr || '')
    })
    if (!ins.ok) {
      return finish({
        ok: false,
        steps,
        message: 'Instalacija drajvera nije uspela. Najčešći razlog je da administratorska dozvola nije data.'
      })
    }

    return finish({
      ok: true,
      steps,
      driverName: recipe.driverName,
      message: 'Drajver je instaliran u Windows. Sada isključi i ponovo uključi štampač — ' +
        'Windows treba sam da ga poveže sa ovim drajverom. Ako se ne pojavi, koristi „Dodaj štampač".'
    })
  } catch (err) {
    return finish({ ok: false, steps, message: 'Greška: ' + (err && err.message ? err.message : String(err)) })
  }
}

module.exports = { downloadAndInstall, download, extractSfxPayload, findFile }
