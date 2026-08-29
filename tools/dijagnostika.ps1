<#
    PrintDoktor - samostalna dijagnostika stampaca
    ------------------------------------------------------------------
    Skuplja iste podatke kao aplikacija, ali BEZ instalacije.
    Ne trazi administratorska prava i nista ne menja na sistemu -
    samo cita i upisuje jedan .txt fajl na Radnu povrsinu.

    Pokretanje (Windows 7 -> 11), u PowerShell prozoru:
        powershell -ExecutionPolicy Bypass -File dijagnostika.ps1
#>

$ErrorActionPreference = 'SilentlyContinue'
$ProgressPreference    = 'SilentlyContinue'

$out = New-Object System.Text.StringBuilder
function W([string]$t = '') { [void]$out.AppendLine($t) }
function Line([char]$c = '=') { W (New-Object string @($c, 72)) }
function Sec([string]$t) { W ''; Line '='; W $t; Line '='; }
function Sub([string]$t) { W ''; W $t; W (New-Object string @('-', $t.Length)) }
function KV([string]$k, $v) {
    if ($null -eq $v -or "$v" -eq '') { $v = '-' }
    W ("  " + $k.PadRight(24) + " : " + $v)
}

# Get-CimInstance ne postoji na Win7/PS2 -> fallback na Get-WmiObject
$useCim = $null -ne (Get-Command Get-CimInstance -ErrorAction SilentlyContinue)
function WMI([string]$class) {
    if ($useCim) { Get-CimInstance $class } else { Get-WmiObject $class }
}

$statusMap = @{
  1='Ostalo'; 2='Nepoznato'; 3='Spreman'; 4='Stampa'; 5='Zagreva se';
  6='Zaustavljeno'; 7='NEDOSTUPAN (offline)'
}
$errMap = @{
  0=''; 1=''; 2=''; 3='';
  4='NEMA PAPIRA'; 5='FIOKA PRAZNA'; 6='NEMA TONERA'; 7='TONER POTROSEN';
  8='POKLOPAC OTVOREN'; 9='ZAGLAVLJEN PAPIR'; 10='IZLAZNA FIOKA PUNA';
  11='PROBLEM SA FIOKOM'; 12='ZAMENITI POTROSNI MATERIJAL';
  13='IZLAZNA FIOKA SKORO PUNA'; 14='MALO PAPIRA'; 15='MALO TONERA';
  16='NEMA MEMORIJE'; 17='NEDOSTAJE IZLAZNI DEO'
}
$cmMap = @{
  1='Uredjaj nije ispravno podesen';
  10='Code 10 - uredjaj ne moze da se pokrene (najcesce drajver)';
  12='Code 12 - nema dovoljno resursa';
  14='Code 14 - potreban restart racunara';
  18='Code 18 - drajveri se moraju reinstalirati';
  19='Code 19 - ostecen registry zapis';
  21='Code 21 - Windows uklanja uredjaj';
  22='Code 22 - uredjaj je onemogucen';
  28='Code 28 - DRAJVERI NISU INSTALIRANI';
  31='Code 31 - Windows ne moze da ucita drajver';
  43='Code 43 - Windows zaustavio uredjaj zbog greske';
  45='Code 45 - uredjaj trenutno nije povezan'
}

W 'PRINTDOKTOR - SAMOSTALNA DIJAGNOSTIKA'
Line '='
W ("Napravljen: " + (Get-Date).ToString('dd.MM.yyyy. HH:mm:ss'))
W 'Posalji ovaj fajl kada trazis pomoc.'

# ------------------------------------------------------------------ #
Sec '1. SISTEM'
$os = WMI Win32_OperatingSystem
$cs = WMI Win32_ComputerSystem
KV 'Windows'          $os.Caption
KV 'Verzija / build'  ($os.Version + ' (' + $os.BuildNumber + ')')
KV 'Arhitektura'      $os.OSArchitecture
KV 'Racunar'          $env:COMPUTERNAME
KV 'Korisnik'         $env:USERNAME
KV 'RAM'              ([math]::Round($cs.TotalPhysicalMemory / 1GB, 1).ToString() + ' GB')
KV 'PowerShell'       $PSVersionTable.PSVersion.ToString()

# ------------------------------------------------------------------ #
Sec '2. SERVIS ZA STAMPU (SPOOLER)'
$sp = Get-Service -Name Spooler
if ($sp) {
    KV 'Stanje'    $sp.Status
    KV 'Pokretanje' $sp.StartType
    if ($sp.Status -ne 'Running') { W '  >>> SPOOLER NE RADI - nista se nece odstampati <<<' }
} else {
    W '  >>> SPOOLER NIJE PRONADJEN <<<'
}

$spoolDir = Join-Path $env:SystemRoot 'System32\spool\PRINTERS'
$stuck = Get-ChildItem $spoolDir -File
if ($stuck) {
    KV 'Zaostali fajlovi' ($stuck.Count.ToString() + ' u spool folderu (mogu blokirati stampu)')
} else {
    KV 'Zaostali fajlovi' 'nema'
}

