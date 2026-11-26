'use strict'
/**
 * Priprema i slanje na stampu.
 * Layout iz editora -> HTML sa milimetarskim pozicijama -> skriveni prozor -> print.
 */
const { BrowserWindow } = require('electron')
const path = require('path')
const fs = require('fs')
const os = require('os')

/* Formati papira u milimetrima */
const PAPERS = {
  A3: { w: 297, h: 420, label: 'A3 (297 × 420 mm)' },
  A4: { w: 210, h: 297, label: 'A4 (210 × 297 mm)' },
  A5: { w: 148, h: 210, label: 'A5 (148 × 210 mm)' },
  A6: { w: 105, h: 148, label: 'A6 (105 × 148 mm)' },
  Letter: { w: 215.9, h: 279.4, label: 'Letter (8.5 × 11 in)' },
  Legal: { w: 215.9, h: 355.6, label: 'Legal (8.5 × 14 in)' },
  Photo10x15: { w: 102, h: 152, label: 'Foto 10 × 15 cm' },
  Photo13x18: { w: 127, h: 178, label: 'Foto 13 × 18 cm' },
  Photo9x13: { w: 89, h: 127, label: 'Foto 9 × 13 cm' },
  B5: { w: 176, h: 250, label: 'B5 (176 × 250 mm)' }
}

function paperSize (id, orientation, custom) {
  let p = PAPERS[id]
  if (!p && custom && custom.w && custom.h) p = { w: Number(custom.w), h: Number(custom.h), label: 'Prilagođeno' }
  if (!p) p = PAPERS.A4
  if (orientation === 'landscape') return { w: p.h, h: p.w, label: p.label, base: id }
  return { w: p.w, h: p.h, label: p.label, base: id }
}

function esc (s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function fileUrl (p) {
  let x = String(p).replace(/\\/g, '/')
  if (!/^[a-z]+:\/\//i.test(x) && !/^data:/i.test(x)) {
    if (!x.startsWith('/')) x = '/' + x
    x = 'file://' + x
  }
  return x.replace(/ /g, '%20').replace(/#/g, '%23')
}

/**
 * @param {object} layout
 *  { paper, orientation, custom, marginMm, backgroundColor,
 *    pages: [ { items: [ {src, xMm, yMm, wMm, hMm, rotation, opacity, borderMm, borderColor, caption} ] } ] }
 */
function buildHtml (layout) {
  const size = paperSize(layout.paper, layout.orientation, layout.custom)
  const bg = layout.backgroundColor || '#ffffff'

  const pagesHtml = (layout.pages || []).map((page, pi) => {
    const items = (page.items || []).map(it => {
      const rot = Number(it.rotation || 0)
      const style = [
        'left:' + num(it.xMm) + 'mm',
        'top:' + num(it.yMm) + 'mm',
        'width:' + num(it.wMm) + 'mm',
        'height:' + num(it.hMm) + 'mm',
        rot ? 'transform:rotate(' + rot + 'deg)' : '',
        it.opacity != null && it.opacity < 1 ? 'opacity:' + Number(it.opacity) : '',
        it.borderMm ? 'border:' + num(it.borderMm) + 'mm solid ' + (it.borderColor || '#000') : '',
        it.radiusMm ? 'border-radius:' + num(it.radiusMm) + 'mm' : ''
      ].filter(Boolean).join(';')

      if (it.type === 'text') {
        const ts = [
          'font-size:' + num(it.fontSizePt || 12) + 'pt',
          'color:' + (it.color || '#000'),
          'font-family:' + (it.fontFamily || 'Arial, sans-serif'),
          'text-align:' + (it.align || 'left'),
          it.bold ? 'font-weight:700' : '',
          it.italic ? 'font-style:italic' : ''
        ].filter(Boolean).join(';')
        return '<div class="it txt" style="' + style + ';' + ts + '">' + esc(it.text || '') + '</div>'
      }

      const fit = it.fit === 'contain' ? 'contain' : (it.fit === 'fill' ? 'fill' : 'cover')
      // crop = deo velike slike (poster): slika veca od okvira, pomerena
      const c = it.crop
      const imgStyle = 'object-fit:' + fit + (c
        ? ';position:absolute;left:' + num(c.xMm) + 'mm;top:' + num(c.yMm) + 'mm;width:' + num(c.wMm) + 'mm;height:' + num(c.hMm) + 'mm'
        : '')
      return '<div class="it" style="' + style + '">' +
        '<img src="' + esc(fileUrl(it.src)) + '" style="' + imgStyle + '">' +
        (it.caption ? '<span class="cap">' + esc(it.caption) + '</span>' : '') +
        '</div>'
    }).join('\n')

    return '<div class="page"' + (pi > 0 ? ' style="page-break-before:always"' : '') + '>' + items + '</div>'
  }).join('\n')

  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    '<style>',
    '@page { size: ' + num(size.w) + 'mm ' + num(size.h) + 'mm; margin: 0; }',
    'html,body { margin:0; padding:0; background:' + bg + '; -webkit-print-color-adjust:exact; print-color-adjust:exact; }',
    '.page { position:relative; width:' + num(size.w) + 'mm; height:' + num(size.h) + 'mm; overflow:hidden; background:' + bg + '; }',
    '.it { position:absolute; overflow:hidden; box-sizing:border-box; }',
    '.it img { width:100%; height:100%; display:block; }',
    '.it .cap { position:absolute; left:0; right:0; bottom:0; font:9pt Arial,sans-serif; color:#fff; background:rgba(0,0,0,.45); padding:1mm 2mm; }',
    '.txt { white-space:pre-wrap; word-wrap:break-word; }',
    '</style></head><body>',
    pagesHtml,
    '</body></html>'
  ].join('\n')
}

function num (v) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0
}

