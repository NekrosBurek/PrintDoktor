'use strict'
/**
 * Dijagnostika: niz provera koje se izvrsavaju jedna za drugom.
 * Svaka provera vraca razumljivu poruku + konkretne popravke.
 *
 * status: 'ok' | 'warn' | 'error' | 'info' | 'skip'
 */
const fs = require('fs')
const path = require('path')
const os = require('os')
const { run, which, powershell, powershellElevated, psJson, runElevated, IS_WIN, IS_LINUX } = require('../util/exec')
const jobsMod = require('../printers/jobs')

/* ------------------------------------------------------------------ */
/* Pojedinacne provere                                                 */
/* ------------------------------------------------------------------ */

async function checkSpooler () {
  if (IS_WIN) {
    const rows = await psJson('$s = Get-Service -Name Spooler -EA SilentlyContinue; if ($s) { New-Object PSObject -Property @{ status = [string]$s.Status; startType = [string]$s.StartType } }')
    const s = rows && rows[0]
    if (!s) {
      return mk('spooler', 'Servis za štampu', 'error',
        'Windows servis za štampu (Print Spooler) nije pronađen.',
        'Bez ovog servisa štampanje nije moguće ni iz jednog programa.',
        [{ id: 'restart-spooler', label: 'Pokreni servis za štampu', elevated: true }])
    }
    if (s.status !== 'Running') {
      return mk('spooler', 'Servis za štampu', 'error',
        'Servis za štampu je zaustavljen (' + s.status + ').',
        'Ovo je najčešći uzrok kada nijedan štampač ne radi i poslovi "nestaju" iz reda za štampu.',
        [{ id: 'restart-spooler', label: 'Pokreni servis za štampu', elevated: true, primary: true }])
    }
    return mk('spooler', 'Servis za štampu', 'ok', 'Servis za štampu radi normalno.')
  }

  if (IS_LINUX) {
    const r = await run('systemctl', ['is-active', 'cups'], { timeout: 10000 })
    const active = /^active/.test((r.stdout || '').trim())
    if (!active) {
      return mk('spooler', 'CUPS servis', 'error',
        'CUPS servis za štampu nije pokrenut.',
        'Bez CUPS-a Linux ne može da štampa.',
        [{ id: 'restart-spooler', label: 'Pokreni CUPS servis', elevated: true, primary: true }])
    }
    return mk('spooler', 'CUPS servis', 'ok', 'CUPS radi normalno.')
  }
  return mk('spooler', 'Servis za štampu', 'skip', 'Platforma nije podržana.')
}

async function checkPrinterExists (printer, all) {
  const physical = (all || []).filter(p => !p.virtual)
  if (!physical.length) {
    return mk('exists', 'Pronađen štampač', 'error',
      'Na ovom računaru nije pronađen nijedan pravi štampač.',
      'Postoje samo virtuelni štampači (npr. "Microsoft Print to PDF") koji prave PDF fajl umesto da štampaju na papir.',
      [{ id: 'open-drivers', label: 'Instaliraj štampač', primary: true }])
  }
  if (!printer) {
    return mk('exists', 'Pronađen štampač', 'warn',
      'Pronađeno je ' + physical.length + ' štampača, ali nijedan nije izabran.',
      'Izaberi štampač sa liste da bi dijagnostika bila preciznija.')
  }
  return mk('exists', 'Pronađen štampač', 'ok', 'Štampač "' + printer.name + '" je prisutan u sistemu.')
}

async function checkUsbDevice (printer) {
  if (!printer) return mk('usb', 'USB veza', 'skip', 'Nije izabran štampač.')
  if (!/usb/i.test(printer.connection || '')) {
    return mk('usb', 'USB veza', 'skip', 'Ovaj štampač nije povezan preko USB-a (' + printer.connection + ').')
  }
  const u = printer.usbDevice
  if (!u) {
    return mk('usb', 'USB veza', 'error',
      'Štampač je podešen za USB, ali računar ne vidi nijedan povezan USB štampač.',
      'Najčešći uzroci: kabl nije uključen, štampač je isključen, ili je kabl neispravan. Probaj drugi USB port — najbolje onaj direktno na kućištu, ne preko produžnog huba.',
      [{ id: 'rescan', label: 'Ponovo potraži uređaje', primary: true }])
  }
  if (u.errorCode && u.errorText) {
    return mk('usb', 'USB veza', 'error',
      'Windows prijavljuje problem sa uređajem: ' + u.errorText,
      'Ovo skoro uvek znači problem sa drajverom.',
      [
        { id: 'restart-device', label: 'Restartuj uređaj', elevated: true },
        { id: 'open-drivers', label: 'Instaliraj/popravi drajver', primary: true }
      ])
  }
  return mk('usb', 'USB veza', 'ok', 'USB uređaj "' + u.name + '" je povezan i radi.')
}

