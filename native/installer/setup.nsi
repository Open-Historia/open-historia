Unicode true
ManifestDPIAware true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 32

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!ifndef APP_NAME
  !define APP_NAME "Open Historia Native"
!endif
!ifndef REG_KEY
  !define REG_KEY "OpenHistoriaNative"
!endif
!define MARKER ".oh-native-install"
!define GAME "runtime\Open Historia.exe"
!define UPDATER "runtime\Open Historia Updater.exe"
!define UNINSTALL "Software\Microsoft\Windows\CurrentVersion\Uninstall\${REG_KEY}"

Name "${APP_NAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APP_NAME}"
BrandingText "${APP_NAME} ${VERSION}"
AutoCloseWindow true
ShowInstDetails nevershow

VIProductVersion "${VERSION}.0"
VIFileVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APP_NAME}"
VIAddVersionKey "CompanyName" "Open Historia"
VIAddVersionKey "FileDescription" "${APP_NAME} Setup"
VIAddVersionKey "LegalCopyright" "Open Historia contributors"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "OriginalFilename" "Open-Historia-Native-Setup.exe"

!define MUI_ICON "${ICON}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Var Mode
Var Relaunch
Var Previous
Var ProgramLinks
Var DesktopLinks

!macro Refuse TEXT
  MessageBox MB_OK|MB_ICONSTOP "${APP_NAME} could not be installed.$\r$\n$\r$\n${TEXT}" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend

Function TrimFolder
  loop:
    StrCpy $R9 $INSTDIR 1 -1
    ${If} $R9 == "\"
    ${OrIf} $R9 == "/"
      StrCpy $INSTDIR $INSTDIR -1
      Goto loop
    ${EndIf}
FunctionEnd

Function ClearLeftovers
  Exch $R0
  Push $R1
  Push $R2
  ${GetParent} "$INSTDIR" $R2
  FindFirst $R1 $R3 "$INSTDIR$R0*"
  again:
    ${If} $R3 != ""
      RMDir /r "$R2\$R3"
      FindNext $R1 $R3
      Goto again
    ${EndIf}
  FindClose $R1
  Pop $R2
  Pop $R1
  Pop $R0
FunctionEnd

Function .onInit
  StrCpy $Mode "install"
  StrCpy $Relaunch "1"
  StrCpy $Previous ""
  ${GetParameters} $R0
  ClearErrors
  ${GetOptions} $R0 "--update " $R1
  ${IfNot} ${Errors}
    StrCpy $Mode "update"
    StrCpy $INSTDIR $R1
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "--to " $R1
  ${IfNot} ${Errors}
    StrCpy $Mode "to"
    StrCpy $INSTDIR $R1
    SetSilent silent
  ${EndIf}
  ClearErrors
  ${GetOptions} $R0 "--no-relaunch" $R1
  ${IfNot} ${Errors}
    StrCpy $Relaunch "0"
  ${EndIf}
  ClearErrors
  Call TrimFolder
  !ifdef SHORTCUT_DIR
    StrCpy $ProgramLinks "${SHORTCUT_DIR}\programs"
    StrCpy $DesktopLinks "${SHORTCUT_DIR}\desktop"
  !else
    StrCpy $ProgramLinks "$SMPROGRAMS"
    StrCpy $DesktopLinks "$DESKTOP"
  !endif
FunctionEnd

Function .onInstFailed
  ${If} $Previous != ""
    RMDir /r "$INSTDIR"
    Rename "$Previous" "$INSTDIR"
    ${If} $Mode == "update"
    ${AndIf} $Relaunch == "1"
    ${AndIf} ${FileExists} "$INSTDIR\${GAME}"
      SetOutPath "$INSTDIR"
      Exec '"$INSTDIR\${GAME}"'
    ${EndIf}
  ${EndIf}
  SetErrorLevel 1
FunctionEnd