const MM_TO_MICRON = 1000

/**
 * Stampa layout na izabrani stampac.
 * @returns {Promise<{ok, message, pages}>}
 */
function printLayout (layout, options = {}) {
  return new Promise((resolve) => {
    const size = paperSize(layout.paper, layout.orientation, layout.custom)
    const html = buildHtml(layout)

    const tmp = path.join(os.tmpdir(), 'printdoktor-' + Date.now() + '.html')
    try { fs.writeFileSync(tmp, html, 'utf8') } catch (e) {
      return resolve({ ok: false, message: 'Nije moguće pripremiti dokument za štampu: ' + e.message })
    }

    const win = new BrowserWindow({
      show: !!options.debug,
      width: 900,
      height: 1200,
      webPreferences: {
        offscreen: !options.debug,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: false // dozvoljava ucitavanje lokalnih slika u file:// dokumentu
      }
    })

    let settled = false
    const done = (r) => {
      if (settled) return
      settled = true
      try { if (!win.isDestroyed()) win.destroy() } catch (e) {}
      setTimeout(() => { try { fs.unlinkSync(tmp) } catch (e) {} }, 5000)
      resolve(r)
    }

    const guard = setTimeout(() => done({ ok: false, message: 'Isteklo je vreme za pripremu dokumenta.' }), 90000)

    win.webContents.once('did-finish-load', () => {
      // sacekaj da se slike stvarno ucitaju
      win.webContents.executeJavaScript(
        'Promise.all(Array.from(document.images).map(function(i){' +
        'return i.complete ? Promise.resolve() : new Promise(function(r){i.onload=r;i.onerror=r;});' +
        '})).then(function(){return document.images.length})'
      ).then(() => {
        setTimeout(() => {
          const printOpts = {
            silent: options.silent !== false,
            printBackground: true,
            deviceName: options.printerName,
            copies: Math.max(1, Number(options.copies) || 1),
            landscape: layout.orientation === 'landscape',
            margins: { marginType: 'none' },
            pageSize: {
              width: Math.round(size.w * MM_TO_MICRON),
              height: Math.round(size.h * MM_TO_MICRON)
            },
            color: options.color !== false,
            dpi: options.dpi ? { horizontal: options.dpi, vertical: options.dpi } : undefined
          }

          win.webContents.print(printOpts, (success, failureReason) => {
            clearTimeout(guard)
            if (success) {
              const pageCount = (layout.pages || []).length * Math.max(1, Number(options.copies) || 1)
              return done({ ok: true, message: 'Poslato na štampač.', pages: pageCount })
            }
            done({
              ok: false,
              message: friendlyPrintError(failureReason)
            })
          })
        }, 300)
      }).catch(() => {
        clearTimeout(guard)
        done({ ok: false, message: 'Greška pri učitavanju slika.' })
      })
    })

    win.webContents.once('did-fail-load', (e, code, desc) => {
      clearTimeout(guard)
      done({ ok: false, message: 'Dokument nije mogao da se učita: ' + desc })
    })

    win.loadFile(tmp)
  })
}

