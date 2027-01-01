; Open Historia: the Windows installer's privacy page © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE).
;
; SignPath Foundation, which signs the Windows build, requires software that
; sends anything to systems the player did not choose to say so in a privacy
; policy, show that policy during installation, and offer installation options
; that switch those functions off (docs/code-signing.md). This page does all
; three: it names what the app contacts on its own, links the privacy policy,
; and has a box for each thing a player can do without.
;
; The answers go to install-options.json in the selected user or machine scope
; (electron/installOptions.cjs reads it). A silent install (the app updating
; itself) shows no page and leaves the file as the player last set it.
; electron-builder includes this file through nsis.include's default
; (build/installer.nsh) for every Windows installer it makes.

!include nsDialogs.nsh
!include LogicLib.nsh

; The signed beta's file properties say Open Historia. In the wizard (including
; the removal wizard) use the name on the shortcut. The ProductName version
; resource comes from the signing configuration, separately from this label.
!if "${PRODUCT_FILENAME}" == "Open Historia Beta"
  !define /redef PRODUCT_NAME "${PRODUCT_FILENAME}"

  ; The default check shells out to PowerShell or tasklist. A failed filter can
  ; mistake setup itself for the game. A folder prefix can also match another
  ; installation. Check the actual executable before replacing or removing it.
  ; Never stop a player's session on their behalf.
  !macro customCheckAppRunning
    Push $0
    Push $1
    StrCpy $1 0
    ${Do}
      IfFileExists "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 ohBetaClear
      ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $0
      ${nsProcess::Unload}
      StrCmp $0 603 ohBetaClear ; no process of this name

      ; A running copy with the same name elsewhere is fine. OPEN_EXISTING
      ; with all sharing allowed only asks whether the file here is writable.
      ; It neither creates nor writes the file. Close the handle immediately.
      System::Call 'kernel32::CreateFileW(w "$INSTDIR\${APP_EXECUTABLE_FILENAME}", i 0x40000000, i 7, p 0, i 3, i 0x80, p 0) p .r0'
      ${If} $0 != -1
        System::Call 'kernel32::CloseHandle(p r0)'
        ${ExitDo}
      ${EndIf}

      ; Give a closing app time to exit. A silent upgrade cannot ask the
      ; player to save, so leave a running copy untouched and fail the update.
      ${If} $1 < 20
        IntOp $1 $1 + 1
        Sleep 250
      ${Else}
        MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY ohBetaRetry
        SetErrorLevel 1
        Quit
        ohBetaRetry:
      ${EndIf}
    ${Loop}
    ohBetaClear:
    Pop $1
    Pop $0
  !macroend
!endif

  ; Match the name Electron uses for its data. The stable app's is named
  ; after package.json's "name"; the beta and the multiplayer build set their own
  ; name (electron/main.cjs, app.setName), which is their program's name. Use
  ; the executable name here regardless of the product name for signing or
  ; the text displayed in the installer.
  !ifndef OH_DATA_DIR
  !if "${PRODUCT_FILENAME}" == "Open Historia"
    !define OH_DATA_DIR "$APPDATA\open-historia"
  !else
    !define OH_DATA_DIR "$APPDATA\${PRODUCT_FILENAME}"
  !endif
  !endif

