/* global window, document, Editor */
'use strict'

// NAPOMENA: mora `const`, ne `var` — `var pd` bi pokusao da prepise
// read-only svojstvo koje je postavio contextBridge i srusio bi skriptu.
const PD = window.pd


/* Nacrtane ikone — nema emoji-ja nigde u UI-ju. */
function svgIcon (paths, size) {
  size = size || 16
  return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" ' +
    'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    paths + '</svg>'
}

var ICO = {
  page:    svgIcon('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>'),
  pulse:   svgIcon('<path d="M3 12h4l2.5-6 4 12L16 12h5"/>'),
  star:    svgIcon('<path d="m12 3.5 2.6 5.6 6 .8-4.4 4.2 1.1 6-5.3-2.9-5.3 2.9 1.1-6L3.4 9.9l6-.8z"/>'),
  refresh: svgIcon('<path d="M20 12a8 8 0 1 1-2.5-5.8"/><path d="M20 4v5h-5"/>'),
  image:   svgIcon('<rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8.5" cy="10" r="1.8"/><path d="m4 17 5-4.5 4 3.5 3-2.5 4 4"/>'),
  globe:   svgIcon('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 2.5 15.3 0 18M12 3c-2.5 2.7-2.5 15.3 0 18"/>'),
  play:    svgIcon('<path d="M8 5.5 18 12 8 18.5z"/>'),
  shield:  svgIcon('<path d="M12 3l7 3v5.5c0 4.3-2.9 8.2-7 9.5-4.1-1.3-7-5.2-7-9.5V6z"/>', 13),
  undo:    svgIcon('<path d="M4 12a8 8 0 1 1 2.5 5.8"/><path d="M4 20v-5h5"/>'),
  plug:    svgIcon('<path d="M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0z"/><path d="M12 18v3"/>', 34),
  check:   svgIcon('<path d="m5 12.5 4.5 4.5L19 7.5"/>', 24),
  warn:    svgIcon('<path d="M12 4 2.5 20h19z"/><path d="M12 10v4.5M12 17.5h.01"/>', 24)
}

var S = {
  printers: [],
  physical: [],
  selected: null,
  info: null,
  settings: {},
  lastDiag: null,
  drvModelId: null
}

/* ------------------------------------------------------------------ */
/* Pomocne funkcije                                                    */
/* ------------------------------------------------------------------ */