Section "Install"
  ${If} $Mode == "update"
    DetailPrint "Getting the update ready…"
  ${EndIf}
  ${If} ${FileExists} "$INSTDIR\*.*"
    ${IfNot} ${FileExists} "$INSTDIR\${MARKER}"
      ClearErrors
      RMDir "$INSTDIR"
      ${If} ${Errors}
        !insertmacro Refuse "The folder $INSTDIR already exists and was not made by this installer, so it was left alone."
      ${EndIf}
      ${If} $Mode == "update"
        !insertmacro Refuse "The folder $INSTDIR is not an installation of ${APP_NAME}, so it was left alone."
      ${EndIf}
    ${EndIf}
  ${ElseIf} $Mode == "update"
    !insertmacro Refuse "The folder $INSTDIR is not an installation of ${APP_NAME}, so it was left alone."
  ${EndIf}

  Push ".update-"
  Call ClearLeftovers
  Push ".previous-"
  Call ClearLeftovers

  ${If} ${FileExists} "$INSTDIR\*.*"
    DetailPrint "Waiting for the game to close…"
    System::Call "kernel32::GetCurrentProcessId() i .r8"
    StrCpy $R7 0
    waiting:
      ClearErrors
      Rename "$INSTDIR" "$INSTDIR.previous-$8"
      ${If} ${Errors}
        IntOp $R7 $R7 + 1
        ${If} $R7 < 60
          Sleep 500
          Goto waiting
        ${EndIf}
        StrCpy $R7 0
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "${APP_NAME} is still open. Close it, then press Retry." /SD IDCANCEL IDRETRY waiting
        SetErrorLevel 1
        Abort
      ${EndIf}
    StrCpy $Previous "$INSTDIR.previous-$8"
  ${EndIf}

  ${If} $Mode == "update"
    DetailPrint "Putting the new files in place…"
  ${Else}
    DetailPrint "Installing…"
  ${EndIf}
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${STAGE}\*.*"

  ${If} $Mode == "install"
    DetailPrint "Adding shortcuts…"
    CreateDirectory "$ProgramLinks"
    CreateShortcut "$ProgramLinks\${APP_NAME}.lnk" "$INSTDIR\${GAME}" "" "$INSTDIR\runtime\open-historia.ico" 0 SW_SHOWNORMAL "" "${APP_NAME}"
    CreateShortcut "$DesktopLinks\${APP_NAME}.lnk" "$INSTDIR\${GAME}" "" "$INSTDIR\runtime\open-historia.ico" 0 SW_SHOWNORMAL "" "${APP_NAME}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayName" "${APP_NAME}"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayIcon" "$INSTDIR\runtime\open-historia.ico"
    WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VERSION}"
    WriteRegStr HKCU "${UNINSTALL}" "Publisher" "Open Historia"
    WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
    WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\${UPDATER}" --uninstall "$INSTDIR"'
    WriteRegDWORD HKCU "${UNINSTALL}" "NoModify" 1
    WriteRegDWORD HKCU "${UNINSTALL}" "NoRepair" 1
  ${ElseIf} $Mode == "update"
    ClearErrors
    ReadRegStr $R1 HKCU "${UNINSTALL}" "DisplayName"
    ${IfNot} ${Errors}
      WriteRegStr HKCU "${UNINSTALL}" "UninstallString" '"$INSTDIR\${UPDATER}" --uninstall "$INSTDIR"'
      WriteRegStr HKCU "${UNINSTALL}" "InstallLocation" "$INSTDIR"
      WriteRegStr HKCU "${UNINSTALL}" "DisplayVersion" "${VERSION}"
    ${EndIf}
    ClearErrors
  ${EndIf}

  ${If} $Previous != ""
    RMDir /r "$Previous"
    StrCpy $Previous ""
  ${EndIf}

  ${If} $Mode == "install"
  ${OrIf} $Mode == "update"
    ${If} $Relaunch == "1"
      DetailPrint "Starting ${APP_NAME}…"
      SetOutPath "$INSTDIR"
      Exec '"$INSTDIR\${GAME}"'
    ${EndIf}
  ${EndIf}
SectionEnd
