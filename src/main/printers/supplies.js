'use strict'
/**
 * Nivo tonera / mastila.
 *
 * Realnost (vazno za UI):
 *  - Mrezni stampaci sa SNMP-om -> tacan podatak iz Printer-MIB-a.
 *  - CUPS na Linux-u cesto ima "marker-levels" atribute -> tacan podatak.
 *  - Host-based USB stampaci (HP P1005/1020, mnogi jeftini laseri) NE prijavljuju
 *    nista. Za njih se koristi procena po broju odstampanih strana.
 */
const { run, IS_WIN, IS_LINUX } = require('../util/exec')

let snmp = null
try { snmp = require('net-snmp') } catch (e) { snmp = null }

/* Printer-MIB (RFC 3805) */
const OID = {
  suppliesDesc: '1.3.6.1.2.1.43.11.1.1.6.1',
  suppliesLevel: '1.3.6.1.2.1.43.11.1.1.9.1',
  suppliesMax: '1.3.6.1.2.1.43.11.1.1.8.1',
  suppliesUnit: '1.3.6.1.2.1.43.11.1.1.7.1',
  markerLifeCount: '1.3.6.1.2.1.43.10.2.1.4.1.1',
  deviceDescr: '1.3.6.1.2.1.25.3.2.1.3.1',
  serial: '1.3.6.1.2.1.43.5.1.1.17.1',
  printerStatus: '1.3.6.1.2.1.25.3.5.1.1.1'
}

function snmpWalk (host, community, oid, timeoutMs) {
  return new Promise((resolve) => {
    if (!snmp) return resolve(null)
    let session
    try {
      session = snmp.createSession(host, community || 'public', {
        timeout: timeoutMs || 2500,
        retries: 1,
        version: snmp.Version2c
      })
    } catch (e) { return resolve(null) }

    const out = []
    let done = false
    const finish = (val) => {
      if (done) return
      done = true
      try { session.close() } catch (e) {}
      resolve(val)
    }
    const guard = setTimeout(() => finish(out.length ? out : null), (timeoutMs || 2500) + 1500)

    try {
      session.subtree(oid, 20, (varbinds) => {
        for (const vb of varbinds) {
          if (snmp.isVarbindError(vb)) continue
          out.push({ oid: vb.oid, value: Buffer.isBuffer(vb.value) ? vb.value.toString('utf8') : vb.value })
        }
      }, (err) => {
        clearTimeout(guard)
        finish(err && !out.length ? null : out)
      })
    } catch (e) {
      clearTimeout(guard)
      finish(null)
    }
  })
}

function snmpGet (host, community, oids, timeoutMs) {
  return new Promise((resolve) => {
    if (!snmp) return resolve(null)
    let session
    try {
      session = snmp.createSession(host, community || 'public', { timeout: timeoutMs || 2500, retries: 1, version: snmp.Version2c })
    } catch (e) { return resolve(null) }
    session.get(oids, (err, varbinds) => {
      try { session.close() } catch (e) {}
      if (err) return resolve(null)
      const map = {}
      varbinds.forEach(vb => {
        if (snmp.isVarbindError(vb)) return
        map[vb.oid] = Buffer.isBuffer(vb.value) ? vb.value.toString('utf8') : vb.value
      })
      resolve(map)
    })
  })
}

function tailIndex (oid) {
  const parts = String(oid).split('.')
  return parts[parts.length - 1]
}

/** Ocitavanje preko SNMP-a (mrezni stampaci) */
async function readViaSnmp (host, community) {
  if (!snmp || !host) return null
  const [descs, levels, maxes, units] = await Promise.all([
    snmpWalk(host, community, OID.suppliesDesc),
    snmpWalk(host, community, OID.suppliesLevel),
    snmpWalk(host, community, OID.suppliesMax),
    snmpWalk(host, community, OID.suppliesUnit)
  ])
  if (!levels || !levels.length) return null

  const byIdx = {}
  const put = (arr, key) => (arr || []).forEach(v => {
    const i = tailIndex(v.oid)
    byIdx[i] = byIdx[i] || {}
    byIdx[i][key] = v.value
  })
  put(descs, 'desc'); put(levels, 'level'); put(maxes, 'max'); put(units, 'unit')

  const supplies = Object.keys(byIdx).map(i => {
    const s = byIdx[i]
    const lvl = Number(s.level)
    const max = Number(s.max)
    let percent = null
    let state = 'ok'
    if (lvl === -2) { state = 'unknown' }
    else if (lvl === -3) { state = 'ok'; percent = null } // "some remaining"
    else if (max > 0 && lvl >= 0) { percent = Math.max(0, Math.min(100, Math.round(lvl / max * 100))) }

    if (percent !== null) {
      if (percent <= 5) state = 'empty'
      else if (percent <= 20) state = 'low'
    }
    return {
      name: String(s.desc || 'Potrošni materijal ' + i),
      percent,
      raw: { level: lvl, max },
      state,
      color: guessColor(String(s.desc || ''))
    }
  }).filter(s => s.name)

  const extra = await snmpGet(host, community, [OID.markerLifeCount, OID.deviceDescr, OID.serial])

  return {
    source: 'snmp',
    accurate: true,
    supplies,
    pageCount: extra ? Number(extra[OID.markerLifeCount]) || null : null,
    deviceDescription: extra ? extra[OID.deviceDescr] || null : null,
    serial: extra ? extra[OID.serial] || null : null
  }
}

