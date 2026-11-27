/* global window, document */
'use strict'
/**
 * Editor rasporeda za stampu slika.
 * Sve pozicije se cuvaju u MILIMETRIMA (isto sto se salje na stampu),
 * a na ekranu se prikazuju pomnozene sa PX_PER_MM.
 */
window.Editor = (function () {
  var PX_PER_MM = 2.6

  var PAPERS = {
    A3: { w: 297, h: 420, label: 'A3 (297 × 420 mm)' },
    A4: { w: 210, h: 297, label: 'A4 (210 × 297 mm)' },
    A5: { w: 148, h: 210, label: 'A5 (148 × 210 mm)' },
    A6: { w: 105, h: 148, label: 'A6 (105 × 148 mm)' },
    Letter: { w: 215.9, h: 279.4, label: 'Letter (216 × 279 mm)' },
    Legal: { w: 215.9, h: 355.6, label: 'Legal (216 × 356 mm)' },
    Photo10x15: { w: 102, h: 152, label: 'Foto 10 × 15 cm' },
    Photo13x18: { w: 127, h: 178, label: 'Foto 13 × 18 cm' },
    Photo9x13: { w: 89, h: 127, label: 'Foto 9 × 13 cm' },
    B5: { w: 176, h: 250, label: 'B5 (176 × 250 mm)' },
    custom: { w: 210, h: 297, label: 'Prilagođeno…' }
  }

  var state = {
    paper: 'A4',
    orientation: 'portrait',
    custom: { w: 210, h: 297 },
    marginMm: 10,
    pages: [{ items: [] }],
    selectedPage: 0,
    selectedItem: null,
    nextId: 1
  }

  var host = null
  var onChange = function () {}
  var onSelect = function () {}

  /* --------------------------- dimenzije --------------------------- */

  function paperMm () {
    var p = state.paper === 'custom' ? state.custom : PAPERS[state.paper]
    if (!p) p = PAPERS.A4
    return state.orientation === 'landscape' ? { w: p.h, h: p.w } : { w: p.w, h: p.h }
  }

  function mm2px (mm) { return mm * PX_PER_MM }
  function px2mm (px) { return px / PX_PER_MM }

  /* ---------------------------- render ----------------------------- */

  function render () {
    if (!host) return
    host.innerHTML = ''
    var size = paperMm()

    state.pages.forEach(function (page, pi) {
      var el = document.createElement('div')
      el.className = 'paper'
      el.style.width = mm2px(size.w) + 'px'
      el.style.height = mm2px(size.h) + 'px'
      el.dataset.page = String(pi)

      var num = document.createElement('div')
      num.className = 'pnum'
      num.textContent = 'Strana ' + (pi + 1) + ' — ' + Math.round(size.w) + ' × ' + Math.round(size.h) + ' mm'
      el.appendChild(num)

      if (state.pages.length > 1) {
        // koje strane idu na stampu (npr. samo 1-2 dela postera)
        var pick = document.createElement('label')
        pick.className = 'ppick'
        var cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.checked = !page.skip
        cb.onchange = function () { page.skip = !cb.checked; render(); onChange() }
        pick.appendChild(cb)
        pick.appendChild(document.createTextNode(' štampaj'))
        el.appendChild(pick)
        if (page.skip) el.classList.add('skip')

        var del = document.createElement('button')
        del.className = 'delpage'
        del.textContent = '✕ ukloni stranu'
        del.onclick = function (e) {
          e.stopPropagation()
          state.pages.splice(pi, 1)
          if (state.selectedPage >= state.pages.length) state.selectedPage = state.pages.length - 1
          state.selectedItem = null
          render(); onChange()
        }
        el.appendChild(del)
      }

      if (state.marginMm > 0) {
        var g = document.createElement('div')
        g.className = 'margin-guide'
        g.style.left = mm2px(state.marginMm) + 'px'
        g.style.top = mm2px(state.marginMm) + 'px'
        g.style.width = mm2px(size.w - state.marginMm * 2) + 'px'
        g.style.height = mm2px(size.h - state.marginMm * 2) + 'px'
        el.appendChild(g)
      }

      page.items.forEach(function (it) { el.appendChild(buildItem(it, pi)) })

      el.addEventListener('mousedown', function (e) {
        if (e.target === el || e.target.className === 'margin-guide') {
          state.selectedItem = null
          state.selectedPage = pi
          render(); onSelect(null)
        }
      })

      host.appendChild(el)
    })
    renderTileOverview()
  }

  /** Pregled svih delova postera, poredjanih kako se spajaju; klik vodi na stranu */
  function renderTileOverview () {
    var groups = {}
    var order = []
    state.pages.forEach(function (p, pi) {
      p.items.forEach(function (it) {
        if (!it.tile || !it.crop) return
        if (!groups[it.tile.g]) { groups[it.tile.g] = []; order.push(it.tile.g) }
        groups[it.tile.g].push({ it: it, pi: pi })
      })
    })
    if (!order.length) return

    var ov = document.createElement('div')
    ov.className = 'tile-overview'
    order.forEach(function (g) {
      var list = groups[g]
      var t0 = list[0].it.tile
      var c0 = list[0].it.crop
      var s = Math.min(380 / c0.wMm, 320 / c0.hMm) // px po mm u pregledu

      var title = document.createElement('div')
      title.className = 'tile-title'
      var on = list.filter(function (x) { return !state.pages[x.pi].skip }).length
      var tt = document.createElement('span')
      tt.className = 'tt'
      tt.textContent = t0.name + ' — ' + t0.total + ' delova (' + t0.cols + ' × ' + t0.rows + ') · za štampu: ' + on
      title.appendChild(tt)
      var back = document.createElement('button')
      back.className = 'btn sm ghost'
      back.textContent = 'vrati celu sliku'
      back.title = 'Poništi deljenje da bi podelio drugačije'
      back.onclick = function () { untile(g); render(); onChange(); onSelect(null) }
      title.appendChild(back)
      ;[['sve', false], ['nijedan', true]].forEach(function (b) {
        var btn = document.createElement('button')
        btn.className = 'btn sm ghost'
        btn.textContent = b[0]
        btn.onclick = function () {
          list.forEach(function (x) { state.pages[x.pi].skip = b[1] })
          render(); onChange()
        }
        title.appendChild(btn)
      })
      ov.appendChild(title)

      var grid = document.createElement('div')
      grid.className = 'tile-grid'
      grid.style.gridTemplateColumns = 'repeat(' + t0.cols + ', max-content)'
      list.sort(function (a, b) { return a.it.tile.n - b.it.tile.n })
      list.forEach(function (x) {
        var it = x.it
        var cell = document.createElement('div')
        var pg = state.pages[x.pi]
        cell.className = 'tile-cell' + (pg.skip ? ' skip' : '')
        cell.title = 'Deo ' + it.tile.n + ' — klikni da vidiš stranu'
        var win = document.createElement('div')
        win.className = 'tile-win'
        win.style.width = it.wMm * s + 'px'
        win.style.height = it.hMm * s + 'px'
        var img = document.createElement('img')
        img.src = toUrl(it.src)
        img.draggable = false
        img.style.objectFit = it.fit || 'cover'
        img.style.left = it.crop.xMm * s + 'px'
        img.style.top = it.crop.yMm * s + 'px'
        img.style.width = it.crop.wMm * s + 'px'
        img.style.height = it.crop.hMm * s + 'px'
        win.appendChild(img)
        var lab = document.createElement('div')
        lab.className = 'tile-lab'
        var cb = document.createElement('input')
        cb.type = 'checkbox'
        cb.checked = !pg.skip
        cb.title = 'Štampaj ovaj deo'
        cb.onclick = function (e) { e.stopPropagation() }
        cb.onchange = function () { pg.skip = !cb.checked; render(); onChange() }
        lab.appendChild(cb)
        lab.appendChild(document.createTextNode(' Deo ' + it.tile.n + ' · str. ' + (x.pi + 1)))
        cell.appendChild(win)
        cell.appendChild(lab)
        cell.onclick = function () {
          var paper = host.querySelector('.paper[data-page="' + x.pi + '"]')
          if (paper) paper.scrollIntoView({ behavior: 'smooth', block: 'start' })
        }
        grid.appendChild(cell)
      })
      ov.appendChild(grid)
    })
    host.insertBefore(ov, host.firstChild)
  }

  function buildItem (it, pageIndex) {
    var d = document.createElement('div')
    d.className = 'item' + (state.selectedItem === it.id ? ' sel' : '')
    d.style.left = mm2px(it.xMm) + 'px'
    d.style.top = mm2px(it.yMm) + 'px'
    d.style.width = mm2px(it.wMm) + 'px'
    d.style.height = mm2px(it.hMm) + 'px'
    if (it.rotation) d.style.transform = 'rotate(' + it.rotation + 'deg)'
    d.dataset.id = String(it.id)

    if (it.type === 'text') {
      var t = document.createElement('div')
      t.className = 'txtc'
      t.textContent = it.text || ''
      t.style.fontSize = (it.fontSizePt || 12) * 1.333 * (PX_PER_MM / 3.78) + 'px'
      t.style.color = it.color || '#000'
      t.style.fontFamily = it.fontFamily || 'Arial, sans-serif'
      d.appendChild(t)
    } else {
      var img = document.createElement('img')
      img.src = toUrl(it.src)
      img.style.objectFit = it.fit || 'cover'
      img.draggable = false
      if (it.crop) {
        // deo velike slike (poster): slika je veca od okvira i pomerena
        img.style.position = 'absolute'
        img.style.left = mm2px(it.crop.xMm) + 'px'
        img.style.top = mm2px(it.crop.yMm) + 'px'
        img.style.width = mm2px(it.crop.wMm) + 'px'
        img.style.height = mm2px(it.crop.hMm) + 'px'
        d.style.cursor = 'default'
      }
      d.appendChild(img)
    }

    ;['nw', 'ne', 'sw', 'se'].forEach(function (h) {
      var hd = document.createElement('div')
      hd.className = 'handle ' + h
      hd.dataset.dir = h
      d.appendChild(hd)
    })

    d.addEventListener('mousedown', function (e) { startDrag(e, it, pageIndex, d) })
    return d
  }

  function toUrl (p) {
    if (!p) return ''
    if (/^(data:|blob:|file:)/i.test(p)) return p
    var x = String(p).replace(/\\/g, '/')
    if (!x.startsWith('/')) x = '/' + x
    return 'file://' + encodeURI(x).replace(/#/g, '%23')
  }

  /* ------------------------ pomeranje / resize ---------------------- */

  function startDrag (e, it, pageIndex, el) {
    e.preventDefault()
    e.stopPropagation()

    state.selectedItem = it.id
    state.selectedPage = pageIndex
    render()
    onSelect(it)
    if (it.crop) return // delovi postera stoje fiksno, inace se ne bi poklopili
    // render() je napravio nove elemente — pomeramo novi, ne stari (odvojeni) element
    el = host.querySelector('.item[data-id="' + it.id + '"]') || el

    var dir = e.target && e.target.dataset ? e.target.dataset.dir : null
    var startX = e.clientX
    var startY = e.clientY
    var o = { x: it.xMm, y: it.yMm, w: it.wMm, h: it.hMm }
    var ratio = it.wMm / it.hMm
    var size = paperMm()
    var keepRatio = true
    var kr = document.getElementById('keepRatio')
    if (kr) keepRatio = kr.checked

    function move (ev) {
      var dx = px2mm(ev.clientX - startX)
      var dy = px2mm(ev.clientY - startY)

      if (!dir) {
        it.xMm = clamp(o.x + dx, -o.w + 5, size.w - 5)
        it.yMm = clamp(o.y + dy, -o.h + 5, size.h - 5)
        if (!ev.altKey) {
          it.xMm = snap(it.xMm, it.wMm, size.w)
          it.yMm = snap(it.yMm, it.hMm, size.h)
        }
      } else {
        var nw = o.w, nh = o.h, nx = o.x, ny = o.y
        if (dir === 'se') { nw = o.w + dx; nh = o.h + dy }
        if (dir === 'sw') { nw = o.w - dx; nh = o.h + dy; nx = o.x + dx }
        if (dir === 'ne') { nw = o.w + dx; nh = o.h - dy; ny = o.y + dy }
        if (dir === 'nw') { nw = o.w - dx; nh = o.h - dy; nx = o.x + dx; ny = o.y + dy }

        if (keepRatio && !ev.shiftKey) {
          nh = nw / ratio
          if (dir === 'nw' || dir === 'ne') ny = o.y + (o.h - nh)
        }
        if (nw >= 5 && nh >= 5) {
          it.wMm = nw; it.hMm = nh; it.xMm = nx; it.yMm = ny
        }
      }

      applyStyle(el, it)
      onSelect(it)
    }

    function up () {
      document.removeEventListener('mousemove', move)
      document.removeEventListener('mouseup', up)
      roundItem(it)
      render(); onChange(); onSelect(it)
    }

    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', up)
  }

  /** Ivica ili centar slike na 2 mm od ivice papira, margine ili centra -> zalepi se */
  function snap (v, len, total) {
    var m = state.marginMm
    var lines = [[0, 0], [m, 0], [total - m, len], [total, len], [total / 2, len / 2]]
    for (var i = 0; i < lines.length; i++) {
      if (Math.abs(v + lines[i][1] - lines[i][0]) < 2) return lines[i][0] - lines[i][1]
    }
    return v
  }

  function applyStyle (el, it) {
    el.style.left = mm2px(it.xMm) + 'px'
    el.style.top = mm2px(it.yMm) + 'px'
    el.style.width = mm2px(it.wMm) + 'px'
    el.style.height = mm2px(it.hMm) + 'px'
  }

  function roundItem (it) {
    it.xMm = round1(it.xMm); it.yMm = round1(it.yMm)
    it.wMm = round1(it.wMm); it.hMm = round1(it.hMm)
  }

  function round1 (v) { return Math.round(v * 10) / 10 }
  function clamp (v, a, b) { return Math.max(a, Math.min(b, v)) }

  /* --------------------------- dodavanje ---------------------------- */

  /**
   * Doda slike. Ako je zadata pozicija (u px unutar strane), stavi ih tu;
   * inace ih automatski poredja.
   */
  function addImages (paths, opts) {
    opts = opts || {}
    var size = paperMm()
    var page = state.pages[state.selectedPage] || state.pages[0]
    var added = []

    paths.forEach(function (p, i) {
      var it = {
        id: state.nextId++,
        type: 'image',
        src: p,
        xMm: 0, yMm: 0,
        wMm: 60, hMm: 45,
        rotation: 0,
        fit: 'cover'
      }

      if (opts.atMm) {
        it.xMm = clamp(opts.atMm.x - 30 + i * 4, 0, size.w - 20)
        it.yMm = clamp(opts.atMm.y - 22 + i * 4, 0, size.h - 20)
      } else {
        var slot = page.items.length
        var cols = 2
        var cw = (size.w - state.marginMm * 2) / cols
        it.wMm = cw - 4
        it.hMm = it.wMm * 0.75
        it.xMm = state.marginMm + (slot % cols) * cw + 2
        it.yMm = state.marginMm + Math.floor(slot / cols) * (it.hMm + 4)
        if (it.yMm + it.hMm > size.h - state.marginMm) {
          state.pages.push({ items: [] })
          state.selectedPage = state.pages.length - 1
          page = state.pages[state.selectedPage]
          it.xMm = state.marginMm
          it.yMm = state.marginMm
        }
      }

      page.items.push(it)
      added.push(it)

      // kada se slika ucita, ispravi proporcije
      var probe = new window.Image()
      probe.onload = function () {
        var r = probe.naturalWidth / probe.naturalHeight
        if (r && isFinite(r)) {
          it.hMm = round1(it.wMm / r)
          it.naturalRatio = r
          render(); onChange()
        }
      }
      probe.src = toUrl(p)
    })

    render(); onChange()
    return added
  }

  function addText (text) {
    var page = state.pages[state.selectedPage] || state.pages[0]
    var it = {
      id: state.nextId++,
      type: 'text',
      text: text || 'Tekst',
      xMm: state.marginMm, yMm: state.marginMm,
      wMm: 80, hMm: 12,
      fontSizePt: 14, color: '#000000', rotation: 0
    }
    page.items.push(it)
    state.selectedItem = it.id
    render(); onChange(); onSelect(it)
    return it
  }

  /* ---------------------------- akcije ------------------------------ */

  function selected () {
    var page = state.pages[state.selectedPage]
    if (!page || state.selectedItem == null) return null
    return page.items.find(function (i) { return i.id === state.selectedItem }) || null
  }

  function updateSelected (patch) {
    var it = selected()
    if (!it) return null
    Object.keys(patch).forEach(function (k) { it[k] = patch[k] })
    render(); onChange()
    return it
  }

  function deleteSelected () {
    var page = state.pages[state.selectedPage]
    if (!page || state.selectedItem == null) return
    var i = page.items.findIndex(function (x) { return x.id === state.selectedItem })
    if (i >= 0) page.items.splice(i, 1)
    state.selectedItem = null
    render(); onChange(); onSelect(null)
  }

  function fitSelectedToPage () {
    var it = selected()
    if (!it) return
    var size = paperMm()
    var m = state.marginMm
    var availW = size.w - m * 2
    var availH = size.h - m * 2
    var r = it.naturalRatio || (it.wMm / it.hMm) || 1

    var w = availW
    var h = w / r
    if (h > availH) { h = availH; w = h * r }

    it.wMm = round1(w)
    it.hMm = round1(h)
    it.xMm = round1(m + (availW - w) / 2)
    it.yMm = round1(m + (availH - h) / 2)
    render(); onChange(); onSelect(it)
  }

  /** Automatski poredja sve slike na trenutnoj strani u mrezu */
  function autoArrange () {
    var size = paperMm()
    var m = state.marginMm
    var all = []
    var tilePages = state.pages.filter(isTilePage)
    state.pages.forEach(function (p) { if (!isTilePage(p)) all = all.concat(p.items) })
    if (!all.length) return

    var perPage = all.length <= 1 ? 1 : (all.length <= 2 ? 2 : (all.length <= 4 ? 4 : 6))
    var cols = perPage === 1 ? 1 : 2
    var rows = Math.ceil(perPage / cols)

    var cellW = (size.w - m * 2) / cols
    var cellH = (size.h - m * 2) / rows
    var gap = 3

    state.pages = tilePages
    var idx = 0
    while (idx < all.length) {
      var page = { items: [] }
      for (var i = 0; i < perPage && idx < all.length; i++, idx++) {
        var it = all[idx]
        var c = i % cols
        var rr = Math.floor(i / cols)
        var boxW = cellW - gap
        var boxH = cellH - gap
        var ratio = it.naturalRatio || (it.wMm / it.hMm) || 1

        var w = boxW
        var h = w / ratio
        if (h > boxH) { h = boxH; w = h * ratio }

        it.wMm = round1(w)
        it.hMm = round1(h)
        it.xMm = round1(m + c * cellW + (boxW - w) / 2)
        it.yMm = round1(m + rr * cellH + (boxH - h) / 2)
        page.items.push(it)
      }
      state.pages.push(page)
    }
    state.selectedPage = 0
    state.selectedItem = null
    render(); onChange(); onSelect(null)
  }

  function addPage () {
    state.pages.push({ items: [] })
    state.selectedPage = state.pages.length - 1
    render(); onChange()
  }

  function clearAll () {
    state.pages = [{ items: [] }]
    state.selectedPage = 0
    state.selectedItem = null
    render(); onChange(); onSelect(null)
  }

  function setPaper (id) { state.paper = id; render(); onChange() }
  function setOrientation (o) { state.orientation = o; render(); onChange() }
  function setCustom (w, h) { state.custom = { w: Number(w), h: Number(h) }; render(); onChange() }
  /**
   * Promena margine srazmerno siri/suzava raspored (oko centra strane), pa slika
   * koja je stajala uz staru marginu stoji uz novu. Delovi postera se ne diraju.
   */
  function setMargin (mm) {
    var old = state.marginMm
    var m = Number(mm)
    var size = paperMm()
    var aw = size.w - 2 * old
    var ah = size.h - 2 * old
    var sx = (size.w - 2 * m) / aw
    var sy = (size.h - 2 * m) / ah
    state.marginMm = m
    if (m !== old && sx > 0 && sy > 0) {
      state.pages.forEach(function (p) {
        if (isTilePage(p)) return
        p.items.forEach(function (it) {
          // centar prati svoju osu; velicina osu koju slika vise popunjava,
          // pa slika "na celu stranu" i dalje dodiruje margine
          var s = it.wMm / aw >= it.hMm / ah ? sx : sy
          if (it.wMm <= aw && it.hMm <= ah) s = Math.min(s, (size.w - 2 * m) / it.wMm, (size.h - 2 * m) / it.hMm)
          var cx = size.w / 2 + (it.xMm + it.wMm / 2 - size.w / 2) * sx
          var cy = size.h / 2 + (it.yMm + it.hMm / 2 - size.h / 2) * sy
          it.wMm *= s
          it.hMm *= s
          it.xMm = cx - it.wMm / 2
          it.yMm = cy - it.hMm / 2
        })
      })
    }
    render(); onChange(); onSelect(selected())
  }

  function alignSelected (where) {
    var it = selected()
    if (!it || it.crop) return
    var size = paperMm()
    var m = state.marginMm
    if (where === 'left') it.xMm = m
    if (where === 'hcenter') it.xMm = (size.w - it.wMm) / 2
    if (where === 'right') it.xMm = size.w - m - it.wMm
    if (where === 'top') it.yMm = m
    if (where === 'vcenter') it.yMm = (size.h - it.hMm) / 2
    if (where === 'bottom') it.yMm = size.h - m - it.hMm
    roundItem(it)
    render(); onChange(); onSelect(it)
  }

  function duplicateSelected () {
    var it = selected()
    if (!it || it.crop) return
    var c = Object.assign({}, it, { id: state.nextId++, xMm: it.xMm + 5, yMm: it.yMm + 5 })
    state.pages[state.selectedPage].items.push(c)
    state.selectedItem = c.id
    render(); onChange(); onSelect(c)
  }

  /** Broj strana koje ce se stvarno stampati (strike "stampaj") */
  function printCount () {
    return state.pages.filter(function (p) { return !p.skip && p.items.length }).length
  }

  function itemCount () {
    return state.pages.reduce(function (n, p) { return n + p.items.length }, 0)
  }

  /** Model koji ide u glavni proces na stampu */
  function toLayout () {
    return {
      paper: state.paper,
      orientation: state.orientation,
      custom: state.custom,
      marginMm: state.marginMm,
      backgroundColor: '#ffffff',
      pages: state.pages.filter(function (p) { return !p.skip }).map(function (p) {
        return {
          items: p.items.map(function (it) {
            return {
              type: it.type,
              src: it.src,
              text: it.text,
              xMm: it.xMm, yMm: it.yMm, wMm: it.wMm, hMm: it.hMm,
              rotation: it.rotation || 0,
              fit: it.fit || 'cover',
              crop: it.crop,
              tile: it.tile,
              fontSizePt: it.fontSizePt,
              color: it.color,
              fontFamily: it.fontFamily
            }
          })
        }
      })
    }
  }

  /** Ucitava sacuvani raspored iz istorije */
  function fromLayout (layout) {
    if (!layout) return
    state.paper = layout.paper || 'A4'
    state.orientation = layout.orientation || 'portrait'
    state.custom = layout.custom || { w: 210, h: 297 }
    state.marginMm = layout.marginMm != null ? layout.marginMm : 10
    state.pages = (layout.pages || [{ items: [] }]).map(function (p) {
      return {
        items: (p.items || []).map(function (it) {
          return Object.assign({}, it, { id: state.nextId++ })
        })
      }
    })
    if (!state.pages.length) state.pages = [{ items: [] }]
    state.selectedPage = 0
    state.selectedItem = null
    render(); onChange(); onSelect(null)
  }

  function isTilePage (p) { return p.items.some(function (i) { return i.crop }) }

  /**
   * Plan deljenja jedne slike velicine size {w,h} (mm) na listove papira paper.
   * m = margina koju stampac ne stampa, overlap = preklop za lepljenje.
   * cols/rows = 0 -> racuna se koliko treba da se pokrije cela slika.
   * Slika se centrira na ukupnoj povrsini svih listova.
   */
  function planTiles (o) {
    var aw = o.paper.w - o.m * 2
    var ah = o.paper.h - o.m * 2
    if (o.equal) return planEqual(o, aw, ah)
    var sx = aw - o.overlap
    var sy = ah - o.overlap
    if (sx <= 0 || sy <= 0) return null
    var cols = o.cols || Math.max(1, Math.ceil((o.size.w - o.overlap) / sx))
    var rows = o.rows || Math.max(1, Math.ceil((o.size.h - o.overlap) / sy))
    var ix = (cols * sx + o.overlap - o.size.w) / 2
    var iy = (rows * sy + o.overlap - o.size.h) / 2
    var tiles = []
    for (var r = 0; r < rows; r++) {
      for (var c = 0; c < cols; c++) {
        tiles.push({
          row: r, col: c,
          xMm: o.m, yMm: o.m, wMm: aw, hMm: ah,
          crop: { xMm: round1(ix - c * sx), yMm: round1(iy - r * sy), wMm: round1(o.size.w), hMm: round1(o.size.h) }
        })
      }
    }
    return { cols: cols, rows: rows, tiles: tiles }
  }

  /**
   * Slika se sece na cols × rows JEDNAKIH delova u razmeri 1:1 (bez smanjivanja),
   * svaki deo na svoj list. Preklop se dodaje desno/dole (osim poslednjih).
   * Ako deo ne staje na papir -> { error, need } (mm koje bi trebalo).
   */
  function planEqual (o, aw, ah) {
    var pw = o.size.w / o.cols
    var ph = o.size.h / o.rows
    var needW = pw + (o.cols > 1 ? o.overlap : 0)
    var needH = ph + (o.rows > 1 ? o.overlap : 0)
    if (needW > aw + 0.05 || needH > ah + 0.05) {
      return { error: true, need: { w: round1(needW), h: round1(needH) }, max: { w: round1(aw), h: round1(ah) } }
    }
    var tiles = []
    for (var r = 0; r < o.rows; r++) {
      for (var c = 0; c < o.cols; c++) {
        var w = pw + (c < o.cols - 1 ? o.overlap : 0)
        var h = ph + (r < o.rows - 1 ? o.overlap : 0)
        tiles.push({
          row: r, col: c,
          xMm: round1(o.m + (aw - w) / 2), yMm: round1(o.m + (ah - h) / 2), wMm: round1(w), hMm: round1(h),
          crop: { xMm: round1(-c * pw), yMm: round1(-r * ph), wMm: round1(o.size.w), hMm: round1(o.size.h) }
        })
      }
    }
    return { cols: o.cols, rows: o.rows, tiles: tiles }
  }

  function ratioOf (it) { return it.naturalRatio || (it.wMm / it.hMm) || 1 }

  /** Pravougaonik slike unutar okvira stavke po njenom fit-u (u odnosu na okvir) */
  function drawnRect (it) {
    var r = it.naturalRatio
    var fit = it.fit || 'cover'
    if (!r || fit === 'fill') return { x: 0, y: 0, w: it.wMm, h: it.hMm }
    var w = it.wMm
    var h = w / r
    if (fit === 'contain' ? h > it.hMm : h < it.hMm) { h = it.hMm; w = h * r }
    return { x: (it.wMm - w) / 2, y: (it.hMm - h) / 2, w: w, h: h }
  }

  /** n delova -> kolone × redovi (i orijentacija) gde je deo najslicniji obliku lista */
  function bestGrid (n, ratio, anyOrient) {
    var p = paperMm()
    var m = state.marginMm
    var orients = anyOrient ? ['portrait', 'landscape'] : [state.orientation]
    var best = null
    for (var c = 1; c <= n; c++) {
      if (n % c) continue
      var r = n / c
      var partRatio = ratio * r / c
      orients.forEach(function (o) {
        var same = (o === state.orientation)
        var aw = (same ? p.w : p.h) - m * 2
        var ah = (same ? p.h : p.w) - m * 2
        var score = Math.abs(Math.log(partRatio / (aw / ah)))
        if (!best || score < best.score - 1e-9) best = { cols: c, rows: r, orientation: o, score: score }
      })
    }
    return best
  }

  /** Najveca velicina proporcije ratio (w/h) koja staje u box */
  function containSize (ratio, box) {
    var w = box.w
    var h = w / ratio
    if (h > box.h) { h = box.h; w = h * ratio }
    return { w: w, h: h }
  }

  /**
   * Deli izabranu sliku (ili sve slike ako nista nije izabrano) na vise listova.
   * opts: { cols, rows (0 = automatski), target {w,h} (npr. A3) ili null,
   *         fit (true = razvuci na celu povrsinu, false = zadrzi velicinu slike),
   *         overlap (mm), labels, autoOrient }
   */
  /** Ponisti deljenje: delovi grupe g nestaju, vraca se cela slika na jednu stranu */
  function untile (g) {
    var first = -1
    var orig = null
    state.pages = state.pages.filter(function (p, i) {
      var t = p.items.filter(function (it) { return it.tile && it.tile.g === g })[0]
      if (!t) return true
      if (first < 0) first = i
      p.items.forEach(function (it) { if (it.tile && it.tile.g === g && it.tile.orig) orig = it.tile })
      return false
    })
    if (!orig || !orig.orig) return null
    var it = Object.assign({}, orig.orig, { id: state.nextId++ })
    state.orientation = orig.orient || state.orientation
    state.pages.splice(Math.min(first, state.pages.length), 0, { items: [it] })
    state.selectedPage = state.pages.indexOf(state.pages.filter(function (p) { return p.items[0] === it })[0])
    state.selectedItem = null
    return it
  }

  function tileGroups () {
    var gs = []
    state.pages.forEach(function (p) {
      p.items.forEach(function (it) { if (it.tile && gs.indexOf(it.tile.g) < 0) gs.push(it.tile.g) })
    })
    return gs
  }

  /** Tekst sa oznakom dela na dnu svakog lista — ukljuci/iskljuci */
  function setTileLabels (on) {
    state.pages.forEach(function (p) {
      if (!p.label) return
      p.items = p.items.filter(function (it) { return it !== p.label })
      if (on) p.items.push(p.label)
    })
    render(); onChange()
  }

  function setZoom (z) { PX_PER_MM = z; render() }

  function untileAll () {
    tileGroups().forEach(untile)
    render(); onChange(); onSelect(null)
  }

  /** Stiklirani delovi kao isecci originala (udeo 0..1), za izvoz u folder */
  function exportParts () {
    var out = []
    state.pages.forEach(function (p) {
      if (p.skip) return
      p.items.forEach(function (it) {
        if (!it.crop || !it.tile) return
        var c = it.crop
        var base = String(it.tile.name || 'slika').replace(/\.[^.]+$/, '')
        var pad = function (v) { return (v < 10 ? '0' : '') + v }
        out.push({
          src: it.src,
          fx: -c.xMm / c.wMm, fy: -c.yMm / c.hMm, fw: it.wMm / c.wMm, fh: it.hMm / c.hMm,
          name: base + '_deo-' + pad(it.tile.n) + '_red' + (it.tile.row + 1) + '-kol' + (it.tile.col + 1)
        })
      })
    })
    return out
  }

  function tileImages (opts) {
    var sel = selected()
    // ponovno deljenje: prvo vrati celu sliku (izabrani deo -> njegova slika, inace sve)
    if (sel && sel.tile) {
      sel = untile(sel.tile.g)
    } else if (!sel && !state.pages.some(function (p) { return p.items.some(function (it) { return it.type === 'image' && !it.crop }) })) {
      tileGroups().forEach(untile)
    }
    var orient0 = state.orientation
    var sources = []
    state.pages.forEach(function (p) {
      p.items.forEach(function (it) {
        if (it.type === 'image' && !it.crop && (!sel || sel.crop || it === sel)) sources.push(it)
      })
    })
    if (!sources.length) return { ok: false, message: 'Nema slike za deljenje — prvo dodaj sliku.' }

    var m = state.marginMm
    var overlap = Math.max(0, Number(opts.overlap) || 0)
    var auto = !opts.parts && (!opts.cols || !opts.rows)

    // "broj delova": raspored (kolone × redovi) i orientaciju biramo tako da
    // oblik jednog dela sto bolje odgovara listu -> deo je sto veci
    if (opts.parts) {
      var g = bestGrid(opts.parts, ratioOf(sources[0]), opts.autoOrient)
      opts = Object.assign({}, opts, { cols: g.cols, rows: g.rows })
      state.orientation = g.orientation
    }

    function sizeFor (it, paper) {
      var ratio = it.naturalRatio || (it.wMm / it.hMm) || 1
      if (!opts.fit) return { w: it.wMm, h: it.hMm }
      var box
      if (opts.target) {
        // ciljni format okrecemo isto kao sliku (polozena slika -> polozen poster)
        var a = Math.min(opts.target.w, opts.target.h)
        var b = Math.max(opts.target.w, opts.target.h)
        box = ratio >= 1 ? { w: b, h: a } : { w: a, h: b }
      } else {
        box = {
          w: opts.cols * (paper.w - m * 2 - overlap) + overlap,
          h: opts.rows * (paper.h - m * 2 - overlap) + overlap
        }
      }
      return containSize(ratio, box)
    }

    function planFor (it) {
      var paper = paperMm()
      return planTiles({
        paper: paper, m: m, overlap: overlap, size: sizeFor(it, paper),
        cols: auto ? 0 : opts.cols, rows: auto ? 0 : opts.rows,
        // kolone × redovi bez fit-a = jednaki delovi, slika ostaje iste velicine
        equal: !auto && !opts.fit
      })
    }

    // jednaki delovi: ako deo ne staje uspravno, probaj polozeno (velicina slike se ne dira)
    if (!auto && !opts.fit) {
      var bad = function () { return sources.some(function (it) { var pl = planFor(it); return !pl || pl.error }) }
      if (bad()) {
        var was = state.orientation
        state.orientation = was === 'portrait' ? 'landscape' : 'portrait'
        if (bad()) state.orientation = was
      }
    }

    // uspravno ili polozeno — biramo ono sto trosi manje listova (po prvoj slici)
    if (opts.autoOrient && auto) {
      var counts = {}
      ;['portrait', 'landscape'].forEach(function (o) {
        state.orientation = o
        var pl = planFor(sources[0])
        counts[o] = pl ? pl.tiles.length : Infinity
      })
      state.orientation = counts.landscape < counts.portrait ? 'landscape' : 'portrait'
    }

    var plans = sources.map(planFor)
    if (plans.some(function (pl) { return !pl })) return { ok: false, message: 'Margina ili preklop su preveliki za ovaj papir.' }
    var tooBig = plans.filter(function (pl) { return pl.error })[0]
    if (tooBig) {
      return {
        ok: false,
        message: 'Jedan deo bi bio ' + tooBig.need.w + ' × ' + tooBig.need.h + ' mm, a na list staje najviše ' +
          tooBig.max.w + ' × ' + tooBig.max.h + ' mm. Povećaj broj delova, smanji marginu ili uključi „Razvuci na celu površinu".'
      }
    }
    var total = plans.reduce(function (n, pl) { return n + pl.tiles.length }, 0)
    if (total > 200) return { ok: false, message: 'To bi bilo ' + total + ' listova — smanji veličinu ili broj delova.' }

    // ukloni originale i strane koje ostanu prazne
    state.pages.forEach(function (p) {
      p.items = p.items.filter(function (it) { return sources.indexOf(it) < 0 })
    })
    state.pages = state.pages.filter(function (p) { return p.items.length })

    var paper = paperMm()
    sources.forEach(function (it, si) {
      var pl = plans[si]
      var name = String(it.src || '').split(/[\\/]/).pop()
      var group = state.nextId++
      // gde se slika stvarno iscrtava u svom okviru (cover/contain) -> delovi
      // uvek "fill", jer stampa crta deo kao pozadinu (bez object-fit)
      var d = opts.fit ? null : drawnRect(it)
      pl.tiles.forEach(function (t, ti) {
        var crop = d
          ? { xMm: round1(t.crop.xMm + d.x), yMm: round1(t.crop.yMm + d.y), wMm: round1(d.w), hMm: round1(d.h) }
          : t.crop
        var items = [{
          id: state.nextId++, type: 'image', src: it.src, naturalRatio: it.naturalRatio,
          xMm: t.xMm, yMm: t.yMm, wMm: t.wMm, hMm: t.hMm, rotation: 0,
          fit: 'fill',
          crop: crop,
          // za pregled delova (koji je deo i gde ide)
          tile: {
            g: group, n: ti + 1, total: pl.tiles.length, row: t.row, col: t.col, cols: pl.cols, rows: pl.rows, name: name,
            // za "Vrati celu sliku" / ponovno deljenje
            orig: ti ? undefined : Object.assign({}, it), orient: orient0
          }
        }]
        var label = null
        if (m >= 5) {
          label = ({
            id: state.nextId++, type: 'text',
            text: name + ' · deo ' + (ti + 1) + '/' + pl.tiles.length +
              ' · red ' + (t.row + 1) + ', kolona ' + (t.col + 1) +
              (overlap ? ' · preklop ' + overlap + ' mm' : ''),
            xMm: m, yMm: round1(paper.h - m + 1), wMm: paper.w - m * 2, hMm: m - 2,
            fontSizePt: 7, color: '#777777', rotation: 0
          })
          if (opts.labels) items.push(label)
        }
        // label se cuva na strani da bi mogao da se ukljuci/iskljuci i posle deljenja
        state.pages.push({ items: items, label: label })
      })
    })

    state.selectedPage = 0
    state.selectedItem = null
    render(); onChange(); onSelect(null)
    var p0 = plans[0]
    return {
      ok: true,
      orientation: state.orientation,
      message: sources.length === 1
        ? 'Podeljeno na ' + total + ' listova (' + p0.cols + ' × ' + p0.rows + ').'
        : sources.length + ' slika podeljeno na ukupno ' + total + ' listova.'
    }
  }

  /** Pretvara px poziciju misa u mm unutar strane (za drag&drop) */
  function pointToPageMm (clientX, clientY) {
    var papers = host ? host.querySelectorAll('.paper') : []
    for (var i = 0; i < papers.length; i++) {
      var r = papers[i].getBoundingClientRect()
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return {
          page: Number(papers[i].dataset.page),
          x: px2mm(clientX - r.left),
          y: px2mm(clientY - r.top)
        }
      }
    }
    return null
  }

  function init (hostEl, hooks) {
    host = hostEl
    onChange = (hooks && hooks.onChange) || function () {}
    onSelect = (hooks && hooks.onSelect) || function () {}
    render()
  }

  return {
    init: init,
    render: render,
    state: state,
    PAPERS: PAPERS,
    paperMm: paperMm,
    addImages: addImages,
    addText: addText,
    selected: selected,
    updateSelected: updateSelected,
    deleteSelected: deleteSelected,
    fitSelectedToPage: fitSelectedToPage,
    autoArrange: autoArrange,
    addPage: addPage,
    clearAll: clearAll,
    setPaper: setPaper,
    setOrientation: setOrientation,
    setCustom: setCustom,
    setMargin: setMargin,
    itemCount: itemCount,
    printCount: printCount,
    untileAll: untileAll,
    setTileLabels: setTileLabels,
    setZoom: setZoom,
    getZoom: function () { return PX_PER_MM },
    exportParts: exportParts,
    alignSelected: alignSelected,
    duplicateSelected: duplicateSelected,
    toLayout: toLayout,
    fromLayout: fromLayout,
    pointToPageMm: pointToPageMm,
    planTiles: planTiles,
    tileImages: tileImages,
    setSelectedPage: function (i) { state.selectedPage = i }
  }
})()