/**
 * Kvalitet USB veze — produzni kabl, hab, predugacak kabl.
 *
 * Pasivni produzni kabl Windows NE VIDI. Ali kada je veza losa, Windows
 * ne uspe da procita deskriptor uredjaja i prijavi ga kao "Unknown USB
 * Device (Device Descriptor Request Failed)" ili baci Code 43 / 10 / 45.
 * Taj potpis je ono sto ovde hvatamo — i onda direktno imenujemo
 * produzetak kao najverovatniji uzrok, jer u praksi to i jeste.
 */
async function checkUsbSignal (printer, usbProblems, usbHubs, usbControllers) {
  if (!IS_WIN) return mk('usbsignal', 'Kvalitet USB veze', 'skip', 'Provera važi samo za Windows.')

  const problems = usbProblems || []
  const externalHubs = (usbHubs || []).filter(h => h.external)
  const descriptorFails = problems.filter(p => p.descriptorFailure)
  const printerIsUsb = printer && /usb/i.test(printer.connection || '')

  // Moderne ploce cesto imaju SAMO xHCI (USB 3.x) kontroler. USB 2.0
  // uredjaji tada idu kroz njegov kompatibilni rezim, koji je osetljiviji
  // na slab signal nego stari EHCI. Zato kabl ili produzetak koji je
  // godinama radio na Win7 masini ume da padne na novom racunaru.
  const ctrls = usbControllers || []
  const onlyXhci = ctrls.length > 0 && ctrls.every(c => c.generation === 'xhci')
  const xhciNote = onlyXhci
    ? '\n\nZAŠTO JE RANIJE RADILO, A SADA NE: ovaj računar ima samo USB 3.x (xHCI) ' +
      'kontrolere — nijedan stari USB 2.0 (EHCI). Stariji računari su imali prave USB 2.0 ' +
      'kontrolere, koji su znatno tolerantniji na slab signal. Isti kabl zato ume godinama da ' +
      'radi na starijoj mašini, a da odmah padne na novoj. Ako kućište ima CRNI USB port (2.0), ' +
      'probaj njega — plavi (3.0) je za ovakav uređaj lošiji izbor.'
    : ''

  // Najjaci signal: Windows ne moze ni da procita ko je uredjaj.
  if (descriptorFails.length) {
    const names = descriptorFails.map(d => '„' + d.name + '"').join(', ')
    return mk('usbsignal', 'Kvalitet USB veze', 'error',
      'Windows ne uspeva da prepozna uređaj na USB portu: ' + names + '.',
      'Ovo skoro nikad nije kvar štampača — signal ili struja ne stižu dovoljno čisto do računara. ' +
      'Štampač pri paljenju povuče dosta struje, a produžni kabl dodaje otpor i pad napona.\n\n' +
      'VAŽNO: za USB produžetak ne postoji drajver koji bi ovo rešio. ' +
      'Pasivni produžetak je samo žica, a aktivni koristi Windows-ov ugrađeni drajver za habove. ' +
      'Problem je fizički, ne softverski.\n\n' +
      'Redosled provere:\n' +
      '1) Priključi štampač KRATKIM kablom direktno u računar. Ako tako proradi — produžetak je kriv.\n' +
      '2) Koristi zadnje USB portove na kućištu, ne prednje (imaju stabilnije napajanje).\n' +
      '3) Ako ti produžetak stvarno treba, uzmi AKTIVNI sa sopstvenim napajanjem. ' +
      'USB 2.0 dozvoljava najviše 5 metara po kablu — pasivni produžetak taj limit obično probije.' +
      xhciNote,
      [
        { id: 'usb-power', label: 'Isključi štedljivi režim za USB', elevated: true, primary: true },
        { id: 'restart-device', label: 'Restartuj USB uređaj', elevated: true },
        { id: 'rescan', label: 'Proveri ponovo' }
      ])
  }

  // Stampac ima kod greske, a u lancu postoji hab/aktivni produzetak.
  const printerProblem = printer && printer.usbDevice && printer.usbDevice.errorCode
  if (printerIsUsb && printerProblem && externalHubs.length) {
    return mk('usbsignal', 'Kvalitet USB veze', 'error',
      'Štampač javlja grešku, a povezan je preko haba ili produžetka (' + externalHubs.map(h => h.name).join(', ') + ').',
      'Štampači loše podnose habove — prenose velike količine podataka u dugim naletima i osetljivi su na pad napona. ' +
      'Priključi štampač direktno u računar, kratkim kablom, i probaj ponovo.',
      [{ id: 'rescan', label: 'Proveri ponovo', primary: true }])
  }

  if (printerIsUsb && externalHubs.length) {
    return mk('usbsignal', 'Kvalitet USB veze', 'warn',
      'Štampač je povezan preko haba ili produžetka (' + externalHubs.map(h => h.name).join(', ') + ').',
      'Trenutno radi, ali ako se javi da štampač povremeno nestaje ili posao stoji u redu — ovo je prvo mesto gde treba tražiti uzrok. ' +
      'Direktna veza kratkim kablom je uvek pouzdanija.')
  }

  if (problems.length) {
    return mk('usbsignal', 'Kvalitet USB veze', 'warn',
      'Na USB portovima ima ' + problems.length + ' uređaja sa greškom.',
      problems.map(p => '• ' + p.name + (p.errorText ? ' — ' + p.errorText : '')).join('\n') +
      '\n\nAko je među njima štampač ili koristiš produžni USB kabl, prvo probaj direktnu vezu kratkim kablom.',
      [{ id: 'restart-device', label: 'Restartuj USB uređaj', elevated: true }])
  }

  return mk('usbsignal', 'Kvalitet USB veze', 'ok',
    'Nijedan USB uređaj ne prijavljuje grešku.' +
    (externalHubs.length ? ' (U lancu postoji hab, ali radi ispravno.)' : ''))
}

