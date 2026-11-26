; Dodatna podesavanja NSIS instalacije za PrintDoktor

; Pre instalacije/azuriranja ugasi PrintDoktor ako jos radi (npr. jos se gasi
; posle "Instaliraj sada" ili je ostao u pozadini). Bez ovoga instalater javi
; "aplikacija je pokrenuta" i azuriranje padne.
!macro customCheckAppRunning
  nsExec::Exec 'taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}"'
  Pop $0
  Sleep 1000
!macroend
!macro customInstall
  ; Registracija "Otvori pomocu PrintDoktor" za slike (HKCU - ne treba admin)
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "PrintDoktor"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegKey HKCU "Software\Classes\PrintDoktor.Image"
!macroend