function $ (id) { return document.getElementById(id) }
function el (tag, cls, html) {
  var e = document.createElement(tag)
  if (cls) e.className = cls
  if (html != null) e.innerHTML = html
  return e
}
function esc (s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function toast (msg, kind, ms) {
  var t = el('div', 'toast ' + (kind || ''), esc(msg).replace(/\n/g, '<br>'))
  $('toasts').appendChild(t)
  setTimeout(function () {
    t.style.transition = 'opacity .3s'
    t.style.opacity = '0'
    setTimeout(function () { t.remove() }, 320)
  }, ms || 5200)
}

function busy (on, text) {
  $('overlayText').textContent = text || 'Radim…'
  $('overlay').classList.toggle('on', !!on)
}

function fmtDate (iso) {
  if (!iso) return '—'
  var d = new Date(iso)
  if (isNaN(d.getTime())) return '—'
  return d.toLocaleString('sr-RS', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

function healthIcon (h) {
  return h === 'ok' ? '✓' : (h === 'warn' ? '!' : (h === 'error' ? '✕' : 'i'))
}

/* ------------------------------------------------------------------ */
/* Navigacija                                                          */
/* ------------------------------------------------------------------ */

function goto (view) {
  document.querySelectorAll('.navbtn').forEach(function (b) {
    b.classList.toggle('active', b.dataset.view === view)
  })
  document.querySelectorAll('.view').forEach(function (v) {
    v.classList.toggle('active', v.id === 'view-' + view)
  })
  if (view === 'queue') loadQueue()
  if (view === 'drivers') loadDrivers()
  if (view === 'editor' && window.editorShown) window.editorShown()
}

document.querySelectorAll('.navbtn').forEach(function (b) {
  b.onclick = function () { goto(b.dataset.view) }
})
document.querySelectorAll('[data-goto]').forEach(function (b) {
  b.onclick = function () { goto(b.dataset.goto) }
})
if (/[?&]view=editor/.test(window.location.search)) goto('editor')

/** Mali prozor sa izborom; vraca value kliknutog dugmeta (null = Otkaži) */
function ask (title, text, buttons) {
  return new Promise(function (resolve) {
    $('askTitle').textContent = title
    $('askText').textContent = text
    var row = $('askBtns')
    row.innerHTML = ''
    buttons.concat([{ label: 'Otkaži', value: null, cls: 'ghost' }]).forEach(function (b) {
      var btn = el('button', 'btn ' + (b.cls || ''), esc(b.label))
      btn.onclick = function () { $('askBox').classList.remove('on'); resolve(b.value) }
      row.appendChild(btn)
    })
    $('askBox').classList.add('on')
  })
}

/* ------------------------------------------------------------------ */
/* Stampaci                                                            */
/* ------------------------------------------------------------------ */

function printerLabel (p) {
  return p.name + (p.virtual ? '  (virtuelni)' : '')
}

function fillPrinterSelects () {
  var lists = ['diagPrinter', 'drvPrinter', 'queuePrinter', 'selPrinter']
  lists.forEach(function (id) {
    var sel = $(id)
    if (!sel) return
    var prev = sel.value
    sel.innerHTML = ''
    var source = id === 'selPrinter' ? S.printers : S.printers
    source.forEach(function (p) {
      var o = el('option')
      o.value = p.name
      o.textContent = printerLabel(p)
      sel.appendChild(o)
    })
    if (prev && source.some(function (p) { return p.name === prev })) sel.value = prev
    else if (S.selected) sel.value = S.selected.name
  })
}

async function loadPrinters (force) {
  var r = await PD.listPrinters({ force: !!force })
  if (!r.ok) { toast(r.message, 'err'); return }

  S.printers = r.printers
  S.physical = r.physical

  if (!S.selected || !S.printers.some(function (p) { return p.name === S.selected.name })) {
    S.selected = S.physical[0] || S.printers[0] || null
  } else {
    S.selected = S.printers.find(function (p) { return p.name === S.selected.name })
  }

  $('scanTime').textContent = 'Poslednja provera: ' + fmtDate(r.scannedAt)
  if (r.warning) toast(r.warning, 'warn', 9000)

  renderPrinterList()
  fillPrinterSelects()
  renderHomeSummary()
}

function renderPrinterList () {
  var host = $('printerList')
  host.innerHTML = ''
  var showVirtual = $('showVirtual').checked
  var list = showVirtual ? S.printers : S.physical

  if (!list.length) {
    host.appendChild(el('div', 'empty',
      '<div style="color:var(--dim);margin-bottom:10px">' + ICO.plug + '</div>' +
      '<div style="font-size:15px;margin-bottom:6px">Nije pronađen nijedan štampač</div>' +
      '<div>Proveri da li je štampač uključen i povezan, pa klikni „Potraži ponovo".</div>'))
    $('printerDetail').innerHTML = ''
    return
  }

  list.forEach(function (p) {
    var item = el('div', 'pitem' + (S.selected && S.selected.name === p.name ? ' sel' : ''))
    item.appendChild(el('div', 'dot ' + p.health))

    var mid = el('div', 'grow')
    mid.appendChild(el('div', 'nm', esc(p.name)))
    var bits = [p.connection, p.statusText]
    if (p.driver) bits.push(p.driver)
    mid.appendChild(el('div', 'meta', esc(bits.filter(Boolean).join('  ·  '))))
    if (p.errorText) mid.appendChild(el('div', 'meta', '<span style="color:var(--err)">' + esc(p.errorText) + '</span>'))
    item.appendChild(mid)

    var tags = el('div', 'row')
    if (p.isDefault) tags.appendChild(el('span', 'tag def', 'podrazumevani'))
    if (p.virtual) tags.appendChild(el('span', 'tag virt', 'PDF'))
    item.appendChild(tags)

    item.onclick = function () {
      S.selected = p
      renderPrinterList()
      fillPrinterSelects()
      renderPrinterDetail(p)
    }
    host.appendChild(item)
  })

  if (S.selected) renderPrinterDetail(S.selected)
}

async function renderPrinterDetail (p) {
  var host = $('printerDetail')
  host.innerHTML = ''

  var card = el('div', 'card')
  card.appendChild(el('h3', null, esc(p.name)))

  var rows = [
    ['Stanje', p.statusText + (p.errorText ? ' — ' + p.errorText : '')],
    ['Veza', p.connection + (p.host ? '  (' + p.host + ')' : '')],
    ['Drajver', p.driver || 'nepoznat'],
    ['Port', p.port || '—']
  ]
  if (S.settings.advancedMode) {
    rows.push(['Podrazumevani', p.isDefault ? 'da' : 'ne'])
    rows.push(['Offline', p.offline ? 'da' : 'ne'])
    rows.push(['Pauziran', p.paused ? 'da' : 'ne'])
    if (p.usbDevice) rows.push(['USB uređaj', p.usbDevice.name + (p.usbDevice.vid ? '  (' + p.usbDevice.vid + ':' + p.usbDevice.pid + ')' : '')])
  }

  var tbl = el('table', 'tbl')
  rows.forEach(function (r) {
    var tr = el('tr')
    tr.appendChild(el('td', null, '<span style="color:var(--muted)">' + esc(r[0]) + '</span>'))
    tr.appendChild(el('td', null, esc(r[1])))
    tbl.appendChild(tr)
  })
  card.appendChild(tbl)

  var acts = el('div', 'row wrap')
  acts.style.marginTop = '14px'

  var bTest = el('button', 'btn primary sm', ICO.page + ' Probna strana')
  bTest.onclick = function () { doTestPage(p.name) }
  acts.appendChild(bTest)

  var bDiag = el('button', 'btn sm', ICO.pulse + ' Proveri problem')
  bDiag.onclick = function () { $('diagPrinter').value = p.name; goto('diag'); runDiagnostics() }
  acts.appendChild(bDiag)

  var bDef = el('button', 'btn sm', ICO.star + ' Postavi kao podrazumevani')
  bDef.disabled = p.isDefault
  bDef.onclick = async function () {
    busy(true, 'Postavljam…')
    var r = await PD.applyFix('set-default', p.name)
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err')
    if (r.ok) loadPrinters(true)
  }
  acts.appendChild(bDef)

  var bPause = el('button', 'btn sm', p.paused ? '▶ Nastavi štampanje' : '⏸ Pauziraj')
  bPause.onclick = async function () {
    busy(true)
    var r = await PD.pausePrinter(p.name, !p.paused)
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err')
    loadPrinters(true)
  }
  acts.appendChild(bPause)

  card.appendChild(acts)
  host.appendChild(card)

  // toner
  var sup = el('div', 'card')
  sup.appendChild(el('h3', null, 'Toner / mastilo'))
  sup.appendChild(el('div', 'empty', 'Očitavam…'))
  host.appendChild(sup)

  var sr = await PD.readSupplies(p.name)
  sup.innerHTML = ''
  sup.appendChild(el('h3', null, 'Toner / mastilo'))

  if (!sr.ok) {
    sup.appendChild(el('div', 'empty', esc(sr.message)))
    return
  }

  var data = sr.supplies
  if (!data.supplies.length) {
    sup.appendChild(el('div', 'empty', esc(data.reason || 'Nema podataka.')))
  } else {
    data.supplies.forEach(function (s) {
      var box = el('div', 'supply')
      var pct = s.percent == null ? null : s.percent
      var lbl = el('div', 'lbl')
      lbl.innerHTML = '<span>' + esc(s.name) + '</span><b>' + (pct == null ? 'nepoznato' : pct + '%') + '</b>'
      box.appendChild(lbl)
      var track = el('div', 'track')
      var lvl = el('div', 'lvl')
      lvl.style.width = (pct == null ? 100 : pct) + '%'
      lvl.style.background = pct == null ? 'var(--dim)'
        : (pct <= 10 ? 'var(--err)' : (pct <= 25 ? 'var(--warn)' : (s.color || 'var(--ok)')))
      track.appendChild(lvl)
      box.appendChild(track)
      sup.appendChild(box)
    })
  }

  var srcTxt = {
    snmp: 'Tačan podatak očitan direktno sa štampača (SNMP).',
    cups: 'Tačan podatak očitan preko CUPS-a.',
    estimate: null,
    none: null
  }[data.source]

  if (srcTxt) sup.appendChild(el('div', 'notice info', srcTxt))
  if (data.source === 'estimate') {
    var n = el('div', 'notice')
    var e = data.estimateInfo || {}
    n.innerHTML = '<b>Ovo je procena, ne tačan podatak.</b><br>' +
      esc(data.reason || '') +
      '<br>Odštampano od zamene ketridža: <b>' + (e.used || 0) + '</b> strana' +
      (e.yieldPages ? ' od očekivanih ~' + e.yieldPages : '') + '.'
    sup.appendChild(n)

    var b = el('button', 'btn sm', ICO.refresh + ' Zamenio sam ketridž — resetuj brojač')
    b.style.marginTop = '10px'
    b.onclick = async function () {
      var r = await PD.resetCartridge(p.name)
      toast(r.message, 'ok')
      renderPrinterDetail(p)
    }
    sup.appendChild(b)
  }

  if (data.pageCount) {
    sup.appendChild(el('div', 'notice info', 'Ukupno odštampanih strana na ovom štampaču: <b>' + data.pageCount + '</b>'))
  }
}

/* ------------------------------------------------------------------ */
/* Pocetna strana                                                      */
/* ------------------------------------------------------------------ */

function renderHomeSummary () {
  var host = $('homeSummaryBody')
  host.className = ''
  host.innerHTML = ''

  if (!S.physical.length) {
    host.className = 'empty'
    host.innerHTML = '<div style="color:var(--dim);margin-bottom:8px">' + ICO.plug + '</div>Nije pronađen nijedan štampač.<br>Proveri kabl i da li je štampač uključen.'
    return
  }

  var problems = S.physical.filter(function (p) { return p.health !== 'ok' })
  var v = el('div', 'verdict ' + (problems.length ? 'error' : 'ok'))
  v.appendChild(el('div', 'big', problems.length ? ICO.warn : ICO.check))
  var t = el('div', 'txt')
  if (problems.length) {
    t.innerHTML = '<strong>' + problems.length + ' štampač' + (problems.length > 1 ? 'a imaju' : ' ima') + ' problem</strong>' +
      '<span>' + esc(problems.map(function (p) { return p.name + ' — ' + (p.errorText || p.statusText) }).join('; ')) + '</span>'
  } else {
    t.innerHTML = '<strong>Sve izgleda u redu</strong><span>Pronađeno štampača: ' + S.physical.length + '</span>'
  }
  v.appendChild(t)
  host.appendChild(v)

  S.physical.forEach(function (p) {
    var row = el('div', 'row')
    row.style.padding = '8px 0'
    row.appendChild(el('div', 'dot ' + p.health))
    row.appendChild(el('div', 'grow', '<b>' + esc(p.name) + '</b><div class="meta" style="font-size:12.5px;color:var(--muted)">' +
      esc(p.connection + ' · ' + p.statusText) + '</div>'))
    host.appendChild(row)
  })
}

/* ------------------------------------------------------------------ */
/* Dijagnostika                                                        */
/* ------------------------------------------------------------------ */

async function runDiagnostics () {
  var name = $('diagPrinter').value || (S.selected && S.selected.name)
  busy(true, 'Proveravam štampač i sistem…')
  var r = await PD.runDiagnostics(name)
  busy(false)

  if (!r.ok) { toast(r.message, 'err'); return }
  S.lastDiag = r.result
  renderDiagnostics(r.result)

  var bad = r.result.checks.filter(function (c) { return c.status === 'error' }).length
  var badge = $('diagBadge')
  badge.textContent = String(bad)
  badge.classList.toggle('hidden', bad === 0)

  await loadPrinters(false)
}

function renderDiagnostics (result) {
  var host = $('diagResult')
  host.innerHTML = ''

  var v = el('div', 'verdict ' + result.verdict)
  v.appendChild(el('div', 'big', result.verdict === 'ok' ? ICO.check : ICO.warn))
  v.appendChild(el('div', 'txt',
    '<strong>' + esc(result.summary) + '</strong><span>Provereno ' +
    result.checks.filter(function (c) { return c.status !== 'skip' }).length + ' stvari · ' + fmtDate(result.ranAt) + '</span>'))
  host.appendChild(v)

  if (result.fixes.length) {
    var fx = el('div', 'card')
    fx.appendChild(el('h3', null, 'Popravi jednim klikom'))
    var row = el('div', 'row wrap')
    result.fixes.forEach(function (f) {
      var b = el('button', 'btn ' + (f.primary ? 'primary' : ''), esc(f.label) + (f.elevated ? ' ' + ICO.shield : ''))
      b.onclick = function () { applyFix(f.id, b) }
      row.appendChild(b)
    })
    fx.appendChild(row)
    if (result.fixes.some(function (f) { return f.elevated })) {
      fx.appendChild(el('div', 'notice info',
        ICO.shield + ' = Windows će tražiti dozvolu administratora. To je normalno — klikni „Da".'))
    }
    host.appendChild(fx)
  }

  var card = el('div', 'card')
  card.appendChild(el('h3', null, 'Detalji provere'))
  result.checks.filter(function (c) { return c.status !== 'skip' }).forEach(function (c) {
    var d = el('div', 'check')
    d.appendChild(el('div', 'st ' + c.status, healthIcon(c.status)))
    var body = el('div', 'grow')
    body.appendChild(el('div', 'ttl', esc(c.title)))
    body.appendChild(el('div', 'msg', esc(c.message)))
    if (c.explain) body.appendChild(el('div', 'exp', esc(c.explain)))
    if (c.fixes && c.fixes.length) {
      var acts = el('div', 'acts')
      c.fixes.forEach(function (f) {
        var b = el('button', 'btn sm' + (f.primary ? ' primary' : ''), esc(f.label) + (f.elevated ? ' ' + ICO.shield : ''))
        b.onclick = function () { applyFix(f.id, b) }
        acts.appendChild(b)
      })
      body.appendChild(acts)
    }
    d.appendChild(body)
    card.appendChild(d)
  })
  host.appendChild(card)
}

async function applyFix (fixId, btn) {
  var name = $('diagPrinter').value || (S.selected && S.selected.name)
  if (btn) { btn.disabled = true; btn.textContent = 'Radim…' }
  busy(true, 'Primenjujem popravku…')
  var r = await PD.applyFix(fixId, name)
  busy(false)

  toast(r.message, r.ok ? 'ok' : 'err', 7000)

  if (r.navigate) { goto(r.navigate); return }
  if (r.rescan || r.ok) {
    await loadPrinters(true)
    setTimeout(runDiagnostics, 600)
  } else if (btn) {
    btn.disabled = false
  }
}


/* ------------------------------------------------------------------ */
/* Zivo pracenje USB porta                                             */
/* ------------------------------------------------------------------ */

var usbWatching = false

function renderUsbSnap (snap) {
  var host = $('usbTestBody')
  if (!snap || !snap.supported) {
    host.className = 'empty'
    host.textContent = 'Praćenje USB-a radi samo na Windows-u.'
    return
  }

  host.className = ''
  var tone = { ok: 'ok', warn: 'warn', fail: 'error', none: 'info' }[snap.verdict] || 'info'
  var icon = snap.verdict === 'ok' ? ICO.check : (snap.verdict === 'fail' ? ICO.warn : ICO.warn)

  var box = el('div', 'verdict ' + (tone === 'error' ? 'error' : (tone === 'ok' ? 'ok' : 'warn')))
  box.appendChild(el('div', 'big', icon))
  box.appendChild(el('div', 'txt',
    '<strong>' + esc(snap.headline) + '</strong>' +
    '<span>Osveženo ' + fmtDate(snap.at) +
    (snap.changed ? ' — <b>stanje se upravo promenilo</b>' : '') + '</span>'))

  host.innerHTML = ''
  host.appendChild(box)

  if (snap.devices && snap.devices.length) {
    var t = el('table', 'tbl')
    t.innerHTML = '<tr><th>Uređaj</th><th>Stanje</th></tr>'
    snap.devices.forEach(function (d) {
      var stanje = d.descriptorFailure
        ? '<span style="color:var(--err)">nije prepoznat</span>'
        : (d.errorCode ? '<span style="color:var(--err)">' + esc(d.errorText || ('greška ' + d.errorCode)) + '</span>'
                       : '<span style="color:var(--ok)">radi</span>')
      var tr = el('tr')
      tr.innerHTML = '<td>' + esc(d.name) + '</td><td>' + stanje + '</td>'
      t.appendChild(tr)
    })
    host.appendChild(t)
  }
}

async function toggleUsbWatch () {
  usbWatching = !usbWatching
  var b = $('btnUsbWatch')
  b.textContent = usbWatching ? 'Isključi praćenje' : 'Uključi praćenje'
  b.classList.toggle('primary', usbWatching)
  $('usbSteps').style.display = usbWatching ? 'block' : 'none'

  if (!usbWatching) {
    await PD.watchUsb(false)
    var host = $('usbTestBody')
    host.className = 'empty'
    host.textContent = 'Praćenje je isključeno.'
    return
  }

  $('usbTestBody').className = 'empty'
  $('usbTestBody').textContent = 'Očitavam USB portove…'
  var r = await PD.usbSnapshot()
  if (r.ok) renderUsbSnap(r.snap)
  await PD.watchUsb(true)
}

/* ------------------------------------------------------------------ */
/* Drajveri                                                            */
/* ------------------------------------------------------------------ */

function drvManualMode () {
  var el2 = $('drvModeManual')
  return !!(el2 && el2.checked)
}

async function fillModelSelect () {
  var sel = $('drvModel')
  if (!sel || sel.options.length) return
  var r = await PD.driverCatalog()
  if (!r.ok) return
  r.models.forEach(function (m) {
    var o = el('option')
    o.value = m.id
    o.textContent = m.label
    sel.appendChild(o)
  })
}

async function loadDrivers () {
  await fillModelSelect()

  var manual = drvManualMode()
  $('drvPrinter').style.display = manual ? 'none' : ''
  $('drvModel').style.display = manual ? '' : 'none'

  var name = $('drvPrinter').value || (S.selected && S.selected.name)
  var modelId = manual ? $('drvModel').value : null
  S.drvModelId = modelId

  var r = await PD.driverRecipes(manual ? { modelId: modelId } : { name: name })
  var info = $('drvModelInfo')
  var host = $('drvRecipes')
  info.innerHTML = ''
  host.innerHTML = ''

  if (!r.ok) { toast(r.message, 'err'); return }

  if (r.model) {
    var c = el('div', 'card')
    c.appendChild(el('h3', null, 'Prepoznat model: ' + esc(r.model.label)))
    if (r.model.notes && r.model.notes.length) {
      var ul = el('ul')
      ul.style.cssText = 'margin:0;padding-left:20px;font-size:13.5px;color:var(--muted)'
      r.model.notes.forEach(function (n) { ul.appendChild(el('li', null, esc(n))) })
      c.appendChild(ul)
    }
    info.appendChild(c)
  }

  var card = el('div', 'card')
  card.appendChild(el('h3', null, 'Načini instalacije — probaj redom odozgo'))

  var confLabel = { official: 'zvanično', inbox: 'ugrađeno', community: 'obilazno rešenje' }

  r.recipes.forEach(function (rec) {
    var d = el('div', 'recipe')
    var h = el('h4')
    h.innerHTML = esc(rec.title) +
      (rec.confidence ? ' <span class="conf ' + rec.confidence + '">' + confLabel[rec.confidence] + '</span>' : '') +
      (rec.elevated ? ' <span class="tag">' + ICO.shield + ' admin</span>' : '')
    d.appendChild(h)
    if (rec.description) d.appendChild(el('p', null, esc(rec.description)))

    var b = el('button', 'btn sm primary', rec.kind === 'open-url' ? ICO.globe + ' Otvori stranicu' : ICO.play + ' Pokreni')
    b.onclick = function () { runRecipe(rec, b) }
    d.appendChild(b)
    card.appendChild(d)
  })

  host.appendChild(card)
}

async function runRecipe (rec, btn) {
  var name = $('drvPrinter').value || (S.selected && S.selected.name)
  var opts = {}

  if (rec.kind === 'inf') {
    var pick = await PD.pickInf()
    if (!pick.ok) { toast('Otkazano.', 'warn'); return }
    opts.infPath = pick.path
  }

  btn.disabled = true
  busy(true, 'Pripremam…')
  PD.onDriverProgress(function (info) {
    if (info && info.text) $('overlayText').textContent = info.text
  })
  var r = await PD.runRecipe(rec.id, name, opts, S.drvModelId || null)
  busy(false)
  btn.disabled = false

  toast(r.message || (r.ok ? 'Gotovo.' : 'Nije uspelo.'), r.ok ? 'ok' : 'err', 9000)

  var logBox = $('drvLog')
  var logBody = $('drvLogBody')
  logBody.innerHTML = ''
  if (r.steps && r.steps.length) {
    logBox.classList.remove('hidden')
    r.steps.forEach(function (s) {
      var d = el('div', 'check')
      d.appendChild(el('div', 'st ' + (s.ok ? 'ok' : 'error'), s.ok ? '✓' : '✕'))
      var body = el('div', 'grow')
      body.appendChild(el('div', 'ttl', esc(s.label)))
      if (s.detail && S.settings.advancedMode) body.appendChild(el('pre', 'log', esc(s.detail)))
      d.appendChild(body)
      logBody.appendChild(d)
    })
  } else {
    logBox.classList.add('hidden')
  }

  if (r.ok) setTimeout(function () { loadPrinters(true) }, 1500)
}

/* ------------------------------------------------------------------ */
/* Red za stampu i istorija                                            */
/* ------------------------------------------------------------------ */

async function loadQueue () {
  var name = $('queuePrinter').value || (S.selected && S.selected.name)

  var qr = await PD.currentJobs(name)
  var host = $('queueBody')
  host.innerHTML = ''

  if (!qr.ok || !qr.jobs.length) {
    host.appendChild(el('div', 'empty', 'Red za štampu je prazan.'))
  } else {
    var tbl = el('table', 'tbl')
    tbl.innerHTML = '<tr><th>Dokument</th><th>Stanje</th><th>Strane</th><th>Poslato</th><th></th></tr>'
    qr.jobs.forEach(function (j) {
      var tr = el('tr')
      tr.innerHTML =
        '<td>' + esc(j.document) + (j.stuck ? ' <span class="tag" style="border-color:var(--err);color:var(--err)">zaglavljen</span>' : '') + '</td>' +
        '<td>' + esc(j.status) + '</td>' +
        '<td>' + (j.pages || '—') + '</td>' +
        '<td>' + fmtDate(j.submittedAt) + '</td>'
      var td = el('td')
      var b = el('button', 'btn sm danger', 'Otkaži')
      b.onclick = async function () {
        var r = await PD.cancelJob(j.queue, j.id)
        toast(r.message, r.ok ? 'ok' : 'err')
        loadQueue()
      }
      td.appendChild(b)
      tr.appendChild(td)
      tbl.appendChild(tr)
    })
    host.appendChild(tbl)
  }

  var hr = await PD.history(name, 60)
  if (!hr.ok) return

  // predlozi
  var sh = $('suggBody')
  sh.innerHTML = ''
  if (!hr.suggestions.length) {
    sh.className = 'empty'
    sh.textContent = 'Kada nešto odštampaš, ovde ću predlagati šta bi mogao ponovo.'
  } else {
    sh.className = ''
    hr.suggestions.forEach(function (s) {
      var d = el('div', 'sugg')
      d.appendChild(el('div', 'grow', '<b>' + esc(s.title) + '</b><div class="why">' + esc(s.reason) + '</div>'))
      if (s.entry && s.entry.layout) {
        var b = el('button', 'btn sm primary', ICO.image + ' Otvori u editoru')
        b.onclick = function () {
          Editor.fromLayout(s.entry.layout)
          goto('editor')
          toast('Raspored je učitan. Klikni „Štampaj" kada budeš spreman.', 'ok')
        }
        d.appendChild(b)
      } else if (s.entry && s.entry.kind === 'test') {
        var b2 = el('button', 'btn sm', ICO.page + ' Probna strana')
        b2.onclick = function () { doTestPage(name) }
        d.appendChild(b2)
      }
      sh.appendChild(d)
    })
  }

  // istorija
  var hb = $('histBody')
  hb.innerHTML = ''
  var merged = hr.own.concat(hr.system.map(function (x) {
    return { id: x.id, at: x.submittedAt, title: x.document, printer: x.queue, pages: x.pages, kind: 'system' }
  }))
  merged.sort(function (a, b) { return String(b.at).localeCompare(String(a.at)) })

  if (!merged.length) {
    hb.appendChild(el('div', 'empty', 'Još nema zabeleženih štampanja.'))
  } else {
    var t2 = el('table', 'tbl')
    t2.innerHTML = '<tr><th>Kada</th><th>Šta</th><th>Štampač</th><th>Strane</th><th></th></tr>'
    merged.slice(0, 60).forEach(function (h) {
      var tr = el('tr')
      tr.innerHTML =
        '<td>' + fmtDate(h.at) + '</td>' +
        '<td>' + esc(h.title || '—') + '</td>' +
        '<td>' + esc(h.printer || '—') + '</td>' +
        '<td>' + (h.pages || '—') + '</td>'
      var td = el('td')
      if (h.layout) {
        var b = el('button', 'btn sm', ICO.undo + ' Ponovi')
        b.onclick = function () {
          Editor.fromLayout(h.layout)
          goto('editor')
          toast('Učitano. Klikni „Štampaj".', 'ok')
        }
        td.appendChild(b)
      }
      tr.appendChild(td)
      t2.appendChild(tr)
    })
    hb.appendChild(t2)
  }
}

/* ------------------------------------------------------------------ */
/* Stampanje                                                           */
/* ------------------------------------------------------------------ */

async function doTestPage (name) {
  busy(true, 'Šaljem probnu stranu…')
  var r = await PD.printTestPage(name || (S.selected && S.selected.name))
  busy(false)
  toast(r.message, r.ok ? 'ok' : 'err', 7000)
}

/* ------------------------------------------------------------------ */
/* Editor                                                              */
/* ------------------------------------------------------------------ */

function initEditor () {
  Editor.init($('pagesHost'), {
    onChange: function () {
      $('editorEmpty').style.display = Editor.itemCount() ? 'none' : 'block'
      $('selOrient').value = Editor.state.orientation
      $('tileAfter').style.display = Editor.state.pages.some(function (p) { return p.items.some(function (it) { return it.tile }) }) ? '' : 'none'
      var n = Editor.printCount()
      var all = Editor.state.pages.filter(function (p) { return p.items.length }).length
      var str = function (k) { return k % 10 >= 2 && k % 10 <= 4 && (k % 100 < 12 || k % 100 > 14) ? ' strane' : ' strana' }
      $('printInfo').textContent = !all ? '' : (n === all ? 'Na štampu ide ' + n + str(n) : 'Na štampu ide ' + n + ' od ' + all + str(all) + ' (štiklirane)')
    },
    onSelect: function (it) {
      var box = $('itemProps')
      $('selTools').classList.toggle('off', !it || !!it.crop)
      $('noSelHint').style.display = it && !it.crop ? 'none' : ''
      // deo postera se ne menja rucno, inace se delovi ne bi poklopili
      if (!it || it.crop) { box.style.display = 'none'; return }
      box.style.display = 'block'
      $('ix').value = Math.round(it.xMm)
      $('iy').value = Math.round(it.yMm)
      $('iw').value = Math.round(it.wMm)
      $('ih').value = Math.round(it.hMm)
      $('rngRot').value = it.rotation || 0
      $('rotVal').textContent = String(it.rotation || 0)
      $('selFit').value = it.fit || 'cover'
    }
  })

  // formati papira
  var sel = $('selPaper')
  Object.keys(Editor.PAPERS).forEach(function (k) {
    var o = el('option')
    o.value = k
    o.textContent = Editor.PAPERS[k].label
    sel.appendChild(o)
  })
  sel.value = 'A4'

  sel.onchange = function () {
    $('customSize').style.display = sel.value === 'custom' ? 'grid' : 'none'
    Editor.setPaper(sel.value)
    autoFit()
  }
  $('cw').oninput = $('ch').oninput = function () { Editor.setCustom($('cw').value, $('ch').value) }
  $('selOrient').onchange = function () { Editor.setOrientation($('selOrient').value); autoFit() }

  // kartice u bocnom panelu
  document.querySelectorAll('#sideTabs .tab').forEach(function (t) {
    t.onclick = function () {
      document.querySelectorAll('#sideTabs .tab').forEach(function (x) { x.classList.toggle('active', x === t) })
      document.querySelectorAll('#sidebar .tabpane').forEach(function (p) { p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab) })
    }
  })

  // zum: "uklopi" prati velicinu prozora dok korisnik sam ne zumira
  var fitMode = true
  function showZoom () { $('zoomVal').textContent = Math.round(Editor.getZoom() / 3.78 * 100) + '%' }
  function zoomTo (z) { Editor.setZoom(Math.max(0.6, Math.min(8, z))); showZoom() }
  function autoFit () {
    if (!fitMode) return
    var a = $('canvasArea')
    var size = Editor.paperMm()
    var w = a.clientWidth - 50
    var h = a.clientHeight - 70
    if (w <= 0 || h <= 0) return
    zoomTo(Math.min(w / size.w, h / size.h))
  }
  window.editorShown = autoFit
  window.addEventListener('resize', autoFit)
  $('btnZoomFit').onclick = function () { fitMode = true; autoFit() }
  $('btnZoomIn').onclick = function () { fitMode = false; zoomTo(Editor.getZoom() * 1.2) }
  $('btnZoomOut').onclick = function () { fitMode = false; zoomTo(Editor.getZoom() / 1.2) }
  $('canvasArea').addEventListener('wheel', function (e) {
    if (!e.ctrlKey) return
    e.preventDefault()
    fitMode = false
    zoomTo(Editor.getZoom() * (e.deltaY < 0 ? 1.1 : 1 / 1.1))
  }, { passive: false })
  showZoom()
  $('selTools').classList.add('off')
  $('rngMargin').oninput = function () {
    $('marginVal').textContent = $('rngMargin').value
    Editor.setMargin($('rngMargin').value)
  }

  // svojstva izabrane slike
  function num (id) { return Number($(id).value) || 0 }
  $('ix').oninput = function () { Editor.updateSelected({ xMm: num('ix') }) }
  $('iy').oninput = function () { Editor.updateSelected({ yMm: num('iy') }) }
  $('iw').oninput = function () {
    var it = Editor.selected()
    if (!it) return
    var patch = { wMm: num('iw') }
    if ($('keepRatio').checked) {
      var r = it.naturalRatio || (it.wMm / it.hMm)
      patch.hMm = Math.round(patch.wMm / r * 10) / 10
      $('ih').value = Math.round(patch.hMm)
    }
    Editor.updateSelected(patch)
  }
  $('ih').oninput = function () { Editor.updateSelected({ hMm: num('ih') }) }
  $('rngRot').oninput = function () {
    $('rotVal').textContent = $('rngRot').value
    Editor.updateSelected({ rotation: Number($('rngRot').value) })
  }
  $('selFit').onchange = function () { Editor.updateSelected({ fit: $('selFit').value }) }
  $('btnDelItem').onclick = function () { Editor.deleteSelected() }
  $('btnFitPage').onclick = function () { Editor.fitSelectedToPage() }
  $('btnDup').onclick = function () { Editor.duplicateSelected() }
  document.querySelectorAll('[data-align]').forEach(function (b) {
    b.onclick = function () { Editor.alignSelected(b.dataset.align) }
  })

  // deljenje na vise listova (poster)
  var TILE_TARGETS = { A3: { w: 297, h: 420 }, A2: { w: 420, h: 594 }, A1: { w: 594, h: 841 }, A0: { w: 841, h: 1189 } }
  function tileUi () {
    var t = $('tileTarget').value
    $('tileGrid').style.display = t === 'manual' ? 'grid' : 'none'
    $('tileParts').style.display = t === 'parts' ? '' : 'none'
    // fit iskljucen -> velicina slike iz editora odredjuje broj listova
    $('tileCustom').style.display = t === 'custom' && $('tileFit').checked ? 'grid' : 'none'
    $('tileAutoOrient').parentNode.style.display = t === 'manual' ? 'none' : ''
  }
  $('tileTarget').onchange = $('tileFit').onchange = tileUi
  $('tileLabels').onchange = function () { Editor.setTileLabels($('tileLabels').checked) }
  tileUi()
  $('btnTile').onclick = function () {
    var t = $('tileTarget').value
    var manual = t === 'manual'
    var r = Editor.tileImages({
      parts: t === 'parts' ? Math.max(1, Math.min(100, Math.round(Number($('tilePartsN').value) || 1))) : 0,
      cols: manual ? Math.max(1, Number($('tileCols').value) || 1) : 0,
      rows: manual ? Math.max(1, Number($('tileRows').value) || 1) : 0,
      target: t === 'custom' ? { w: Number($('tileW').value) || 0, h: Number($('tileH').value) || 0 } : (TILE_TARGETS[t] || null),
      fit: $('tileFit').checked,
      overlap: Number($('tileOverlap').value) || 0,
      labels: $('tileLabels').checked,
      autoOrient: $('tileAutoOrient').checked
    })
    if (r.orientation) $('selOrient').value = r.orientation
    autoFit()
    toast(r.message, r.ok ? 'ok' : 'warn', 5000)
  }

  $('btnUntile').onclick = function () { Editor.untileAll() }
  $('btnTileExport').onclick = async function () {
    var parts = Editor.exportParts()
    if (!parts.length) { toast('Nijedan deo nije štikliran.', 'warn'); return }
    busy(true, 'Čuvam delove…')
    var r = await PD.exportTiles(parts)
    busy(false)
    if (r.ok || r.message !== 'Otkazano.') toast(r.message, r.ok ? 'ok' : 'err', 6000)
  }

  $('btnAddPage').onclick = function () { Editor.addPage() }
  $('btnAutoArrange').onclick = function () { Editor.autoArrange() }
  $('btnClearAll').onclick = function () { Editor.clearAll() }

  $('btnAddImages').onclick = async function () {
    var r = await PD.pickImages()
    if (!r.ok) return
    Editor.addImages(r.files)
    toast('Dodato slika: ' + r.files.length, 'ok', 2500)
  }

  // drag & drop sa radne povrsine
  var area = $('canvasArea')
  ;['dragenter', 'dragover'].forEach(function (ev) {
    area.addEventListener(ev, function (e) {
      e.preventDefault(); e.stopPropagation()
      area.classList.add('drop')
    })
  })
  ;['dragleave', 'drop'].forEach(function (ev) {
    area.addEventListener(ev, function (e) {
      e.preventDefault(); e.stopPropagation()
      if (ev === 'dragleave' && area.contains(e.relatedTarget)) return
      area.classList.remove('drop')
    })
  })

  area.addEventListener('drop', function (e) {
    e.preventDefault()
    var files = Array.prototype.slice.call(e.dataTransfer.files || [])
    var paths = files.map(function (f) { return PD.pathForFile(f) }).filter(Boolean)
    if (!paths.length) {
      toast('Nisam uspeo da pročitam prevučene fajlove. Probaj dugme „Dodaj slike".', 'warn')
      return
    }
    var hit = Editor.pointToPageMm(e.clientX, e.clientY)
    if (hit) {
      Editor.setSelectedPage(hit.page)
      Editor.addImages(paths, { atMm: { x: hit.x, y: hit.y } })
    } else {
      Editor.addImages(paths)
    }
    toast('Dodato slika: ' + paths.length, 'ok', 2500)
  })

  // tastatura
  document.addEventListener('keydown', function (e) {
    if (!$('view-editor').classList.contains('active')) return
    if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return
    var it = Editor.selected()
    if (!it) return
    if (e.ctrlKey && (e.key === 'd' || e.key === 'D')) { Editor.duplicateSelected(); e.preventDefault(); return }
    var step = e.shiftKey ? 10 : 1
    if (e.key === 'Delete') { Editor.deleteSelected(); e.preventDefault() }
    if (e.key === 'ArrowLeft') { Editor.updateSelected({ xMm: it.xMm - step }); e.preventDefault() }
    if (e.key === 'ArrowRight') { Editor.updateSelected({ xMm: it.xMm + step }); e.preventDefault() }
    if (e.key === 'ArrowUp') { Editor.updateSelected({ yMm: it.yMm - step }); e.preventDefault() }
    if (e.key === 'ArrowDown') { Editor.updateSelected({ yMm: it.yMm + step }); e.preventDefault() }
  })

  $('btnPrint').onclick = async function () {
    if (!Editor.itemCount()) { toast('Nema šta da se štampa — prvo dodaj slike.', 'warn'); return }
    if (!Editor.printCount()) { toast('Nijedna strana nije štiklirana za štampu.', 'warn'); return }
    var printerName = $('selPrinter').value
    if (!printerName) { toast('Izaberi štampač.', 'warn'); return }

    busy(true, 'Šaljem na štampač…')
    var r = await PD.printLayout({
      layout: Editor.toLayout(),
      printerName: printerName,
      copies: Number($('numCopies').value) || 1,
      color: $('selColor').value === '1',
      duplex: $('selDuplex').value,
      dialog: $('chkDialog').checked,
      title: 'Slike (' + Editor.itemCount() + ')'
    })
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err', 7000)
  }

  $('btnPdf').onclick = async function () {
    if (!Editor.itemCount()) { toast('Prvo dodaj slike.', 'warn'); return }
    if (!Editor.printCount()) { toast('Nijedna strana nije štiklirana.', 'warn'); return }
    busy(true, 'Pravim PDF…')
    var r = await PD.exportPdf({ layout: Editor.toLayout(), defaultName: 'PrintDoktor-slike' })
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err', 7000)
    if (r.ok && r.path) PD.showItem(r.path)
  }
}

/* ------------------------------------------------------------------ */
/* Podesavanja + azuriranje                                            */
/* ------------------------------------------------------------------ */

async function initSettings () {
  var r = await PD.getSettings()
  S.settings = r.settings || {}

  $('setAutoUpdate').checked = S.settings.autoUpdate !== false
  $('setAdvanced').checked = !!S.settings.advancedMode
  $('setSnmp').value = S.settings.snmpCommunity || 'public'

  $('setAutoUpdate').onchange = async function () {
    await PD.setSettings({ autoUpdate: $('setAutoUpdate').checked })
    S.settings.autoUpdate = $('setAutoUpdate').checked
  }
  $('setAdvanced').onchange = async function () {
    await PD.setSettings({ advancedMode: $('setAdvanced').checked })
    S.settings.advancedMode = $('setAdvanced').checked
    if (S.selected) renderPrinterDetail(S.selected)
  }
  $('setSnmp').onchange = async function () {
    await PD.setSettings({ snmpCommunity: $('setSnmp').value })
  }

  $('btnCheckUpdate').onclick = async function () {
    $('updStatus').textContent = 'Proveravam…'
    var u = await PD.checkUpdate()
    if (!u.ok) { $('updStatus').textContent = u.message; return }
    $('updStatus').textContent = u.available
      ? 'Pronađena je verzija ' + u.version + ' — klikni „Instaliraj sada" na vrhu.'
      : 'Koristiš najnoviju verziju.'
  }

  $('btnOpenLog').onclick = function () { if (S.info) PD.showItem(S.info.logPath) }
  $('btnOpenData').onclick = function () { if (S.info) PD.showItem(S.info.dataPath) }

  // integracija sa desnim klikom
  var st = await PD.integrationStatus()
  updateIntegrationUi(st)
  $('btnIntegration').onclick = async function () {
    var cur = await PD.integrationStatus()
    busy(true, 'Podešavam…')
    var res = await PD.toggleIntegration(!cur.installed)
    busy(false)
    toast(res.message, res.ok ? 'ok' : 'err', 8000)
    updateIntegrationUi(await PD.integrationStatus())
  }
}

function updateIntegrationUi (st) {
  $('btnIntegration').textContent = st.installed ? 'Isključi' : 'Uključi'
  $('integStatus').textContent = st.installed
    ? 'Uključeno — ' + (st.label || '')
    : 'Trenutno isključeno.'
}

function initUpdateBar () {
  var install = $('ubInstall')
  var later = $('ubLater')

  install.onclick = async function () {
    install.disabled = true
    var r = await PD.downloadUpdate()
    if (!r.ok) { toast(r.message, 'err', 8000); install.disabled = false }
  }
  later.onclick = async function () {
    await PD.dismissUpdate()
    $('updateBar').classList.remove('on')
  }

  function show (opts) {
    var bar = $('updateBar')
    bar.classList.add('on')
    $('ubText').textContent = opts.text
    $('ubBarWrap').style.display = opts.showBar ? '' : 'none'
    $('ubPct').style.display = opts.showBar ? '' : 'none'
    install.style.display = opts.showButtons ? '' : 'none'
    later.style.display = opts.showButtons ? '' : 'none'
  }

  PD.onUpdateState(function (s) {
    if (s.downloading) {
      show({ text: 'Preuzimam verziju ' + (s.version ? 'v' + s.version : '') + '…', showBar: true, showButtons: false })
      $('ubFill').style.width = (s.percent || 0) + '%'
      $('ubPct').textContent = (s.percent || 0) + '%'
    } else if (s.downloaded) {
      show({ text: 'Preuzeto — pokrećem instalaciju (prikazaće se prozor sa napretkom).', showBar: true, showButtons: false })
      $('ubFill').style.width = '100%'
      $('ubPct').textContent = 'gotovo'
    } else if (s.available) {
      // Odluka je korisnikova — nista se ne preuzima dok ne klikne.
      install.disabled = false
      show({
        text: 'Dostupna je nova verzija v' + s.version + '. Želiš li da je instaliram sada?',
        showBar: false,
        showButtons: true
      })
    } else if (s.error) {
      install.disabled = false
      show({ text: s.errorFriendly || 'Ažuriranje nije uspelo.', showBar: false, showButtons: false })
      $('ubText').style.color = 'var(--warn)'
      if (s.downloadUrl) {
        install.style.display = ''
        install.textContent = 'Otvori stranicu za preuzimanje'
        install.onclick = function () { PD.openExternal(s.downloadUrl) }
        later.style.display = ''
      }
    } else {
      $('updateBar').classList.remove('on')
    }
  })
}

/* ------------------------------------------------------------------ */
/* Start                                                               */
/* ------------------------------------------------------------------ */

async function start () {
  var i = await PD.appInfo()
  S.info = i
  // pokrenuto iz koda (ne instalirano) nema pravi broj — njega upisuje GitHub build
  var ver = i.isPackaged ? 'v' + i.version : 'razvojna verzija'
  $('verLabel').textContent = ver
  // verzija i dole levo, da se uvek vidi koja je instalirana
  $('osLabel').innerHTML = '<span class="fpd">PrintDoktor </span><span class="fv">' + esc(ver) + '</span><span class="fos"> · ' + esc(i.osName) + ' · ' + esc(i.arch) + '</span>'
  // u uskom prozoru meni ima samo ikone -> naziv kao tooltip
  document.querySelectorAll('.navbtn').forEach(function (b) { b.title = b.textContent.trim() })
  $('aboutBody').innerHTML =
    '<b>PrintDoktor</b> v' + esc(i.version) + '<br>' +
    esc(i.osName) + ' (' + esc(i.arch) + ')<br>' +
    'Electron ' + esc(i.electron) + ' · Node ' + esc(i.node) + '<br>' +
    'SNMP očitavanje tonera: ' + (i.snmp ? 'dostupno' : 'nije dostupno') + '<br>' +
    '<span class="mono">' + esc(i.dataPath) + '</span>'

  // slike otvorene preko "Otvori pomocu" / desnog klika — editor i slike pre
  // svega ostalog, da se slika pojavi odmah
  initEditor()
  PD.onFilesOpened(openFiles)
  PD.takePendingFiles().then(function (r) { if (r && r.ok) openFiles(r.files) })

  await initSettings()
  initUpdateBar()

  await loadPrinters(true)

  // dugmad
  $('btnRescan').onclick = function () { loadPrinters(true) }
  $('showVirtual').onchange = renderPrinterList
  $('btnDiag').onclick = runDiagnostics
  $('btnDrvRefresh').onclick = loadDrivers
  $('drvPrinter').onchange = loadDrivers
  $('drvModel').onchange = loadDrivers
  $('drvModeDetected').onchange = loadDrivers
  $('drvModeManual').onchange = loadDrivers

  $('btnUsbWatch').onclick = toggleUsbWatch
  PD.onUsbChanged(function (snap) {
    if (usbWatching) renderUsbSnap(snap)
  })

  $('btnExportDiag').onclick = async function () {
    busy(true, 'Prikupljam podatke i pravim izveštaj…')
    var r = await PD.exportDiagnostics($('diagPrinter').value || (S.selected && S.selected.name))
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err', 9000)
    if (r.ok && r.path) PD.showItem(r.path)
  }
  $('queuePrinter').onchange = loadQueue
  $('btnQueueRefresh').onclick = loadQueue
  $('btnHistClear').onclick = async function () { await PD.clearHistory(); loadQueue() }

  $('btnQueueClear').onclick = async function () {
    var name = $('queuePrinter').value
    busy(true, 'Praznim red…')
    var r = await PD.clearQueue(name)
    busy(false)
    toast(r.message, r.ok ? 'ok' : 'err')
    loadQueue()
  }

  $('btnMagic').onclick = function () { goto('diag'); runDiagnostics() }
  $('btnQuickTest').onclick = function () { doTestPage() }
}

async function openFiles (files) {
  if (!files || !files.length) return
  goto('editor')
  var how = 'add'
  if (Editor.itemCount()) {
    how = await ask('Otvaraš ' + (files.length === 1 ? 'novu sliku' : files.length + ' nove slike'),
      'U editoru već imaš slike. Šta da uradim sa novom?', [
        { label: 'Zameni postojeće', value: 'replace', cls: 'primary' },
        { label: 'Na novu stranu', value: 'page' },
        { label: 'Dodaj uz postojeće', value: 'add' }
      ])
    if (!how) return
  }
  if (how === 'replace') Editor.clearAll()
  if (how === 'page') Editor.addPage()
  Editor.addImages(files)
  toast('Učitano slika: ' + files.length, 'ok', 2500)
}

start().catch(function (e) {
  document.body.innerHTML = '<div style="padding:40px;font-family:sans-serif;color:#fff">' +
    '<h2>Greška pri pokretanju</h2><pre>' + esc(e && e.stack ? e.stack : e) + '</pre></div>'
})