async function checkNetwork (printer) {
  if (!printer) return mk('network', 'Mrežna veza', 'skip', 'Nije izabran štampač.')

  // VAZNO: proveravaj vrstu veze, ne samo da li postoji adresa.
  // USB stampac ponekad ima adresu u polju "location" (npr. iz ranije
  // mrezne instalacije), pa bi inace dobio lazno "nije na mrezi".
  const isNetworkPrinter = /mreža|mreza|deljeni/i.test(printer.connection || '') || printer.isNetwork
  if (!isNetworkPrinter) {
    return mk('network', 'Mrežna veza', 'skip',
      'Ovaj štampač nije mrežni — povezan je preko ' + (printer.connection || 'nepoznate veze') + '.')
  }
  if (!printer.host) return mk('network', 'Mrežna veza', 'skip', 'Nije poznata adresa štampača.')

  // fe80:: = IPv6 link-local. Windows ume da doda stampac bas na ovakvu
  // adresu preko WSD-a. Ona nije stalna i vezana je za jedan mrezni
  // adapter — zato stampac "nestaje" i deluje kao da nije prepoznat.
  if (/^fe80:/i.test(printer.host)) {
    return mk('network', 'Mrežna veza', 'error',
      'Štampač je dodat na privremenu adresu (' + printer.host + ') umesto na pravu.',
      'Adrese koje počinju sa "fe80" Windows dodeljuje sam sebi za lokalnu komunikaciju. ' +
      'Nisu stalne — menjaju se pri svakom restartu rutera ili štampača, i vezane su za jednu mrežnu karticu. ' +
      'Zato štampač povremeno „nestane" ili se ponaša kao da nije ispravno prepoznat.\n\n' +
      'Rešenje: ukloni ovaj štampač i dodaj ga ponovo preko njegove IPv4 adrese ' +
      '(oblika 192.168.x.x — piše na izveštaju koji štampač sam odštampa, ili u podešavanjima rutera). ' +
      'Još bolje: u ruteru mu rezerviši stalnu adresu.',
      [
        { id: 'open-drivers', label: 'Dodaj štampač ponovo', primary: true },
        { id: 'rescan', label: 'Proveri ponovo' }
      ])
  }

  const args = IS_WIN ? ['-n', '2', '-w', '1500', printer.host] : ['-c', '2', '-W', '2', printer.host]
  const r = await run('ping', args, { timeout: 15000 })
  const reachable = r.ok && !/100% (packet )?loss|100% gubitak/i.test(r.stdout)

  if (!reachable) {
    return mk('network', 'Mrežna veza', 'error',
      'Štampač na adresi ' + printer.host + ' ne odgovara.',
      'Proveri da li je štampač uključen i povezan na istu mrežu kao računar. Ako je na Wi-Fi-ju, adresa mu se možda promenila — u tom slučaju ga treba ponovo dodati.',
      [{ id: 'rescan', label: 'Ponovo potraži štampače', primary: true }])
  }
  return mk('network', 'Mrežna veza', 'ok', 'Štampač odgovara na adresi ' + printer.host + '.')
}

