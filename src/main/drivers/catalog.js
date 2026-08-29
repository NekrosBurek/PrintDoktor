'use strict'
/**
 * Katalog poznatih stampaca i strategija za instalaciju drajvera.
 *
 * VAZNO: recepti su poredjani po pouzdanosti (confidence).
 *   'official'  = zvanicni put proizvodjaca / OS-a
 *   'inbox'     = drajver koji OS vec ima ili moze da povuce sa Windows Update
 *   'community' = resenje koje se u praksi pokazalo kao radno, ali nije zvanicno
 * UI mora jasno da prikaze ovu razliku korisniku.
 */

/* Univerzalni koraci koji vaze za bilo koji stampac */
const GENERIC_WIN = [
  {
    id: 'win-update-search',
    title: 'Pusti Windows da sam nađe drajver',
    description: 'Windows pretražuje svoju bazu i Windows Update. Ovo je najbezbednija opcija i prva koju treba probati.',
    confidence: 'inbox',
    elevated: true,
    kind: 'pnp-scan'
  },
  {
    id: 'win-add-printer-byname',
    title: 'Dodaj štampač koristeći postojeći drajver',
    description: 'Ako je drajver već na računaru, samo se pravi novi red za štampu.',
    confidence: 'inbox',
    elevated: true,
    kind: 'add-printer'
  },
  {
    id: 'win-inf',
    title: 'Instaliraj drajver iz fajla koji imaš (.inf)',
    description: 'Izaberi raspakovanu fasciklu drajvera sa .inf fajlom (npr. skinutu sa sajta proizvođača).',
    confidence: 'official',
    elevated: true,
    kind: 'inf'
  }
]

const GENERIC_LINUX = [
  {
    id: 'linux-cups-auto',
    title: 'Neka CUPS sam nađe štampač i drajver',
    description: 'Koristi ugrađenu bazu drajvera (foomatic / Gutenprint) i dodaje štampač automatski.',
    confidence: 'inbox',
    elevated: true,
    kind: 'cups-auto'
  },
  {
    id: 'linux-install-pkg',
    title: 'Instaliraj paket sa drajverima',
    description: 'Instalira potreban paket iz repozitorijuma tvoje distribucije.',
    confidence: 'official',
    elevated: true,
    kind: 'pkg'
  }
]

/**
 * Baza specificnih modela.
 * match: name/driver regex + opcioni USB vid/pid
 */
