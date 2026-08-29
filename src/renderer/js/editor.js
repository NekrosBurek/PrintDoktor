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
    state.pages.forEach(function (p) { all = all.concat(p.items) })
    if (!all.length) return

    var perPage = all.length <= 1 ? 1 : (all.length <= 2 ? 2 : (all.length <= 4 ? 4 : 6))
    var cols = perPage === 1 ? 1 : 2
    var rows = Math.ceil(perPage / cols)

    var cellW = (size.w - m * 2) / cols
    var cellH = (size.h - m * 2) / rows
    var gap = 3

    state.pages = []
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
  function setMargin (mm) { state.marginMm = Number(mm); render(); onChange() }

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
      pages: state.pages.map(function (p) {
        return {
          items: p.items.map(function (it) {
            return {
              type: it.type,
              src: it.src,
              text: it.text,
              xMm: it.xMm, yMm: it.yMm, wMm: it.wMm, hMm: it.hMm,
              rotation: it.rotation || 0,
              fit: it.fit || 'cover',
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
    toLayout: toLayout,
    fromLayout: fromLayout,
    pointToPageMm: pointToPageMm,
    setSelectedPage: function (i) { state.selectedPage = i }
  }
})()
