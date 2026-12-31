; PulseControl NSIS custom hooks
; Autostart scheduled task ("PulseControlAutostart") is cleanly created/repaired
; by PulseControl.exe on first run via autostart.ensureAutostart() (runAfterFinish: true),
; avoiding temporary .ps1 script drops or hidden PowerShell execution during installation.

!macro customInstall
  ; No temporary scripts or PowerShell execution needed here.
  ; PulseControl registers its elevated autostart task natively on first launch.
!macroend

!macro customUnInstall
  Push $0
  nsExec::ExecToLog 'taskkill /F /IM PulseControl.exe'
  Pop $0
  Push $0
  nsExec::ExecToLog '"$SYSDIR\schtasks.exe" /Delete /TN "PulseControlAutostart" /F'
  Pop $0
!macroend