async function checkOffline (printer) {
  if (!printer) return mk('offline', 'Dostupnost štampača', 'skip', 'Nije izabran štampač.')
  if (printer.offline) {
    return mk('offline', 'Dostupnost štampača', 'error',
      'Štampač je označen kao nedostupan (offline).',
      'Windows ponekad ostavi ovu oznaku i nakon što se štampač vrati na mrežu. Tada poslovi stoje u redu i ništa se ne štampa.',
      [{ id: 'set-online', label: 'Vrati štampač u rad', elevated: true, primary: true }])
  }
  return mk('offline', 'Dostupnost štampača', 'ok', 'Štampač je dostupan.')
}

async function checkPaused (printer) {
  if (!printer) return mk('paused', 'Pauza', 'skip', 'Nije izabran štampač.')
  if (printer.paused) {
    return mk('paused', 'Pauza', 'warn',
      'Štampanje je pauzirano.',
      'Neko je (ili neki program) pauzirao štampač. Poslovi se skupljaju u redu ali se ne štampaju.',
      [{ id: 'resume', label: 'Nastavi štampanje', elevated: true, primary: true }])
  }
  return mk('paused', 'Pauza', 'ok', 'Štampanje nije pauzirano.')
}

async function checkErrorState (printer) {
  if (!printer) return mk('errstate', 'Stanje štampača', 'skip', 'Nije izabran štampač.')
  if (printer.errorText) {
    const hints = {
      'Zaglavljen papir': 'Otvori poklopac, pažljivo izvuci papir u smeru kretanja i zatvori poklopac.',
      'Nema papira u fioci': 'Dopuni papir u fioku i proveri da li su vođice papira pravilno postavljene.',
      'Fioka za papir je prazna': 'Dopuni papir u fioku.',
      'Poklopac štampača je otvoren': 'Zatvori sve poklopce. Ako je već zatvoren, izvadi i vrati toner — često senzor to reši.',
      'Nema tonera / mastila': 'Izvadi toner, protresi ga vodoravno par puta i vrati. Ako i dalje javlja isto, treba zamena.',
      'Toner ili mastilo je potrošen': 'Zameni toner.'
    }
    return mk('errstate', 'Stanje štampača', 'error',
      printer.errorText,
      hints[printer.errorText] || 'Sam štampač prijavljuje ovaj problem — reši ga na uređaju, pa ponovo pokreni proveru.',
      [{ id: 'rescan', label: 'Proveri ponovo', primary: true }])
  }
  return mk('errstate', 'Stanje štampača', 'ok', 'Štampač ne prijavljuje grešku. Status: ' + (printer.statusText || 'Spreman') + '.')
}

async function checkDriver (printer, all, drivers) {
  if (!printer) return mk('driver', 'Drajver', 'skip', 'Nije izabran štampač.')
  if (!printer.driver) {
    return mk('driver', 'Drajver', 'error',
      'Štampač nema pridružen drajver.',
      'Drajver je program koji prevodi ono što šalješ na štampanje u jezik koji štampač razume. Bez njega štampanje ne radi.',
      [{ id: 'open-drivers', label: 'Instaliraj drajver', primary: true }])
  }
  if (IS_WIN && Array.isArray(drivers) && drivers.length) {
    const known = drivers.some(d => String(d.name || '').toLowerCase() === String(printer.driver).toLowerCase())
    if (!known) {
      return mk('driver', 'Drajver', 'warn',
        'Drajver "' + printer.driver + '" nije pronađen među instaliranim drajverima.',
        'Moguće je da je delimično uklonjen ili oštećen.',
        [{ id: 'open-drivers', label: 'Ponovo instaliraj drajver', primary: true }])
    }
  }
  return mk('driver', 'Drajver', 'ok', 'Koristi se drajver: ' + printer.driver)
}