function friendlyPrintError (reason) {
  const r = String(reason || '').toLowerCase()
  if (/cancel/.test(r)) return 'Štampanje je otkazano.'
  if (/invalid printer|not found|no printer/.test(r)) return 'Izabrani štampač nije dostupan. Osveži listu štampača i pokušaj ponovo.'
  if (/failed to init/.test(r)) return 'Štampač nije mogao da se pokrene. Proveri da li je uključen i povezan.'
  return 'Štampanje nije uspelo' + (reason ? ' (' + reason + ')' : '') + '.'
}

/** Izvoz u PDF umesto na stampac */
function exportPdf (layout, outPath) {
  return new Promise((resolve) => {
    const size = paperSize(layout.paper, layout.orientation, layout.custom)
    const html = buildHtml(layout)
    const tmp = path.join(os.tmpdir(), 'printdoktor-pdf-' + Date.now() + '.html')
    try { fs.writeFileSync(tmp, html, 'utf8') } catch (e) {
      return resolve({ ok: false, message: 'Greška: ' + e.message })
    }

    const win = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false, webSecurity: false }
    })

    const cleanup = () => {
      try { if (!win.isDestroyed()) win.destroy() } catch (e) {}
      setTimeout(() => { try { fs.unlinkSync(tmp) } catch (e) {} }, 5000)
    }

    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        win.webContents.printToPDF({
          printBackground: true,
          landscape: layout.orientation === 'landscape',
          pageSize: { width: size.w / 25.4, height: size.h / 25.4 },
          margins: { top: 0, bottom: 0, left: 0, right: 0 }
        }).then(data => {
          fs.writeFileSync(outPath, data)
          cleanup()
          resolve({ ok: true, message: 'PDF je sačuvan.', path: outPath })
        }).catch(err => {
          cleanup()
          resolve({ ok: false, message: 'PDF nije napravljen: ' + err.message })
        })
      }, 400)
    })

    win.loadFile(tmp)
  })
}

/* ------------------------------------------------------------------ */
/* Probna strana                                                       */
/* ------------------------------------------------------------------ */

