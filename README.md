# PrintDoktor 🖨

Aplikacija za **detekciju štampača, instalaciju drajvera, dijagnostiku problema i naprednu štampu slika**.
Radi na **Windows 7 → Windows 11** i na **Linux-u** (CUPS).

Napravljena tako da je koristi i neko ko se ne razume u računare: jedno dugme
**„Pronađi i reši problem"** prođe kroz sve provere i ponudi popravku na srpskom jeziku.

---

## Šta radi

### 🩺 Dijagnostika
Prolazi kroz 14 provera i objašnjava svaki problem običnim jezikom, sa dugmetom za popravku:

| Provera | Šta hvata |
|---|---|
| Servis za štampu | Spooler zaustavljen (Windows) / CUPS ugašen (Linux) |
| USB veza | Kabl, isključen štampač, greške drajvera (Code 10, 28, 43…) |
| Mrežna veza | Štampač ne odgovara na svojoj IP adresi |
| Offline oznaka | Windows ostavio „Use Printer Offline" |
| Pauza | Neko pauzirao štampač |
| Stanje uređaja | Zaglavljen papir, nema tonera, otvoren poklopac |
| Drajver | Nedostaje ili je oštećen |
| Firmware | ZjStream štampači (HP P1005/1020) kojima fali firmware |
| Red za štampu | Zaglavljeni poslovi koji blokiraju sve iza sebe |
| Privremeni fajlovi | Zaostali fajlovi u `spool\PRINTERS` |
| Podrazumevani štampač | **Postavljen na „Print to PDF"** — najčešći uzrok „štampam a ništa ne izlazi" |
| Dozvole (Linux) | Nalog nije u `lp` / `lpadmin` grupi |
| Istorija štampe | Windows log isključen |

Popravke se izvršavaju uz UAC prompt (Windows) ili `pkexec` (Linux).

### ⚙️ Drajveri
Katalog poznatih modela sa receptima poređanim po pouzdanosti — **zvanično**, **ugrađeno** i **obilazno rešenje** su jasno označeni, da korisnik zna šta instalira.

Posebno obrađeni: HP LaserJet P1005/P1006/P1007/P1008, HP 1018/1020/1022, HP M14–M17, plus opšti recepti za Canon, Epson, Brother i Samsung.

### 🎨 Toner
- **Mrežni štampači** → tačno očitavanje preko SNMP-a (Printer-MIB)
- **Linux/CUPS** → `marker-levels` atributi
- **Host-based USB štampači** (HP P1005 i slični) → **procena** po broju odštampanih strana, sa jasnom oznakom da je procena i dugmetom „zamenio sam ketridž"

### 🖼 Štampanje slika
- Prevlačenje slika sa radne površine direktno na papir
- Pomeranje mišem, promena veličine sa proporcijama, rotacija
- Format papira (A3–A6, Letter, Legal, foto 9×13 / 10×15 / 13×18, prilagođeni)
- Više strana, više kopija, automatsko raspoređivanje
- Izvoz u PDF
- **Deljenje na više listova (poster)** — npr. A3/A2/A1/A0 ili kolone × redovi od A4 listova; fit to page uklj./isklj., preklop za lepljenje, oznake delova
- Desni klik na sliku u Explorer-u → „Štampaj sa PrintDoktor"

### 📋 Istorija i predlozi
Beleži svako štampanje i predlaže šta bi vredelo ponovo odštampati. Svaki raspored se može ponoviti jednim klikom.

### ⬇️ Automatsko ažuriranje
Nova verzija se **sama preuzima u pozadini** uz loading ekran sa procentom, pa se aplikacija sama restartuje i instalira. Korisnik ne skida ništa ručno.

---

## Pokretanje iz koda

```bash
npm install
npm start
```

Ako Electron binarni fajl nije preuzet (npm blokira install skripte):

```bash
node node_modules/electron/install.js
```

## Pravljenje instalacije

```bash
npm run dist:win
```

```bash
npm run dist:linux
```

Rezultat je u `dist/`.

---

## Automatski build i objavljivanje

Svaki `git push` na `main` granu pokreće GitHub Actions koji:

1. postavlja verziju na `0.1.<broj_build-a>` (svaki push = nova verzija),
2. build-uje Windows (x64 + ia32) i Linux (AppImage, deb, rpm),
3. pravi GitHub Release,
4. instalirane aplikacije same povuku novu verziju.

**Ne treba nikakav token** — GitHub Actions koristi ugrađeni `GITHUB_TOKEN`.

Pre prvog push-a promeni `owner` u `package.json`:

```json
"publish": [{ "provider": "github", "owner": "TVOJ-USERNAME", "repo": "PrintDoktor" }]
```

---

## Zašto Electron 22

Poslednja verzija Electron-a koja podržava **Windows 7 i 8** je 22.x. Sve novije radi samo na Windows 10+.
Kako je Win7 podrška bila zahtev, ceo projekat je pisan Electron-22-kompatibilno (CommonJS, bez ESM-only paketa).

## Ograničenja koja treba znati

- **Host-based štampači ne prijavljuju toner.** HP P1005 i slični fizički nemaju tu mogućnost — nijedan program to ne može pročitati. Zato postoji procena po broju strana.
- **Instalacija drajvera traži administratorska prava.** Nema tihe instalacije.
- **Bez code signing sertifikata** Windows SmartScreen prikazuje upozorenje pri prvoj instalaciji. Auto-update posle toga radi normalno.
- HP nema zvanični Windows 11 drajver za P1005. Aplikacija nudi obilazno rešenje (drajver za HP LaserJet 1020, isti ZjStream jezik) i jasno ga označava kao nezvanično.

## Struktura

```
src/
  main/                 glavni Electron proces
    printers/           detect.js, status, supplies (SNMP), jobs
    drivers/            catalog.js (baza modela), install.js (recepti)
    diagnostics/        provere i popravke
    print/              render.js — layout u mm -> HTML -> štampa
    util/exec.js        pokretanje komandi + PowerShell + elevacija
    store.js            podešavanja, brojači strana, istorija
    updater.js          auto-update sa loading ekranom
  preload/preload.js    bezbedan most (contextBridge)
  renderer/             UI (bez framework-a)
```

## Licenca

MIT