async function checkQueue (printer) {
  const list = await jobsMod.currentJobs(printer && printer.name)
  if (!list.length) return mk('queue', 'Red za štampu', 'ok', 'Red za štampu je prazan.')

  const stuck = list.filter(j => j.stuck)
  if (stuck.length) {
    return mk('queue', 'Red za štampu', 'error',
      'U redu za štampu je zaglavljeno ' + stuck.length + ' poslova.',
      'Zaglavljen posao blokira sve poslove iza sebe — deluje kao da štampač uopšte ne reaguje. Rešenje je isprazniti red.',
      [{ id: 'clear-queue', label: 'Isprazni red za štampu', elevated: true, primary: true }])
  }
  return mk('queue', 'Red za štampu', 'info', 'U redu čeka ' + list.length + ' poslova.', null,
    [{ id: 'clear-queue', label: 'Isprazni red za štampu', elevated: true }])
}

async function checkSpoolFolder () {
  if (!IS_WIN) return mk('spool', 'Privremeni fajlovi', 'skip', 'Provera važi samo za Windows.')
  const dir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'spool', 'PRINTERS')
  let files = []
  try { files = fs.readdirSync(dir) } catch (e) {
    return mk('spool', 'Privremeni fajlovi', 'skip', 'Nema pristupa fascikli sa privremenim fajlovima (potrebna admin prava).')
  }
  if (files.length > 0) {
    return mk('spool', 'Privremeni fajlovi', 'warn',
      'Zaostalo je ' + files.length + ' privremenih fajlova od ranijih štampanja.',
      'Ovi fajlovi ponekad blokiraju nova štampanja. Bezbedno je obrisati ih (nijedan dokument se time ne gubi).',
      [{ id: 'purge-spool', label: 'Očisti privremene fajlove', elevated: true, primary: true }])
  }
  return mk('spool', 'Privremeni fajlovi', 'ok', 'Nema zaostalih privremenih fajlova.')
}

async function checkDefault (printer, all) {
  const physical = (all || []).filter(p => !p.virtual)
  const def = (all || []).find(p => p.isDefault)
  if (!def) {
    return mk('default', 'Podrazumevani štampač', 'warn',
      'Nije podešen podrazumevani štampač.',
      'Programi tada ne znaju gde da pošalju štampu i otvaraju dodatna pitanja.',
      printer ? [{ id: 'set-default', label: 'Postavi "' + printer.name + '" kao podrazumevani', elevated: false, primary: true }] : [])
  }
  if (def.virtual && physical.length) {
    return mk('default', 'Podrazumevani štampač', 'warn',
      'Podrazumevani štampač je "' + def.name + '" — to je virtuelni štampač koji pravi PDF fajl umesto da štampa na papir.',
      'Ovo je vrlo čest uzrok "štampam a ništa ne izlazi": dokument završi kao PDF fajl.',
      printer && !printer.virtual ? [{ id: 'set-default', label: 'Postavi "' + printer.name + '" kao podrazumevani', primary: true }] : [])
  }
  return mk('default', 'Podrazumevani štampač', 'ok', 'Podrazumevani štampač je "' + def.name + '".')
}

async function checkHistoryLog () {
  if (!IS_WIN) return mk('histlog', 'Istorija štampe', 'ok', 'CUPS čuva istoriju štampanja.')
  const enabled = await jobsMod.historyLogEnabled()
  if (!enabled) {
    return mk('histlog', 'Istorija štampe', 'info',
      'Windows trenutno ne beleži istoriju štampanja.',
      'Ako je uključiš, PrintDoktor može da ti prikaže šta je i kada štampano.',
      [{ id: 'enable-history', label: 'Uključi istoriju štampe', elevated: true }])
  }
  return mk('histlog', 'Istorija štampe', 'ok', 'Istorija štampanja se beleži.')
}

async function checkLinuxGroups () {
  if (!IS_LINUX) return mk('groups', 'Dozvole', 'skip', 'Provera važi samo za Linux.')
  const r = await run('id', ['-nG'], { timeout: 10000 })
  const groups = (r.stdout || '').split(/\s+/)
  const need = ['lp', 'lpadmin']
  const missing = need.filter(g => !groups.includes(g))
  if (missing.length) {
    return mk('groups', 'Dozvole', 'warn',
      'Tvoj nalog nije u grupi: ' + missing.join(', '),
      'Bez ovih grupa ne možeš da menjaš podešavanja štampača bez lozinke administratora.',
      [{ id: 'add-groups', label: 'Dodaj me u grupe za štampu', elevated: true, primary: true }])
  }
  return mk('groups', 'Dozvole', 'ok', 'Nalog ima potrebne dozvole za štampu.')
}