# ------------------------------------------------------------------ #
$printers = @(WMI Win32_Printer)
Sec ('3. STAMPACI (' + $printers.Count + ')')

foreach ($p in $printers) {
    $virt = ($p.Name + ' ' + $p.DriverName + ' ' + $p.PortName) -match 'PDF|XPS|OneNote|Fax|PORTPROMPT'
    Sub ($p.Name)
    KV 'Vrsta'         $(if ($virt) { 'VIRTUELNI (pravi PDF fajl)' } else { 'fizicki' })
    KV 'Stanje'        $statusMap[[int]$p.PrinterStatus]
    $es = $errMap[[int]$p.DetectedErrorState]
    if ($es) { KV 'GRESKA UREDJAJA' $es }
    KV 'Port'          $p.PortName
    KV 'Drajver'       $p.DriverName
    KV 'Lokacija'      $p.Location
    KV 'Podrazumevani' $(if ($p.Default) { 'DA' } else { 'ne' })
    KV 'Offline'       $(if ($p.WorkOffline) { 'DA <<<' } else { 'ne' })
    KV 'Pauziran'      $(if (([int]$p.PrinterState -band 1) -eq 1) { 'DA <<<' } else { 'ne' })
    KV 'Mrezni'        $(if ($p.Network) { 'da' } else { 'ne' })
    KV 'Deljeni'       $(if ($p.Shared) { 'da' } else { 'ne' })
    KV 'WMI status'    ([string]$p.PrinterStatus + ' / ext ' + [string]$p.ExtendedPrinterStatus + ' / err ' + [string]$p.DetectedErrorState)

    # fe80 = IPv6 link-local -> cest uzrok "stampac nije prepoznat"
    if (($p.PortName + ' ' + $p.Location) -match 'fe80') {
        W '  >>> PAZNJA: stampac koristi privremenu fe80:: adresu.'
        W '      Ona nije stalna - dodaj stampac preko IPv4 adrese (192.168.x.x). <<<'
    }
}

# ------------------------------------------------------------------ #
Sec '4. RED ZA STAMPU'
$jobs = @(WMI Win32_PrintJob)
if ($jobs.Count -eq 0) {
    W '  (prazan)'
} else {
    foreach ($j in $jobs) {
        W ('  - ' + $j.Document)
        KV '    Stampac'  (($j.Name -split ',')[0])
        KV '    Stanje'   $j.JobStatus
        KV '    Strana'   ([string]$j.PagesPrinted + ' / ' + [string]$j.TotalPages)
        KV '    Poslato'  $j.TimeSubmitted
    }
}

# ------------------------------------------------------------------ #
Sec '5. USB UREDJAJI'
$usb = @(WMI Win32_PnPEntity | Where-Object {
    $_.PNPDeviceID -like 'USB*' -or $_.PNPClass -eq 'Printer' -or
    $_.PNPClass -eq 'USBPrint' -or $_.Service -eq 'usbprint'
})

$printerLike = @($usb | Where-Object {
    $_.Name -match 'print|laserjet|deskjet|officejet|pixma|epson|canon|brother|samsung|lexmark|hewlett' -or
    $_.PNPClass -eq 'Printer' -or $_.PNPClass -eq 'USBPrint' -or $_.Service -eq 'usbprint'
})

Sub ('Uredjaji koji lice na stampac (' + $printerLike.Count + ')')
if ($printerLike.Count -eq 0) { W '  (nema - stampac nije povezan preko USB-a ili ga Windows ne vidi)' }
foreach ($d in $printerLike) {
    W ('  - ' + $d.Name)
    KV '    DeviceID'  $d.PNPDeviceID
    KV '    Klasa'     $d.PNPClass
    KV '    Servis'    $d.Service
    $cme = [int]$d.ConfigManagerErrorCode
    if ($cme -ne 0) { KV '    GRESKA' ($cme.ToString() + ' - ' + $cmMap[$cme]) }
}

# Uredjaji sa problemom - potpis loseg kabla / produzetka
$problem = @($usb | Where-Object {
    [int]$_.ConfigManagerErrorCode -ne 0 -or
    $_.Name -match 'Unknown USB Device|Descriptor Request Failed|Set Address Failed|Port Reset Failed'
})
Sub ('Uredjaji sa problemom (' + $problem.Count + ')')
if ($problem.Count -eq 0) { W '  (nema)' }
foreach ($d in $problem) {
    $cme = [int]$d.ConfigManagerErrorCode
    W ('  ! ' + $d.Name)
    KV '    Kod'      ($cme.ToString() + ' - ' + $cmMap[$cme])
    KV '    DeviceID' $d.PNPDeviceID
    if ($d.Name -match 'Unknown USB Device|Descriptor Request Failed') {
        W '    >>> Windows ne uspeva da procita ko je uredjaj.'
        W '        To je potpis losee veze: predugacak kabl, produzetak ili slab hab.'
        W '        USB 2.0 dozvoljava najvise 5 metara po kablu. <<<'
    }
}