function guessColor (desc) {
  const d = desc.toLowerCase()
  if (/black|crn|\bk\b/.test(d)) return '#222222'
  if (/cyan|plav/.test(d)) return '#00b0d8'
  if (/magenta|roze|purpur/.test(d)) return '#d6009a'
  if (/yellow|zut|žut/.test(d)) return '#e8c000'
  if (/drum|bubanj|fuser|maintenance/.test(d)) return '#8a7de0'
  return '#4a90d9'
}

/** Ocitavanje iz CUPS-a (Linux) */
async function readViaCups (printerName) {
  if (!IS_LINUX || !printerName) return null
  const r = await run('lpstat', ['-l', '-p', printerName], { timeout: 15000 })
  const txt = r.stdout || ''

  const names = matchAttr(txt, 'marker-names')
  const levels = matchAttr(txt, 'marker-levels')
  const colors = matchAttr(txt, 'marker-colors')
  const types = matchAttr(txt, 'marker-types')
  if (!levels) return null

  const lvlArr = levels.split(',').map(s => parseInt(s.trim(), 10))
  const nameArr = names ? names.split(',').map(s => s.trim().replace(/^'|'$/g, '')) : []
  const colArr = colors ? colors.split(',').map(s => s.trim()) : []
  const typeArr = types ? types.split(',').map(s => s.trim()) : []

  const supplies = lvlArr.map((lvl, i) => {
    const percent = lvl >= 0 && lvl <= 100 ? lvl : null
    let state = 'ok'
    if (percent === null) state = 'unknown'
    else if (percent <= 5) state = 'empty'
    else if (percent <= 20) state = 'low'
    return {
      name: nameArr[i] || typeArr[i] || 'Toner ' + (i + 1),
      percent,
      raw: { level: lvl, max: 100 },
      state,
      color: /^#[0-9a-f]{6}$/i.test(colArr[i] || '') ? colArr[i] : guessColor(nameArr[i] || typeArr[i] || '')
    }
  })

  return { source: 'cups', accurate: true, supplies, pageCount: null }
}

function matchAttr (txt, key) {
  const m = new RegExp(key + '\\s*=\\s*(.+)', 'i').exec(txt)
  return m ? m[1].trim() : null
}

/**
 * Procena po broju odstampanih strana.
 * counter = {pagesPrinted, cartridgeInstalledAt}
 * spec    = {model, yieldPages}
 */
function estimate (counter, spec) {
  const yieldPages = (spec && spec.yieldPages) || 1500
  const used = Math.max(0, (counter && counter.pagesSinceCartridge) || 0)
  const percent = Math.max(0, Math.min(100, Math.round((1 - used / yieldPages) * 100)))
  let state = 'ok'
  if (percent <= 5) state = 'empty'
  else if (percent <= 20) state = 'low'
  return {
    source: 'estimate',
    accurate: false,
    supplies: [{
      name: 'Toner' + (spec && spec.model ? ' (' + spec.model + ')' : ''),
      percent,
      raw: { used, yieldPages },
      state,
      color: '#222222'
    }],
    pageCount: (counter && counter.pagesPrinted) || 0,
    estimateInfo: {
      used,
      yieldPages,
      remaining: Math.max(0, yieldPages - used),
      model: spec && spec.model
    }
  }
}

/**
 * Glavni ulaz. Uvek vraca rezultat — ako nema tacnog ocitavanja, vraca procenu.
 */
async function read (printer, options = {}) {
  const community = options.community || 'public'

  if (printer && printer.host && !options.skipSnmp) {
    const viaSnmp = await readViaSnmp(printer.host, community)
    if (viaSnmp && viaSnmp.supplies.length) return viaSnmp
  }

  if (IS_LINUX && printer) {
    const viaCups = await readViaCups(printer.name)
    if (viaCups && viaCups.supplies.length) return viaCups
  }

  if (options.counter) {
    const est = estimate(options.counter, options.spec)
    est.reason = printer && /usb/i.test(printer.connection || '')
      ? 'Ovaj štampač je povezan preko USB-a i ne prijavljuje nivo tonera. Prikazana je procena na osnovu broja odštampanih strana.'
      : 'Štampač nije odgovorio na upit o nivou tonera. Prikazana je procena na osnovu broja odštampanih strana.'
    return est
  }

  return {
    source: 'none',
    accurate: false,
    supplies: [],
    reason: 'Nema podataka o tonerima za ovaj štampač.'
  }
}

module.exports = { read, readViaSnmp, readViaCups, estimate, snmpAvailable: () => !!snmp }