function testPageHtml (printer, info) {
  const now = new Date()
  const bars = ['#000000', '#00AEEF', '#EC008C', '#FFF200', '#00A651', '#ED1C24', '#2E3192']
    .map(c => '<div style="flex:1;background:' + c + '"></div>').join('')

  const grays = [0, 10, 25, 40, 55, 70, 85, 100]
    .map(g => '<div style="flex:1;background:rgb(' + Math.round(255 * (1 - g / 100)) + ',' + Math.round(255 * (1 - g / 100)) + ',' + Math.round(255 * (1 - g / 100)) + ')"></div>').join('')

  return [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    '@page { size: 210mm 297mm; margin: 0; }',
    'body { margin:0; padding:15mm; font:11pt "Segoe UI",Arial,sans-serif; color:#000; -webkit-print-color-adjust:exact; print-color-adjust:exact; }',
    'h1 { font-size:20pt; margin:0 0 2mm; }',
    '.sub { color:#555; font-size:10pt; margin-bottom:6mm; }',
    'table { border-collapse:collapse; width:100%; font-size:10pt; margin-bottom:6mm; }',
    'td { padding:1.5mm 2mm; border-bottom:1px solid #ddd; }',
    'td:first-child { color:#666; width:45mm; }',
    '.bars { display:flex; height:18mm; margin-bottom:3mm; border:0.3mm solid #000; }',
    '.label { font-size:9pt; color:#666; margin-bottom:1.5mm; }',
    '.grid { width:100%; height:40mm; border:0.3mm solid #000; background-image:linear-gradient(#bbb 0.2mm,transparent 0.2mm),linear-gradient(90deg,#bbb 0.2mm,transparent 0.2mm); background-size:5mm 5mm; margin-bottom:6mm; }',
    '.fonts div { margin-bottom:1mm; }',
    '.ok { margin-top:8mm; padding:4mm; border:0.5mm solid #000; font-size:12pt; text-align:center; }',
    '</style></head><body>',
    '<h1>PrintDoktor — probna strana</h1>',
    '<div class="sub">Ako čitaš ovaj tekst i vidiš boje/nijanse ispod, štampač radi ispravno.</div>',
    '<table>',
    '<tr><td>Štampač</td><td><b>' + esc(printer && printer.name) + '</b></td></tr>',
    '<tr><td>Drajver</td><td>' + esc((printer && printer.driver) || 'nepoznat') + '</td></tr>',
    '<tr><td>Veza</td><td>' + esc((printer && printer.connection) || '-') + '</td></tr>',
    '<tr><td>Port</td><td>' + esc((printer && printer.port) || '-') + '</td></tr>',
    '<tr><td>Datum i vreme</td><td>' + esc(now.toLocaleString('sr-RS')) + '</td></tr>',
    '<tr><td>Računar</td><td>' + esc(os.hostname()) + ' (' + esc(os.platform() + ' ' + os.release()) + ')</td></tr>',
    '<tr><td>Verzija programa</td><td>' + esc((info && info.appVersion) || '-') + '</td></tr>',
    '</table>',
    '<div class="label">Test boja (kod crno-belog štampača očekuj različite nijanse sive):</div>',
    '<div class="bars">' + bars + '</div>',
    '<div class="label">Prelaz sive — svih 8 polja treba da se razlikuju:</div>',
    '<div class="bars">' + grays + '</div>',
    '<div class="label">Test poravnanja i oštrine — linije treba da su prave i jasne:</div>',
    '<div class="grid"></div>',
    '<div class="label">Test teksta:</div>',
    '<div class="fonts">',
    '<div style="font-size:6pt">6pt — Idemo čađavim šeširom brzo ljut. ĆčĐđŠšŽžĹ</div>',
    '<div style="font-size:8pt">8pt — Idemo čađavim šeširom brzo ljut. 0123456789</div>',
    '<div style="font-size:11pt">11pt — Idemo čađavim šeširom brzo ljut.</div>',
    '<div style="font-size:16pt;font-weight:700">16pt podebljano — Provera štampe</div>',
    '</div>',
    '<div class="ok">Strana je uspešno odštampana.</div>',
    '</body></html>'
  ].join('\n')
}

function printTestPage (printer, options = {}) {
  return new Promise((resolve) => {
    const html = testPageHtml(printer, options)
    const tmp = path.join(os.tmpdir(), 'printdoktor-test-' + Date.now() + '.html')
    try { fs.writeFileSync(tmp, html, 'utf8') } catch (e) {
      return resolve({ ok: false, message: 'Greška: ' + e.message })
    }

    const win = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true, contextIsolation: true, nodeIntegration: false }
    })

    const done = (r) => {
      try { if (!win.isDestroyed()) win.destroy() } catch (e) {}
      setTimeout(() => { try { fs.unlinkSync(tmp) } catch (e) {} }, 5000)
      resolve(r)
    }

    const guard = setTimeout(() => done({ ok: false, message: 'Isteklo vreme pripreme probne strane.' }), 60000)

    win.webContents.once('did-finish-load', () => {
      setTimeout(() => {
        win.webContents.print({
          silent: options.silent !== false,
          printBackground: true,
          deviceName: printer && printer.name,
          copies: 1,
          margins: { marginType: 'none' },
          pageSize: { width: 210 * MM_TO_MICRON, height: 297 * MM_TO_MICRON }
        }, (success, reason) => {
          clearTimeout(guard)
          done(success
            ? { ok: true, message: 'Probna strana je poslata na štampač.', pages: 1 }
            : { ok: false, message: friendlyPrintError(reason) })
        })
      }, 300)
    })

    win.loadFile(tmp)
  })
}

module.exports = { printLayout, exportPdf, printTestPage, buildHtml, PAPERS, paperSize }