const MODELS = [
  {
    id: 'hp-p1005',
    label: 'HP LaserJet P1005 / P1006 / P1007 / P1008',
    match: {
      name: /laserjet\s*p?10(05|06|07|08)/i,
      usb: [
        { vid: '03f0', pid: '3d17' }, // P1005
        { vid: '03f0', pid: '3e17' }, // P1006
        { vid: '03f0', pid: '3f17' }, // P1007
        { vid: '03f0', pid: '4017' }  // P1008
      ]
    },
    family: 'hp-zjstream',
    notes: [
      'Ovo je "host-based" (ZjStream) štampač — sav posao radi računar, ne štampač.',
      'Zbog toga NE prijavljuje nivo tonera. PrintDoktor zato procenjuje toner po broju odštampanih strana.',
      'Štampač pri svakom uključenju mora da dobije firmware sa računara. Ako se ništa ne dešava a red za štampu "guta" posao — najčešće je to firmware.',
      'HP nema zvanični drajver za Windows 10/11, a Microsoft je iz Windows-a 11 izbacio SVE ugrađene drajvere proizvođača — ostali su samo klasni (IPP, Universal Print).',
      'Zato je najpouzdaniji put: skinuti stari HP paket za Vista/Win7, raspakovati ga i instalirati .inf fajl. Windows 11 i dalje prihvata te (v3) drajvere za štampače.'
    ],
    supplies: { model: 'CB435A', yieldPages: 1500 },
    win: [
      {
        id: 'hp-p1005-auto',
        title: 'Preuzmi i instaliraj automatski (preporučeno)',
        description: 'Preuzima zvanični HP paket sa ftp.hp.com, sam ga raspakuje i instalira drajver zaobilazeći HP-ov instalater. ' +
          'Taj instalater je ono što pada na Windows-u 10/11 — sam drajver je WHQL potpisan i nije vezan za verziju Windows-a, ' +
          'pa se uredno instalira. Ništa se ne pakuje uz PrintDoktor; paket dolazi direktno sa HP-ovog servera.',
        confidence: 'official',
        elevated: true,
        kind: 'download-inf',
        url: 'https://ftp.hp.com/pub/softlib/software12/COL21058/bi-55362-7/ljP1000_P1500-HB-pnp-win64-en.exe',
        sha256: '36f023acfe5dc18abe5c7fa5341e8dcfc369df1a60ba9832c822d624fddfa527',
        infName: 'HPLJP1005.INF',
        driverName: 'HP LaserJet P1005',
        arch: 'x64'
      },
      {
        id: 'hp-p1005-winupdate',
        title: 'Windows Update — traži "HP LaserJet P1005"',
        description: 'Windows ponekad ima drajver za ovaj model u svojoj online bazi. Prvo probaj ovo.',
        confidence: 'inbox',
        elevated: true,
        kind: 'pnp-scan'
      },
      {
        id: 'hp-p1005-inbox-1020',
        title: 'Koristi drajver za HP LaserJet 1020 (ako postoji na računaru)',
        description: 'HP 1020 i P1005 govore isti ZjStream jezik, pa 1020 drajver radi za P1005. PAŽNJA: Windows 11 više ne dolazi ni sa jednim HP drajverom — ova opcija radi samo ako je 1020 drajver već ranije instaliran ili ga Windows Update povuče. Ako ne uspe, koristi opciju sa .inf fajlom.',
        confidence: 'community',
        elevated: true,
        kind: 'add-printer',
        driverName: 'HP LaserJet 1020'
      },
      {
        id: 'hp-p1005-official',
        title: 'Skini zvanični HP drajver (P1000/P1500 serija)',
        description: 'Otvara zvaničnu HP stranicu za podršku. Instalacioni paket je namenjen starijim Windows-ima; na Win10/11 ga pokreni u režimu kompatibilnosti za Windows 7.',
        confidence: 'official',
        kind: 'open-url',
        url: 'https://support.hp.com/us-en/drivers/hp-laserjet-p1005-printer/3435687'
      },
      {
        id: 'hp-p1005-inf',
        title: 'Instaliraj iz .inf fajla (najpouzdanije na Windows 11)',
        description: 'Skini HP paket za P1000 seriju, raspakuj ga (7-Zip ume da otvori i .exe), pa ovde izaberi .inf fajl iz raspakovane fascikle. Ovo je jedini put koji ne zavisi od Windows Update-a.',
        confidence: 'official',
        elevated: true,
        kind: 'inf',
        driverName: 'HP LaserJet P1005'
      }
    ],
    linux: [
      {
        id: 'hp-p1005-foo2zjs',
        title: 'Instaliraj foo2zjs drajver + firmware',
        description: 'foo2zjs je standardni open-source drajver za HP ZjStream štampače. Firmware (sihpP1005.dl) je obavezan — bez njega štampač ćuti.',
        confidence: 'official',
        elevated: true,
        kind: 'pkg',
        packages: {
          apt: ['printer-driver-foo2zjs', 'foo2zjs-common'],
          dnf: ['foo2zjs'],
          pacman: ['foo2zjs'],
          zypper: ['foo2zjs']
        },
        postInstall: [
          { cmd: '/usr/share/foo2zjs/getweb', args: ['1005'], optional: true, describe: 'Preuzimanje firmware fajla sihpP1005.dl' }
        ]
      },
      {
        id: 'hp-p1005-hplip',
        title: 'Instaliraj HPLIP (HP-ov zvanični Linux paket)',
        description: 'HPLIP donosi HP-ove alate i drajvere. Za P1005 i dalje treba firmware iz foo2zjs ili hplip-plugin.',
        confidence: 'official',
        elevated: true,
        kind: 'pkg',
        packages: { apt: ['hplip'], dnf: ['hplip'], pacman: ['hplip'], zypper: ['hplip'] }
      },
      {
        id: 'hp-p1005-cups',
        title: 'Dodaj štampač u CUPS',
        description: 'Pravi red za štampu koristeći instalirani foo2zjs PPD.',
        confidence: 'official',
        elevated: true,
        kind: 'cups-auto'
      }
    ]
  },

  {
    id: 'hp-laserjet-1020',
    label: 'HP LaserJet 1018 / 1020 / 1022',
    match: { name: /laserjet\s*10(18|20|22)/i, usb: [{ vid: '03f0', pid: '2b17' }] },
    family: 'hp-zjstream',
    notes: [
      'Host-based (ZjStream) štampač — ne prijavljuje nivo tonera.',
      'Traži firmware pri svakom uključenju (na Linux-u ga daje foo2zjs).'
    ],
    supplies: { model: 'Q2612A', yieldPages: 2000 },
    win: [
      { id: 'hp1020-inbox', title: 'Koristi ugrađeni Windows drajver "HP LaserJet 1020"', description: 'Windows 10/11 ima ovaj drajver ugrađen.', confidence: 'inbox', elevated: true, kind: 'add-printer', driverName: 'HP LaserJet 1020' }
    ],
    linux: [
      { id: 'hp1020-foo2zjs', title: 'foo2zjs drajver + firmware', description: 'Instalira drajver i preuzima firmware sihp1020.dl.', confidence: 'official', elevated: true, kind: 'pkg', packages: { apt: ['printer-driver-foo2zjs'], dnf: ['foo2zjs'], pacman: ['foo2zjs'], zypper: ['foo2zjs'] }, postInstall: [{ cmd: '/usr/share/foo2zjs/getweb', args: ['1020'], optional: true, describe: 'Preuzimanje firmware-a' }] }
    ]
  },

  {
    id: 'hp-laserjet-m15',
    label: 'HP LaserJet M14–M17 (M15w i slični)',
    match: { name: /laserjet\s*(pro\s*)?m1[4-7]/i },
    family: 'hp-modern',
    notes: [
      'Podržava IPP Everywhere / AirPrint — Windows 10/11 i moderni Linux rade bez posebnog drajvera.',
      'Ako je povezan preko mreže, PrintDoktor može da očita nivo tonera preko SNMP-a.'
    ],
    supplies: { model: 'CF244A', yieldPages: 1000 },
    win: [
      { id: 'm15-ipp', title: 'Koristi ugrađeni IPP drajver (preporučeno)', description: 'Windows sam prepoznaje ovaj štampač preko mreže.', confidence: 'inbox', elevated: true, kind: 'pnp-scan' },
      { id: 'm15-hpsmart', title: 'HP Smart / zvanični drajver', description: 'Otvara HP stranicu za pun set funkcija.', confidence: 'official', kind: 'open-url', url: 'https://support.hp.com/us-en/drivers' }
    ],
    linux: [
      { id: 'm15-cups', title: 'Dodaj preko CUPS (IPP Everywhere)', description: 'Ne treba poseban drajver.', confidence: 'inbox', elevated: true, kind: 'cups-auto' },
      { id: 'm15-hplip', title: 'HPLIP (za skeniranje i dodatne opcije)', description: 'Potreban samo ako želiš HP-ove alate.', confidence: 'official', elevated: true, kind: 'pkg', packages: { apt: ['hplip'], dnf: ['hplip'], pacman: ['hplip'], zypper: ['hplip'] } }
    ]
  },

  {
    id: 'hp-generic',
    label: 'HP štampači (opšte)',
    match: { name: /\bhp\b|hewlett|laserjet|deskjet|officejet|photosmart|envy/i, usb: [{ vid: '03f0' }] },
    family: 'hp',
    notes: ['Na Linux-u je HPLIP zvanični paket za skoro sve HP štampače.'],
    win: [
      { id: 'hp-url', title: 'Otvori HP stranicu za drajvere', description: 'Pretraga po tačnom modelu.', confidence: 'official', kind: 'open-url', url: 'https://support.hp.com/us-en/drivers/printers' }
    ],
    linux: [
      { id: 'hp-hplip', title: 'Instaliraj HPLIP', description: 'HP-ov zvanični Linux paket.', confidence: 'official', elevated: true, kind: 'pkg', packages: { apt: ['hplip'], dnf: ['hplip'], pacman: ['hplip'], zypper: ['hplip'] } }
    ]
  },

  {
    id: 'canon-generic',
    label: 'Canon štampači',
    match: { name: /canon|pixma|imageclass|i-sensys/i, usb: [{ vid: '04a9' }] },
    family: 'canon',
    notes: ['Za Canon na Linux-u često treba cnijfilter/UFR II paket sa Canon sajta.'],
    win: [{ id: 'canon-url', title: 'Otvori Canon stranicu za drajvere', description: '', confidence: 'official', kind: 'open-url', url: 'https://www.canon.co.uk/support/consumer_products/printers/' }],
    linux: [{ id: 'canon-pkg', title: 'Instaliraj Gutenprint drajvere', description: 'Pokriva veliki broj Canon modela.', confidence: 'inbox', elevated: true, kind: 'pkg', packages: { apt: ['printer-driver-gutenprint'], dnf: ['gutenprint-cups'], pacman: ['gutenprint'], zypper: ['gutenprint'] } }]
  },

  {
    id: 'epson-generic',
    label: 'Epson štampači',
    match: { name: /epson|stylus|ecotank|workforce|expression/i, usb: [{ vid: '04b8' }] },
    family: 'epson',
    notes: [],
    win: [{ id: 'epson-url', title: 'Otvori Epson stranicu za drajvere', description: '', confidence: 'official', kind: 'open-url', url: 'https://epson.com/Support/Printers/spt_SupportPrinters' }],
    linux: [{ id: 'epson-pkg', title: 'Instaliraj Epson/Gutenprint drajvere', description: '', confidence: 'inbox', elevated: true, kind: 'pkg', packages: { apt: ['printer-driver-escpr', 'printer-driver-gutenprint'], dnf: ['epson-inkjet-printer-escpr'], pacman: ['epson-inkjet-printer-escpr'], zypper: ['epson-inkjet-printer-escpr'] } }]
  },

  {
    id: 'brother-generic',
    label: 'Brother štampači',
    match: { name: /brother|\bhl-|\bdcp-|\bmfc-/i, usb: [{ vid: '04f9' }] },
    family: 'brother',
    notes: [],
    win: [{ id: 'brother-url', title: 'Otvori Brother stranicu za drajvere', description: '', confidence: 'official', kind: 'open-url', url: 'https://support.brother.com/g/b/productsearch.aspx?c=eu_ot&lang=en&content=dl' }],
    linux: [{ id: 'brother-pkg', title: 'Instaliraj Brother/Gutenprint drajvere', description: '', confidence: 'inbox', elevated: true, kind: 'pkg', packages: { apt: ['printer-driver-brlaser'], dnf: ['brlaser'], pacman: ['brlaser'], zypper: ['brlaser'] } }]
  },

  {
    id: 'samsung-generic',
    label: 'Samsung / HP (bivši Samsung) štampači',
    match: { name: /samsung|\bml-|\bslm|\bclx-|\bscx-/i, usb: [{ vid: '04e8' }] },
    family: 'samsung',
    notes: ['Samsung štampače je preuzeo HP — drajveri se sada nalaze na HP sajtu.'],
    win: [{ id: 'samsung-url', title: 'Otvori HP stranicu (Samsung drajveri)', description: '', confidence: 'official', kind: 'open-url', url: 'https://support.hp.com/us-en/samsung-printers' }],
    linux: [{ id: 'samsung-pkg', title: 'Instaliraj splix/Gutenprint drajvere', description: '', confidence: 'inbox', elevated: true, kind: 'pkg', packages: { apt: ['printer-driver-splix'], dnf: ['splix'], pacman: ['splix'], zypper: ['splix'] } }]
  }
]