async function checkFirmwareHint (printer, catalogModel) {
  if (!catalogModel || catalogModel.family !== 'hp-zjstream') {
    return mk('firmware', 'Firmware štampača', 'skip', 'Ne odnosi se na ovaj model.')
  }
  if (IS_LINUX) {
    const candidates = ['/usr/share/foo2zjs/firmware', '/usr/share/foo2zjs']
    let found = false
    for (const c of candidates) {
      try {
        const files = fs.readdirSync(c)
        if (files.some(f => /^sihp.*\.dl$/i.test(f))) { found = true; break }
      } catch (e) {}
    }
    if (!found) {
      return mk('firmware', 'Firmware štampača', 'error',
        'Nedostaje firmware fajl za ovaj štampač.',
        'Ovaj model pri svakom uključenju mora da dobije firmware sa računara. Bez njega štampač primi posao ali ne odštampa ništa — što najviše liči na "pokvaren štampač".',
        [{ id: 'open-drivers', label: 'Preuzmi firmware (foo2zjs)', primary: true }])
    }
    return mk('firmware', 'Firmware štampača', 'ok', 'Firmware fajl za ZjStream štampač je prisutan.')
  }
  return mk('firmware', 'Firmware štampača', 'info',
    'Ovaj model traži firmware pri svakom uključenju — o tome brine drajver.',
    'Ako štampač "proguta" posao a ništa ne izađe, isključi ga i ponovo uključi dok je računar upaljen, pa probaj opet.')
}

/* ------------------------------------------------------------------ */
/* Pokretanje svih provera                                             */
/* ------------------------------------------------------------------ */

async function runAll (ctx) {
  const { printer, printers, drivers, catalogModel, usbProblems, usbHubs, usbControllers } = ctx || {}
  const checks = [
    () => checkSpooler(),
    () => checkPrinterExists(printer, printers),
    () => checkUsbDevice(printer),
    () => checkUsbSignal(printer, usbProblems, usbHubs, usbControllers),
    () => checkNetwork(printer),
    () => checkOffline(printer),
    () => checkPaused(printer),
    () => checkErrorState(printer),
    () => checkDriver(printer, printers, drivers),
    () => checkFirmwareHint(printer, catalogModel),
    () => checkQueue(printer),
    () => checkSpoolFolder(),
    () => checkDefault(printer, printers),
    () => checkLinuxGroups(),
    () => checkHistoryLog()
  ]

  const results = []
  for (const c of checks) {
    try {
      results.push(await c())
    } catch (e) {
      results.push(mk('err', 'Provera', 'warn', 'Provera nije mogla da se izvrši: ' + (e && e.message)))
    }
  }

  const visible = results.filter(r => r.status !== 'skip')
  const errors = visible.filter(r => r.status === 'error')
  const warns = visible.filter(r => r.status === 'warn')

  let verdict, summary
  if (errors.length) {
    verdict = 'error'
    summary = errors.length === 1
      ? 'Pronađen je 1 problem koji sprečava štampanje.'
      : 'Pronađeno je ' + errors.length + ' problema koji sprečavaju štampanje.'
  } else if (warns.length) {
    verdict = 'warn'
    summary = 'Štampanje bi trebalo da radi, ali ima ' + warns.length + ' stvari koje vredi srediti.'
  } else {
    verdict = 'ok'
    summary = 'Sve je u redu — nije pronađen nijedan problem.'
  }

  return {
    verdict,
    summary,
    checks: results,
    fixes: dedupeFixes(errors.concat(warns)),
    ranAt: new Date().toISOString()
  }
}

function dedupeFixes (checks) {
  const seen = new Set()
  const out = []
  for (const c of checks) {
    for (const f of c.fixes || []) {
      if (seen.has(f.id)) continue
      seen.add(f.id)
      out.push({ ...f, fromCheck: c.id, checkTitle: c.title })
    }
  }
  return out
}

function mk (id, title, status, message, explain, fixes) {
  return { id, title, status, message, explain: explain || null, fixes: fixes || [] }
}

/* ------------------------------------------------------------------ */
/* Popravke                                                            */
/* ------------------------------------------------------------------ */