# Habovi - aktivni produzetak se prijavljuje kao hab
$hubs = @(WMI Win32_USBHub | Where-Object { $_.Name -match 'hub' })
Sub ('USB habovi (' + $hubs.Count + ')')
foreach ($h in $hubs) {
    $ext = if ($h.DeviceID -match 'ROOT_HUB') { '[na maticnoj ploci]' } else { '[SPOLJNI - hab ili aktivni produzetak]' }
    W ('  - ' + $h.Name + '  ' + $ext)
}

# ------------------------------------------------------------------ #
Sec '6. PORTOVI ZA STAMPU'
$ports = @()
foreach ($root in @(
    'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Monitors\USB Monitor\Ports',
    'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Monitors\Standard TCP/IP Port\Ports',
    'HKLM:\SYSTEM\CurrentControlSet\Control\Print\Monitors\WSD Port\Ports')) {
    if (Test-Path $root) {
        Get-ChildItem $root | ForEach-Object { $ports += $_.PSChildName }
    }
}
if ($ports.Count -eq 0) { W '  (nije procitano)' }
foreach ($pt in $ports) { W ('  - ' + $pt) }

# ------------------------------------------------------------------ #
$drivers = @(WMI Win32_PrinterDriver)
Sec ('7. INSTALIRANI DRAJVERI (' + $drivers.Count + ')')
foreach ($d in $drivers) {
    W ('  - ' + (($d.Name -split ',')[0]) + '   [' + $d.InfName + ']')
}

# ------------------------------------------------------------------ #
Sec '8. POSLEDNJE GRESKE IZ WINDOWS LOGA'
Sub 'Servis za stampu (PrintService)'
$evt = Get-WinEvent -FilterHashtable @{LogName='Microsoft-Windows-PrintService/Admin'} -MaxEvents 15
if (-not $evt) { W '  (nema zapisa ili je log iskljucen)' }
foreach ($e in $evt) {
    W ('  [' + $e.TimeCreated.ToString('dd.MM HH:mm') + '] Id=' + $e.Id)
    W ('      ' + ($e.Message -replace "`r`n", ' ' -replace '\s+', ' '))
}

Sub 'USB / sistemske greske'
$sys = Get-WinEvent -FilterHashtable @{LogName='System'; Level=1,2} -MaxEvents 40 |
       Where-Object { $_.Message -match 'USB|print|stampa|device' } |
       Select-Object -First 12
if (-not $sys) { W '  (nema)' }
foreach ($e in $sys) {
    W ('  [' + $e.TimeCreated.ToString('dd.MM HH:mm') + '] ' + $e.ProviderName)
    W ('      ' + ($e.Message -replace "`r`n", ' ' -replace '\s+', ' '))
}

# ------------------------------------------------------------------ #
Sec '9. INSTALACIJE PRINTDOKTOR-a'
foreach ($k in @(
    'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ce71f4f7-6f3b-5a28-9e76-5777af954e24',
    'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\ce71f4f7-6f3b-5a28-9e76-5777af954e24')) {
    if (Test-Path $k) {
        $r = Get-ItemProperty $k
        W ('  Nadjen zapis: ' + $k)
        KV '    Verzija'     $r.DisplayVersion
        KV '    Putanja'     $r.InstallLocation
        KV '    Uninstaller' $r.UninstallString
        $uexe = ($r.UninstallString -replace '"', '') -split ' ' | Select-Object -First 1
        if ($uexe -and -not (Test-Path $uexe)) {
            W '    >>> UNINSTALLER NE POSTOJI NA TOJ PUTANJI.'
            W '        Ovo je uzrok greske "Failed to run uninstaller". <<<'
        }
    }
}
$appDir = Join-Path $env:LOCALAPPDATA 'Programs\PrintDoktor'
KV 'Folder aplikacije' $(if (Test-Path $appDir) { $appDir } else { 'ne postoji' })

$logFile = Join-Path $env:APPDATA 'PrintDoktor\logs\main.log'
if (Test-Path $logFile) {
    Sub 'Kraj log fajla aplikacije'
    Get-Content $logFile -Tail 30 | ForEach-Object { W ('  ' + $_) }
}

# ------------------------------------------------------------------ #
W ''
Line '='
W 'KRAJ IZVESTAJA'

$name = 'PrintDoktor-izvestaj-' + (Get-Date).ToString('yyyyMMdd-HHmm') + '.txt'
$path = Join-Path ([Environment]::GetFolderPath('Desktop')) $name
$out.ToString() | Out-File -FilePath $path -Encoding utf8

Write-Host ''
Write-Host '  Izvestaj je sacuvan na Radnu povrsinu:' -ForegroundColor Green
Write-Host ("  " + $path) -ForegroundColor White
Write-Host ''
Write-Host '  Posalji taj fajl.' -ForegroundColor Gray
Write-Host ''