/** Nadji unos iz kataloga za dati stampac */
function findModel (printer) {
  if (!printer) return null
  const blob = [printer.name, printer.driver, printer.usbDevice && printer.usbDevice.name]
    .filter(Boolean).join(' ')

  for (const m of MODELS) {
    if (m.match.name && m.match.name.test(blob)) return m
  }
  // fallback: po USB VID/PID
  const u = printer.usbDevice
  if (u && u.vid) {
    for (const m of MODELS) {
      if (!m.match.usb) continue
      for (const c of m.match.usb) {
        if (c.vid === u.vid && (!c.pid || c.pid === u.pid)) return m
      }
    }
  }
  return null
}

/** Kompletna lista recepata za dati stampac na trenutnoj platformi */
function recipesFor (printer, platform) {
  const isWin = platform === 'win32'
  const model = findModel(printer)
  const specific = model ? (isWin ? model.win : model.linux) || [] : []
  const generic = isWin ? GENERIC_WIN : GENERIC_LINUX
  const seen = new Set(specific.map(r => r.kind + ':' + (r.driverName || '')))
  const extra = generic.filter(r => !seen.has(r.kind + ':' + (r.driverName || '')))
  return {
    model: model ? { id: model.id, label: model.label, notes: model.notes, family: model.family, supplies: model.supplies } : null,
    recipes: specific.concat(extra)
  }
}