; Inserted among the installer's pages (assistedInstaller.nsh), after MUI2 is in
; and before the install section that reads these variables.
!macro customPageAfterChangeDir
  Var OHPrivacyDialog
  Var OHCountBox
  Var OHUpdateBox
  Var OHDiscordBox
  Var OHCount
  Var OHUpdate
  Var OHDiscord
  Var OHPrivacyShown
  Var OHPrivacyScope

  !ifndef StrContains
    !include StrContains.nsh
  !endif

  ; Use the same scope as customInstall. For an all-users installation this
  ; resolves to ProgramData, which supplies the defaults for new profiles.
  ; The installer writes one compact line. Only restore explicit opt-outs.
  Function OHPrivacyDefaults
    StrCpy $OHPrivacyScope $installMode
    StrCpy $OHUpdate "true"
    StrCpy $OHCount "true"
    StrCpy $OHDiscord "true"
    ClearErrors
    FileOpen $0 "${OH_DATA_DIR}\install-options.json" r
    ${IfNot} ${Errors}
      FileRead $0 $1
      FileClose $0
      ${StrContains} $0 '"checkUpdates":false' $1
      ${If} $0 != ""
        StrCpy $OHUpdate "false"
      ${EndIf}
      ${StrContains} $0 '"countInstall":false' $1
      ${If} $0 != ""
        StrCpy $OHCount "false"
      ${EndIf}
      ${StrContains} $0 '"discordLaunch":false' $1
      ${If} $0 != ""
        StrCpy $OHDiscord "false"
      ${EndIf}
    ${EndIf}
    ClearErrors
  FunctionEnd

  Function OHPrivacyPageCreate
    !insertmacro MUI_HEADER_TEXT "Privacy" "What the game contacts on its own, and what you can turn off."
    nsDialogs::Create 1018
    Pop $OHPrivacyDialog
    ${If} $OHPrivacyDialog == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 52u "Your games, scenarios and settings stay on this computer. Your AI key and the game's prompts go only to the AI provider you choose. On its own, the game downloads the world map, contacts the community hub when you open it, and does the things below. Visit counting is off unless you agree to it inside the game."
    Pop $0

    ${If} $OHPrivacyScope != $installMode
      Call OHPrivacyDefaults
    ${EndIf}

    ; The longer consent labels wrap in the standard Windows dialog font.
    ; Reserve two lines for each and keep the link clear of both boxes.
    ${NSD_CreateCheckbox} 0 54u 100% 14u "Check GitHub for updates when the game opens"
    Pop $OHUpdateBox
    ${NSD_Check} $OHUpdateBox
    ${If} $OHUpdate == "false"
      ${NSD_Uncheck} $OHUpdateBox
    ${EndIf}

    ${NSD_CreateCheckbox} 0 70u 100% 21u "Count this install (one download of a small file from GitHub; nothing about you is sent)"
    Pop $OHCountBox
    ${NSD_Check} $OHCountBox
    ${If} $OHCount == "false"
      ${NSD_Uncheck} $OHCountBox
    ${EndIf}

    ${NSD_CreateCheckbox} 0 93u 100% 21u "Let Discord open the game from a friend's invitation (adds a link handler to Windows)"
    Pop $OHDiscordBox
    ${NSD_Check} $OHDiscordBox
    ${If} $OHDiscord == "false"
      ${NSD_Uncheck} $OHDiscordBox
    ${EndIf}

    ${NSD_CreateLink} 0 118u 100% 14u "Read the privacy policy: https://openhistoria.com/privacy/"
    Pop $0
    ${NSD_OnClick} $0 OHOpenPrivacyPolicy

    GetFunctionAddress $0 OHRememberPrivacy
    nsDialogs::OnBack $0
    nsDialogs::Show
  FunctionEnd

  Function OHOpenPrivacyPolicy
    ExecShell "open" "https://openhistoria.com/privacy/"
  FunctionEnd

  Function OHPrivacyPageLeave
    StrCpy $OHPrivacyShown "1"
    Call OHRememberPrivacy
  FunctionEnd

  Function OHRememberPrivacy
    ${NSD_GetState} $OHUpdateBox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $OHUpdate "true"
    ${Else}
      StrCpy $OHUpdate "false"
    ${EndIf}
    ${NSD_GetState} $OHCountBox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $OHCount "true"
    ${Else}
      StrCpy $OHCount "false"
    ${EndIf}
    ${NSD_GetState} $OHDiscordBox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $OHDiscord "true"
    ${Else}
      StrCpy $OHDiscord "false"
    ${EndIf}
  FunctionEnd

  Page custom OHPrivacyPageCreate OHPrivacyPageLeave
!macroend

!macro customInstall
  ${If} $OHPrivacyShown == "1"
    CreateDirectory "${OH_DATA_DIR}"
    FileOpen $0 "${OH_DATA_DIR}\install-options.json" w
    FileWrite $0 '{"checkUpdates":$OHUpdate,"countInstall":$OHCount,"discordLaunch":$OHDiscord}$\r$\n'
    FileClose $0
  ${EndIf}
!macroend
