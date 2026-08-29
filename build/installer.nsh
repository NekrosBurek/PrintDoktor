; Dodatna podesavanja NSIS instalacije za PrintDoktor
!macro customInstall
  ; Registracija "Otvori pomocu PrintDoktor" za slike (HKCU - ne treba admin)
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "PrintDoktor"
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegKey HKCU "Software\Classes\PrintDoktor.Image"
!macroend