/** Lista svih modela iz kataloga - za rucni izbor kada stampac jos nije prikljucen */
function listModels () {
  return MODELS.map(m => ({
    id: m.id,
    label: m.label,
    family: m.family,
    notes: m.notes || [],
    supplies: m.supplies || null
  }))
}

/**
 * Recepti za IZRICITO izabran model iz kataloga.
 * Koristi se kada korisnik hoce da instalira stampac koji jos nije
 * povezan ili ga Windows nije prepoznao.
 */
function recipesForModel (modelId, platform) {
  const isWin = platform === 'win32'
  const model = MODELS.find(m => m.id === modelId)
  if (!model) return { model: null, recipes: isWin ? GENERIC_WIN : GENERIC_LINUX }

  const specific = (isWin ? model.win : model.linux) || []
  const generic = isWin ? GENERIC_WIN : GENERIC_LINUX
  const seen = new Set(specific.map(r => r.kind + ':' + (r.driverName || '')))
  const extra = generic.filter(r => !seen.has(r.kind + ':' + (r.driverName || '')))
  return {
    model: {
      id: model.id,
      label: model.label,
      notes: model.notes,
      family: model.family,
      supplies: model.supplies
    },
    recipes: specific.concat(extra)
  }
}

module.exports = { MODELS, findModel, recipesFor, recipesForModel, listModels, GENERIC_WIN, GENERIC_LINUX }
