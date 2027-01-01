!define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
!define D13_MENU "Software\Classes\Directory\shell\Z3Rulebook"
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${D13_MENU}" "" "Z3 Rulebook으로 열기"
  WriteRegStr HKCU "${D13_MENU}" "Icon" '"$INSTDIR\rulegraph-preview.exe",0'
  WriteRegStr HKCU "${D13_MENU}\command" "" '"$INSTDIR\rulegraph-preview.exe" --open-folder "%1"'
!macroend
!macro NSIS_HOOK_PREUNINSTALL
  ReadRegStr $0 HKCU "${D13_MENU}\command" ""
  StrCmp $0 '"$INSTDIR\rulegraph-preview.exe" --open-folder "%1"' 0 +2
  DeleteRegKey HKCU "${D13_MENU}"
!macroend