async function applyFix (fixId, ctx = {}) {
  const printer = ctx.printer
  const name = printer && printer.name

  switch (fixId) {
    case 'restart-spooler': {
      if (IS_WIN) {
        const r = await powershellElevated([
          'Stop-Service -Name Spooler -Force -EA SilentlyContinue',
          'Start-Sleep -Milliseconds 800',
          'Set-Service -Name Spooler -StartupType Automatic -EA SilentlyContinue',
          'Start-Service -Name Spooler',
          '"OK"'
        ].join('\n'), { timeout: 90000 })
        return res(r.ok, 'Servis za štampu je ponovo pokrenut.', 'Nije uspelo pokretanje servisa (potrebna administratorska prava).', r)
      }
      const r = await runElevated('systemctl', ['restart', 'cups'], { timeout: 60000 })
      return res(r.ok, 'CUPS je ponovo pokrenut.', 'Nije uspelo pokretanje CUPS-a.', r)
    }

    case 'purge-spool': {
      if (!IS_WIN) {
        const r = await runElevated('sh', ['-c', 'systemctl stop cups; rm -f /var/spool/cups/d*; systemctl start cups'], { timeout: 90000 })
        return res(r.ok, 'Privremeni fajlovi su obrisani.', 'Nije uspelo brisanje.', r)
      }
      const r = await powershellElevated([
        'Stop-Service -Name Spooler -Force',
        'Start-Sleep -Milliseconds 800',
        '$dir = Join-Path $env:SystemRoot "System32\\spool\\PRINTERS"',
        'Get-ChildItem $dir -File -EA SilentlyContinue | Remove-Item -Force -EA SilentlyContinue',
        'Start-Service -Name Spooler',
        '"OK"'
      ].join('\n'), { timeout: 90000 })
      return res(r.ok, 'Privremeni fajlovi su obrisani i servis je ponovo pokrenut.', 'Nije uspelo čišćenje.', r)
    }

    case 'clear-queue':
      if (!name) return { ok: false, message: 'Nije izabran štampač.' }
      return await jobsMod.clearQueue(name)

    case 'resume':
      if (!name) return { ok: false, message: 'Nije izabran štampač.' }
      return await jobsMod.pauseResume(name, false)

    case 'pause':
      if (!name) return { ok: false, message: 'Nije izabran štampač.' }
      return await jobsMod.pauseResume(name, true)

    case 'set-online': {
      if (!name) return { ok: false, message: 'Nije izabran štampač.' }
      if (IS_WIN) {
        const r = await powershellElevated([
          '$n = ' + psq(name),
          'if (Get-Command Set-Printer -EA SilentlyContinue) {',
          '  $p = Get-Printer -Name $n -EA SilentlyContinue',
          '  if ($p) { Set-Printer -Name $n -Published $false -EA SilentlyContinue }',
          '}',
          '$w = Get-WmiObject Win32_Printer | Where-Object { $_.Name -eq $n }',
          'if ($w) { $w.Resume() | Out-Null }',
          '$reg = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers\\$n"',
          'if (Test-Path $reg) { $a = (Get-ItemProperty $reg).Attributes; if ($a) { Set-ItemProperty $reg -Name Attributes -Value ($a -band (-bnot 0x00000400)) } }',
          'Restart-Service Spooler -Force',
          '"OK"'
        ].join('\n'), { timeout: 90000 })
        return res(r.ok, 'Štampač je vraćen u rad. Sačekaj par sekundi i osveži listu.', 'Nije uspelo — probaj ručno: Podešavanja → Bluetooth i uređaji → Štampači → skini kvačicu sa "Use Printer Offline".', r)
      }
      const r = await runElevated('cupsenable', [name], { timeout: 30000 })
      return res(r.ok, 'Štampač je vraćen u rad.', 'Nije uspelo.', r)
    }

    case 'set-default': {
      if (!name) return { ok: false, message: 'Nije izabran štampač.' }
      if (IS_WIN) {
        const r = await powershell([
          '$n = ' + psq(name),
          '$w = Get-WmiObject Win32_Printer | Where-Object { $_.Name -eq $n }',
          'if ($w) { $w.SetDefaultPrinter() | Out-Null; "OK" } else { throw "nije pronadjen" }'
        ].join('\n'), { timeout: 30000 })
        return res(r.ok && /OK/.test(r.stdout), 'Štampač "' + name + '" je sada podrazumevani.', 'Nije uspelo postavljanje.', r)
      }
      const r = await run('lpoptions', ['-d', name], { timeout: 20000 })
      return res(r.ok, 'Štampač "' + name + '" je sada podrazumevani.', 'Nije uspelo.', r)
    }

    case 'restart-device': {
      if (!IS_WIN) return { ok: false, message: 'Dostupno samo na Windows-u.' }
      const devId = printer && printer.usbDevice && printer.usbDevice.deviceId
      if (!devId) return { ok: false, message: 'Nije pronađen USB uređaj za restart.' }
      const r = await powershellElevated([
        '$id = ' + psq(devId),
        'if (Get-Command Get-PnpDevice -EA SilentlyContinue) {',
        '  Disable-PnpDevice -InstanceId $id -Confirm:$false -EA Stop',
        '  Start-Sleep -Seconds 2',
        '  Enable-PnpDevice -InstanceId $id -Confirm:$false -EA Stop',
        '  "OK"',
        '} else { throw "Ova verzija Windows-a ne podrzava restart uredjaja iz programa." }'
      ].join('\n'), { timeout: 90000 })
      return res(r.ok, 'USB uređaj je restartovan.', 'Nije uspelo. Ručno rešenje: izvuci USB kabl, sačekaj 10 sekundi i vrati ga.', r)
    }

    case 'usb-power': {
      if (!IS_WIN) return { ok: false, message: 'Dostupno samo na Windows-u.' }
      // Dva sloja: globalno "USB selective suspend" u planu napajanja,
      // i pojedinacno po USB habu ("Allow the computer to turn off this
      // device to save power"). Oba znaju da prekinu vezu sa stampacem.
      const SUB_USB = '2a737441-1930-4402-8d77-b2bebba308a3'
      const SET_SUSPEND = '48e6b7a6-50f5-4782-a5d4-53bb8f07e226'
      const r = await powershellElevated([
        'powercfg /SETACVALUEINDEX SCHEME_CURRENT ' + SUB_USB + ' ' + SET_SUSPEND + ' 0',
        'powercfg /SETDCVALUEINDEX SCHEME_CURRENT ' + SUB_USB + ' ' + SET_SUSPEND + ' 0',
        'powercfg /SETACTIVE SCHEME_CURRENT',
        '',
        '$n = 0',
        '$dev = Get-WmiObject Win32_PnPEntity | Where-Object { $_.Service -eq "usbhub" -or $_.Service -eq "USBHUB3" -or $_.Service -eq "usbprint" }',
        'foreach ($d in $dev) {',
        '  $key = "HKLM:\\SYSTEM\\CurrentControlSet\\Enum\\" + $d.PNPDeviceID + "\\Device Parameters"',
        '  if (Test-Path $key) {',
        '    New-ItemProperty -Path $key -Name "AllowIdleIrpInD3" -Value 0 -PropertyType DWord -Force | Out-Null',
        '    New-ItemProperty -Path $key -Name "EnhancedPowerManagementEnabled" -Value 0 -PropertyType DWord -Force | Out-Null',
        '    New-ItemProperty -Path $key -Name "SelectiveSuspendEnabled" -Value 0 -PropertyType DWord -Force | Out-Null',
        '    $n = $n + 1',
        '  }',
        '}',
        '"OK: podeseno uredjaja = " + $n'
      ].join('\n'), { timeout: 120000 })

      return res(r.ok,
        'Štedljivi režim za USB portove je isključen. ' +
        'Isključi i ponovo uključi štampač, pa pokreni proveru — promena važi od sledećeg priključivanja.',
        'Nije uspelo (potrebna su administratorska prava). ' +
        'Ručno: Upravljač uređajima → USB kontroleri → svaki „USB Root Hub" → ' +
        'Svojstva → Upravljanje napajanjem → skini kvačicu sa „Dozvoli računaru da isključi ovaj uređaj".',
        r)
    }

    case 'enable-history':
      return await jobsMod.enableHistoryLog()

    case 'add-groups': {
      if (!IS_LINUX) return { ok: false, message: 'Dostupno samo na Linux-u.' }
      const user = os.userInfo().username
      const r = await runElevated('usermod', ['-aG', 'lp,lpadmin', user], { timeout: 60000 })
      return res(r.ok, 'Dodat si u grupe za štampu. Odjavi se i prijavi da bi promena počela da važi.', 'Nije uspelo dodavanje u grupe.', r)
    }

    case 'rescan':
      return { ok: true, message: 'Ponovo pretražujem uređaje...', rescan: true }

    case 'open-drivers':
      return { ok: true, message: 'Otvaram deo za drajvere.', navigate: 'drivers' }

    default:
      return { ok: false, message: 'Nepoznata popravka: ' + fixId }
  }
}

function res (ok, okMsg, failMsg, r) {
  return {
    ok,
    message: ok ? okMsg : failMsg,
    detail: r ? ((r.stdout || '') + '\n' + (r.stderr || '')).trim().slice(0, 3000) : null
  }
}

function psq (s) {
  return "'" + String(s).replace(/'/g, "''") + "'"
}

module.exports = { runAll, applyFix }
