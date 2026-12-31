!include "FileFunc.nsh"
; Havi Hub - additions to electron-builder's installer (build/installer.nsh).
; The installer's ID (nsis.guid in package.json) is the one earlier versions
; were installed with, so an update finds and replaces them.

; The installer lets the person choose the folder (an update goes where the
; last one went, without asking). electron-builder would then name the folder
; after the product, "Havi Hub"; every folder of Havi Hub is "havihub", as with
; the one-click installer before: Programs\havihub, or <chosen folder>\havihub.
!ifdef APP_FILENAME
  !undef APP_FILENAME
!endif
!define APP_FILENAME "havihub"

; What the program puts in its folder. Removing it, in an update or an
; uninstall, takes away these by their names; a folder with anything else in it
; (the profiles, when the data folder is the same one) is never deleted whole.
; dxil.dll, libEGL.dll and libGLESv2.dll come with other versions of Electron.
!macro havihubProgramFiles DO
  !insertmacro ${DO} "${APP_EXECUTABLE_FILENAME}"
  !insertmacro ${DO} "${UNINSTALL_FILENAME}"
  !insertmacro ${DO} "uninstallerIcon.ico"
  !insertmacro ${DO} "Havi Hub_wer.dll"
  !insertmacro ${DO} "LICENSE.electron.txt"
  !insertmacro ${DO} "LICENSES.chromium.html"
  !insertmacro ${DO} "chrome_100_percent.pak"
  !insertmacro ${DO} "chrome_200_percent.pak"
  !insertmacro ${DO} "d3dcompiler_47.dll"
  !insertmacro ${DO} "dxcompiler.dll"
  !insertmacro ${DO} "dxil.dll"
  !insertmacro ${DO} "ffmpeg.dll"
  !insertmacro ${DO} "icudtl.dat"
  !insertmacro ${DO} "libEGL.dll"
  !insertmacro ${DO} "libGLESv2.dll"
  !insertmacro ${DO} "resources.pak"
  !insertmacro ${DO} "snapshot_blob.bin"
  !insertmacro ${DO} "v8_context_snapshot.bin"
  !insertmacro ${DO} "vk_swiftshader.dll"
  !insertmacro ${DO} "vk_swiftshader_icd.json"
  !insertmacro ${DO} "vulkan-1.dll"
!macroend
!macro havihubProgramFolders DO
  !insertmacro ${DO} "locales"
  !insertmacro ${DO} "resources"
!macroend

!macro havihubIsThis NAME
  ${if} $R2 == "${NAME}"
    StrCpy $R4 "1"
  ${endIf}
!macroend
!macro havihubDeleteFile NAME
  Delete "$R5\${NAME}"
!macroend
!macro havihubDeleteFolder NAME
  RMDir /r "$R5\${NAME}"
!macroend

; What is in the folder $R5: $R3 is "" (nothing), "program" (only the program)
; or "others" (something else, or a folder that can't be listed)
!macro havihubLookInside
  StrCpy $R3 ""
  FindFirst $R1 $R2 "$R5\*.*"
  ${if} $R1 == ""
  ${andIf} ${FileExists} "$R5"
    StrCpy $R3 "others"
  ${endIf}
  ${doWhile} $R2 != ""
    ${if} $R2 != "."
    ${andIf} $R2 != ".."
      StrCpy $R4 ""
      !insertmacro havihubProgramFiles havihubIsThis
      !insertmacro havihubProgramFolders havihubIsThis
      ${if} $R4 == ""
        StrCpy $R3 "others"
        ${break}
      ${endIf}
      StrCpy $R3 "program"
    ${endIf}
    FindNext $R1 $R2
  ${loop}
  FindClose $R1
  ClearErrors
!macroend

; The program out of the folder $R5, with everything else left as it is
!macro havihubRemoveProgram
  !insertmacro havihubProgramFiles havihubDeleteFile
  !insertmacro havihubProgramFolders havihubDeleteFolder
  RMDir "$R5"
  ClearErrors
!macroend

; The program goes in a folder of its own: where there is something else and
; no Havi Hub (the data folder chosen by mistake, D:\Juegos), one inside it.
!macro havihubOwnFolder
  ${do}
    ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ${orIf} ${FileExists} "$INSTDIR\resources\havihub-windows.exe"
      ${break}
    ${endIf}
    StrCpy $R5 "$INSTDIR"
    !insertmacro havihubLookInside
    ${if} $R3 != "others"
      ${break}
    ${endIf}
    ${StrContains} $R4 "${APP_FILENAME}" "$INSTDIR"
    ${if} $R4 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${else}
      StrCpy $INSTDIR "$INSTDIR\programa"
    ${endIf}
  ${loop}
!macroend

; The uninstaller of an earlier version deletes its folder whole. When the last
; install's folder has something else in it, that uninstaller is not run: the
; program is taken out of it here.
!macro havihubKeepOthers
  ReadRegStr $R5 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${if} $R5 != ""
    !insertmacro havihubLookInside
    ${if} $R3 == "others"
      !insertmacro havihubRemoveProgram
      DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY}" UninstallString
      !ifdef UNINSTALL_REGISTRY_KEY_2
        DeleteRegValue SHELL_CONTEXT "${UNINSTALL_REGISTRY_KEY_2}" UninstallString
      !endif
    ${endIf}
  ${endIf}
!macroend

; electron-builder's own check for an open copy, and then, right before the old
; version is removed (a silent install goes through here too), the folders
!include "getProcessInfo.nsh"
Var pid
!macro customCheckAppRunning
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
  !ifndef BUILD_UNINSTALLER
    !insertmacro havihubOwnFolder
    StrCpy $appExe "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    !insertmacro havihubKeepOthers
  !endif
!macroend

; The files go as electron-builder removes them (in an update, all or nothing),
; but only when there is nothing else in the folder
!macro customRemoveFiles
  StrCpy $R5 "$INSTDIR"
  !insertmacro havihubLookInside
  ${if} $R3 == "program"
    ${if} ${isUpdated}
      CreateDirectory "$PLUGINSDIR\old-install"
      Push ""
      Call un.atomicRMDir
      Pop $R0
      ${if} $R0 != 0
        DetailPrint "File is busy, aborting: $R0"
        Push ""
        Call un.restoreFiles
        Pop $R0
        Abort `Can't rename "$INSTDIR" to "$PLUGINSDIR\old-install".`
      ${endIf}
    ${endIf}
    SetOutPath $TEMP
    RMDir /r $INSTDIR
  ${else}
    SetOutPath $TEMP
    !insertmacro havihubRemoveProgram
  ${endIf}
!macroend

; For this user only, as always: no administrator rights needed (there is no
; helper to ask for them, nsis.packElevateHelper), so no page asking who
; Havi Hub is installed for.
!macro customInstallMode
  StrCpy $isForceCurrentInstall "1"
!macroend

!ifndef BUILD_UNINSTALLER
  Var havihubOldDir
!endif

; A copy installed under the old name is still being updated into
; Programs\havi-hub (the folder the last install was recorded in). The folder is
; Programs\havihub. The old copy is removed from the old folder as in any
; update; what is left of that folder is deleted once the new files are in
; place (customInstall). Only a folder with Havi Hub in it is taken for that.
!macro havihubOldFolder
  ${GetFileName} "$INSTDIR" $R1
  ${if} $R1 == "havi-hub"
  ${andIf} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    StrCpy $havihubOldDir "$INSTDIR"
    ${GetParent} "$INSTDIR" $R2
    StrCpy $INSTDIR "$R2\havihub"
  ${endIf}
!macroend

; ---------------------------------------------------------------- the pages
; Welcome → licence → what to know before installing → folder → summary →
; progress → end. The texts are below, in English (1033), Spanish (3082) and Portuguese (1046), as
; electron-builder's own.
;
; The first page must be one that is shown: with Back, a page that skips itself
; (electron-builder's "who is it for", see customInstallMode) goes on to the
; one before it, and with none before it the installer closed.
LangString havihubWelcomeTitle 1033 "Welcome to Havi Hub"
LangString havihubWelcomeTitle 3082 "Te damos la bienvenida a Havi Hub"
LangString havihubWelcomeTitle 1046 "Boas-vindas ao Havi Hub"
LangString havihubWelcomeText 1033 "This wizard will install Havi Hub ${VERSION} on your computer.$\r$\n$\r$\nHavi Hub is a free and open-source launcher for Minecraft Java Edition: mods and modpacks from CurseForge and Modrinth, servers, skins and a profile for each way of playing, all in one place.$\r$\n$\r$\nIf you already had it, it is updated, and your profiles and worlds stay as they are.$\r$\n$\r$\nClick Next to continue."
LangString havihubWelcomeText 3082 "Este asistente instalará Havi Hub ${VERSION} en tu equipo.$\r$\n$\r$\nHavi Hub es un launcher gratis y de código abierto para Minecraft Java Edition: mods y modpacks de CurseForge y Modrinth, servidores, skins y un perfil para cada forma de jugar, todo en un solo lugar.$\r$\n$\r$\nSi ya lo tenías, se actualiza, y tus perfiles y mundos quedan como están.$\r$\n$\r$\nPresiona Siguiente para continuar."
LangString havihubWelcomeText 1046 "Este assistente vai instalar o Havi Hub ${VERSION} no seu computador.$\r$\n$\r$\nO Havi Hub é um launcher grátis e de código aberto para Minecraft Java Edition: mods e modpacks do CurseForge e do Modrinth, servidores, skins e um perfil para cada jeito de jogar, tudo em um só lugar.$\r$\n$\r$\nSe você já tinha, ele é atualizado, e seus perfis e mundos ficam como estão.$\r$\n$\r$\nClique em Próximo para continuar."
LangString havihubLicenseTitle 1033 "License"
LangString havihubLicenseTitle 3082 "Licencia"
LangString havihubLicenseTitle 1046 "Licença"
LangString havihubLicenseSub 1033 "Havi Hub is free software, under the GNU GPL 3.0."
LangString havihubLicenseSub 3082 "Havi Hub es software libre, con la licencia GNU GPL 3.0."
LangString havihubLicenseSub 1046 "O Havi Hub é software livre, com a licença GNU GPL 3.0."
LangString havihubLicenseTop 1033 "Press Page Down to see the rest of the license."
LangString havihubLicenseTop 3082 "Presiona Avanzar página para ver el resto de la licencia (en inglés)."
LangString havihubLicenseTop 1046 "Aperte Page Down para ver o resto da licença (em inglês)."
LangString havihubLicenseBottom 1033 "You may use, share and change Havi Hub. The license only asks for something when you share it: to keep it free, with its source code."
LangString havihubLicenseBottom 3082 "Puedes usar, compartir y modificar Havi Hub. La licencia solo pide algo si lo compartes: que siga siendo libre, con su código."
LangString havihubLicenseBottom 1046 "Você pode usar, compartilhar e modificar o Havi Hub. A licença só pede algo se você compartilhar: que ele continue livre, com o código."
LangString havihubInfoTitle 1033 "Before you install"
LangString havihubInfoTitle 3082 "Antes de instalar"
LangString havihubInfoTitle 1046 "Antes de instalar"
LangString havihubInfoSub 1033 "What is installed, what you need and where your things are kept."
LangString havihubInfoSub 3082 "Qué se instala, qué necesitas y dónde se guardan tus cosas."
LangString havihubInfoSub 1046 "O que é instalado, o que você precisa e onde ficam suas coisas."
LangString havihubInfoTop 1033 "Please read this before you continue."
LangString havihubInfoTop 3082 "Lee esto antes de continuar."
LangString havihubInfoTop 1046 "Leia isto antes de continuar."
LangString havihubInfoBottom 1033 "When you are ready, click Next to choose the folder."
LangString havihubInfoBottom 3082 "Cuando termines, presiona Siguiente para elegir la carpeta."
LangString havihubInfoBottom 1046 "Quando terminar, clique em Próximo para escolher a pasta."
LangString havihubReadyTitle 1033 "Ready to install"
LangString havihubReadyTitle 3082 "Todo listo para instalar"
LangString havihubReadyTitle 1046 "Tudo pronto para instalar"
LangString havihubReadySub 1033 "Check that everything is as you want it."
LangString havihubReadySub 3082 "Revisa que todo esté como quieres."
LangString havihubReadySub 1046 "Veja se está tudo como você quer."
LangString havihubReadyFolder 1033 "Havi Hub ${VERSION} will be installed in:"
LangString havihubReadyFolder 3082 "Havi Hub ${VERSION} se instalará en:"
LangString havihubReadyFolder 1046 "O Havi Hub ${VERSION} vai ser instalado em:"
LangString havihubReadyLinks 1033 "Shortcuts"
LangString havihubReadyLinks 3082 "Accesos directos"
LangString havihubReadyLinks 1046 "Atalhos"
LangString havihubReadyDesktop 1033 "Create a shortcut on the &desktop"
LangString havihubReadyDesktop 3082 "Crear un acceso directo en el &escritorio"
LangString havihubReadyDesktop 1046 "Criar um atalho na área de &trabalho"
LangString havihubReadyMenu 1033 "Create a shortcut in the Start &menu"
LangString havihubReadyMenu 3082 "Crear un acceso directo en el &menú Inicio"
LangString havihubReadyMenu 1046 "Criar um atalho no &menu Iniciar"
LangString havihubReadyGo 1033 "Click Install to begin, or Back to change something."
LangString havihubReadyGo 3082 "Presiona Instalar para empezar, o Atrás para cambiar algo."
LangString havihubReadyGo 1046 "Clique em Instalar para começar, ou em Voltar para mudar algo."
LangString havihubReadyNo 1033 "Windows doesn't let you write in this folder. Click Back and choose another one, such as one inside your user folder."
LangString havihubReadyNo 3082 "Windows no te deja escribir en esta carpeta. Presiona Atrás y elige otra, por ejemplo una dentro de tu carpeta de usuario."
LangString havihubReadyNo 1046 "O Windows não deixa você gravar nesta pasta. Clique em Voltar e escolha outra, por exemplo uma dentro da sua pasta de usuário."
LangString havihubFinishTitle 1033 "Havi Hub is installed"
LangString havihubFinishTitle 3082 "Havi Hub quedó instalado"
LangString havihubFinishTitle 1046 "O Havi Hub foi instalado"
LangString havihubFinishText 1033 "The first time you open it, Havi Hub downloads its game engine. Then sign in with your Microsoft account, choose a modpack or create a profile, and play.$\r$\n$\r$\nClick Finish to close this wizard."
LangString havihubFinishText 3082 "La primera vez que lo abras, Havi Hub descarga su motor de juego. Después inicia sesión con tu cuenta de Microsoft, elige un modpack o crea un perfil, y a jugar.$\r$\n$\r$\nPresiona Terminar para cerrar este asistente."
LangString havihubFinishText 1046 "Na primeira vez que você abrir, o Havi Hub baixa o motor de jogo. Depois entre com sua conta da Microsoft, escolha um modpack ou crie um perfil, e é só jogar.$\r$\n$\r$\nClique em Concluir para fechar este assistente."
LangString havihubFinishLink 1033 "Havi Hub's website"
LangString havihubFinishLink 3082 "Página web de Havi Hub"
LangString havihubFinishLink 1046 "Site do Havi Hub"
LangString havihubUnText 1033 "Havi Hub will be removed from this folder, with the game engine it downloaded. Your profiles, worlds, accounts and settings stay in %APPDATA%\havihub: if you install it again, they will be there."
LangString havihubUnText 3082 "Se quitará Havi Hub de esta carpeta, junto con el motor de juego que descargó. Tus perfiles, mundos, cuentas y ajustes se quedan en %APPDATA%\havihub: si lo vuelves a instalar, ahí estarán."
LangString havihubUnText 1046 "O Havi Hub vai ser removido desta pasta, junto com o motor de jogo que ele baixou. Seus perfis, mundos, contas e configurações ficam em %APPDATA%\havihub: se você instalar de novo, eles vão estar lá."

!ifndef BUILD_UNINSTALLER
  Var havihubDesktop ; "0": no shortcut on the desktop
  Var havihubMenu ; "0": none in the Start menu
  Var havihubDesktopBox
  Var havihubMenuBox

!macro customWelcomePage
    ; (closing it half way asks first)
    !define MUI_ABORTWARNING
    !insertmacro skipPageIfUpdated
    !define MUI_WELCOMEPAGE_TITLE "$(havihubWelcomeTitle)"
    !define MUI_WELCOMEPAGE_TEXT "$(havihubWelcomeText)"
    !insertmacro MUI_PAGE_WELCOME
    ; for the last page
    !define MUI_FINISHPAGE_TITLE "$(havihubFinishTitle)"
    !define MUI_FINISHPAGE_TEXT "$(havihubFinishText)"
    !define MUI_FINISHPAGE_LINK "$(havihubFinishLink)"
    !define MUI_FINISHPAGE_LINK_LOCATION "https://havihub.github.io"
!macroend

  ; (electron-builder puts skipPageIfUpdated before this macro.) The GPL is not
  ; an agreement to use the program: nothing to accept, only Next.
!macro licensePage
    !define MUI_PAGE_HEADER_TEXT "$(havihubLicenseTitle)"
    !define MUI_PAGE_HEADER_SUBTEXT "$(havihubLicenseSub)"
    !define MUI_LICENSEPAGE_TEXT_TOP "$(havihubLicenseTop)"
    !define MUI_LICENSEPAGE_TEXT_BOTTOM "$(havihubLicenseBottom)"
    !define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
    !insertmacro MUI_PAGE_LICENSE "${PROJECT_DIR}/LICENSE"

    LicenseLangString havihubInfo 1033 "${BUILD_RESOURCES_DIR}/installer/info-en.rtf"
    LicenseLangString havihubInfo 3082 "${BUILD_RESOURCES_DIR}/installer/info-es.rtf"
    LicenseLangString havihubInfo 1046 "${BUILD_RESOURCES_DIR}/installer/info-pt.rtf"
    !insertmacro skipPageIfUpdated
    !define MUI_PAGE_HEADER_TEXT "$(havihubInfoTitle)"
    !define MUI_PAGE_HEADER_SUBTEXT "$(havihubInfoSub)"
    !define MUI_LICENSEPAGE_TEXT_TOP "$(havihubInfoTop)"
    !define MUI_LICENSEPAGE_TEXT_BOTTOM "$(havihubInfoBottom)"
    !define MUI_LICENSEPAGE_BUTTON "$(^NextBtn)"
    !insertmacro MUI_PAGE_LICENSE "$(havihubInfo)"
!macroend
!endif

; Whether the person can write where the folder $INSTDIR is, or will be: $R3 is
; "1" or "0"
!macro havihubCanWrite
  StrCpy $R5 "$INSTDIR"
  ${doUntil} ${FileExists} "$R5\*.*"
    ${GetParent} "$R5" $R4
    ${if} $R4 == ""
    ${orIf} $R4 == $R5
      ${break}
    ${endIf}
    StrCpy $R5 $R4
  ${loop}
  StrCpy $R3 "0"
  ClearErrors
  GetTempFileName $R4 "$R5"
  ${ifNot} ${Errors}
  ${andIf} ${FileExists} "$R4"
    StrCpy $R3 "1"
    Delete "$R4"
  ${endIf}
  ClearErrors
!macroend

; The summary, after the folder. The page that says who it is for sets the
; folder again from the last install, so the old name is looked at again here,
; and the folder is left as it will be (an update only does this).
!macro customPageAfterChangeDir
  Page custom havihubReady havihubReadyLeave
  Function havihubReady
    !insertmacro havihubOldFolder
    ; as electron-builder does with the folder chosen, right after this
    ${StrContains} $R4 "${APP_FILENAME}" "$INSTDIR"
    ${if} $R4 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endIf}
    !insertmacro havihubOwnFolder
    ${if} ${isUpdated}
      Abort
    ${endIf}
    !insertmacro havihubCanWrite

    !insertmacro MUI_HEADER_TEXT "$(havihubReadyTitle)" "$(havihubReadySub)"
    nsDialogs::Create 1018
    Pop $0
    ${if} $0 == "error"
      Abort
    ${endIf}
    ${NSD_CreateLabel} 0 0 100% 10u "$(havihubReadyFolder)"
    Pop $0
    ${NSD_CreateText} 0 13u 100% 13u "$INSTDIR"
    Pop $0
    SendMessage $0 ${EM_SETREADONLY} 1 0
    ${NSD_CreateGroupBox} 0 36u 100% 44u "$(havihubReadyLinks)"
    Pop $0
    ${NSD_CreateCheckbox} 10u 48u -20u 12u "$(havihubReadyDesktop)"
    Pop $havihubDesktopBox
    ${NSD_CreateCheckbox} 10u 62u -20u 12u "$(havihubReadyMenu)"
    Pop $havihubMenuBox
    ; the first time both; over an earlier install, the ones there are
    ${if} $havihubDesktop == ""
      StrCpy $havihubDesktop "1"
      StrCpy $havihubMenu "1"
      ReadRegStr $0 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" InstallLocation
      ${if} $0 != ""
      ${andIf} ${FileExists} "$0\${APP_EXECUTABLE_FILENAME}"
        ${ifNot} ${FileExists} "$DESKTOP\${SHORTCUT_NAME}.lnk"
          StrCpy $havihubDesktop "0"
        ${endIf}
        ${ifNot} ${FileExists} "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
          StrCpy $havihubMenu "0"
        ${endIf}
      ${endIf}
    ${endIf}
    SendMessage $havihubDesktopBox ${BM_SETCHECK} $havihubDesktop 0
    SendMessage $havihubMenuBox ${BM_SETCHECK} $havihubMenu 0
    GetDlgItem $1 $HWNDPARENT 1
    SendMessage $1 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
    ${if} $R3 == "1"
      ${NSD_CreateLabel} 0 92u 100% 20u "$(havihubReadyGo)"
      Pop $0
    ${else}
      ${NSD_CreateLabel} 0 92u 100% 30u "$(havihubReadyNo)"
      Pop $0
      SetCtlColors $0 0xB00020 transparent
      EnableWindow $1 0
    ${endIf}
    nsDialogs::Show
  FunctionEnd
  ; (called with Next and with Back)
  Function havihubReadyLeave
    ${NSD_GetState} $havihubDesktopBox $havihubDesktop
    ${NSD_GetState} $havihubMenuBox $havihubMenu
  FunctionEnd
!macroend

; The shortcuts not wanted (electron-builder has just made both). A silent
; install asks nothing and keeps them.
!macro havihubShortcuts
  ${if} $havihubDesktop == "0"
    WinShell::UninstShortcut "$newDesktopLink"
    Delete "$newDesktopLink"
  ${endIf}
  ${if} $havihubMenu == "0"
    WinShell::UninstShortcut "$newStartMenuLink"
    Delete "$newStartMenuLink"
    StrCpy $launchLink "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
  ${endIf}
!macroend

; The uninstaller says what goes and what stays before it starts
!macro customUnWelcomePage
  !insertmacro MUI_UNPAGE_WELCOME
  !define MUI_UNCONFIRMPAGE_TEXT_TOP "$(havihubUnText)"
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW un.havihubConfirm
  !insertmacro MUI_UNPAGE_CONFIRM
  Function un.havihubConfirm
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^UninstallBtn)"
  FunctionEnd
!macroend

; Installed and portable copies share one data folder and only one can run at a
; time. Close any open copy before installing (the default check only looks
; inside the install folder, so it misses a portable copy); otherwise the newly
; installed app would just bring the old window to the front.
!macro havihubCloseRunning EXE
  nsExec::Exec `"$SYSDIR\cmd.exe" /C $SYSDIR\tasklist.exe /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${EXE}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${EXE}\""`
  Pop $0
  ${if} $0 == 0
    nsExec::Exec `"$SYSDIR\cmd.exe" /C $SYSDIR\taskkill.exe /IM "${EXE}" /FI "USERNAME eq %USERNAME%"`
    Pop $0
  ${endIf}
!macroend

; The engine window helper (resources\havihub-windows.exe) may be running while
; a game is open: stop it so its file can be replaced or removed. It holds no
; data and Havi Hub starts it again with the next game.
!macro havihubStopHelper
  nsExec::Exec `"$SYSDIR\cmd.exe" /C $SYSDIR\taskkill.exe /F /IM "havihub-windows.exe" /FI "USERNAME eq %USERNAME%"`
  Pop $0
!macroend

!macro customInit
  !insertmacro havihubStopHelper
  nsExec::Exec `"$SYSDIR\cmd.exe" /C $SYSDIR\tasklist.exe /FI "USERNAME eq %USERNAME%" /FO CSV /NH | "$SYSDIR\findstr.exe" /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
  Pop $0
  ${if} $0 == 0
    MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDOK havihub_close_running
    Quit
    havihub_close_running:
    !insertmacro havihubCloseRunning "${APP_EXECUTABLE_FILENAME}"
    Sleep 2000
    nsExec::Exec `"$SYSDIR\cmd.exe" /C $SYSDIR\taskkill.exe /F /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
    Pop $0
    Sleep 500
  ${endIf}
  StrCpy $havihubOldDir ""
  !insertmacro havihubOldFolder
!macroend

; Havi Hub pinned to the taskbar is a copy of its shortcut that keeps the
; program's full path. When the program moves to a new folder, the pin is
; pointed to it so it keeps working (the Start menu and desktop shortcuts are
; made again by the installer itself).
!macro havihubRepinTaskbar
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  Var /GLOBAL havihubPin
  StrCpy $havihubPin "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\${PRODUCT_NAME}.lnk"
  ${if} ${FileExists} "$havihubPin"
    CreateShortCut "$havihubPin" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME}" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$havihubPin" "${APP_ID}"
  ${endIf}
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

!macro customInstall
  !insertmacro havihubShortcuts
  ${if} $havihubOldDir != ""
  ${andIf} $havihubOldDir != $INSTDIR
    StrCpy $R5 "$havihubOldDir"
    !insertmacro havihubRemoveProgram
    !insertmacro havihubRepinTaskbar
  ${endIf}
  ; electron-builder leaves a copy of this installer (about 100 MB) in
  ; %LOCALAPPDATA%\havihub-updater (havi-hub-updater under the old name), for an
  ; automatic updater to build smaller updates from. Havi Hub downloads each new
  ; installer whole (src/main/appupdate.js), so the copy only takes space.
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  Delete "$LOCALAPPDATA\havihub-updater\installer.exe"
  RMDir "$LOCALAPPDATA\havihub-updater"
  Delete "$LOCALAPPDATA\havi-hub-updater\installer.exe"
  RMDir "$LOCALAPPDATA\havi-hub-updater"
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

; A real uninstall (not the one that runs during an update) also removes the copy
; of Prism Launcher that Havi Hub downloaded as its engine; it is downloaded
; again if Havi Hub is reinstalled. Profiles, worlds, accounts and settings stay
; in %APPDATA%\havihub. The engine folder is renamed first so that, if a game is
; still running from it, it is left untouched instead of half deleted.
!macro havihubRemoveEngine BASE
  RMDir /r "${BASE}\engine-removing"
  ClearErrors
  Rename "${BASE}\engine" "${BASE}\engine-removing"
  ${ifNot} ${Errors}
    RMDir /r "${BASE}\engine-removing"
  ${endIf}
  RMDir "${BASE}"
!macroend

; The game sandbox's AppContainers (build/helper/havihub-sandbox.c): one for
; each profile, listed by the helper in %APPDATA%\havihub\sandbox\containers.txt,
; with their folders in %LOCALAPPDATA%\Packages. Games keep their data in their
; profiles; what a mod left in the temporary or app data folders the sandbox
; gives it goes with them. They are made again with the next sandboxed game.
!macro havihubRemoveSandbox
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}
  ClearErrors
  FileOpen $R0 "$APPDATA\havihub\sandbox\containers.txt" r
  ${ifNot} ${Errors}
    ${do}
      ClearErrors
      FileRead $R0 $R1
      ${if} ${Errors}
        ${break}
      ${endIf}
      ; "HaviHub.GameSandbox.<16 hex digits>", then ".NoWeb" in the one without
      ; web pages, and the line break
      StrCpy $R2 $R1 6 36
      ${if} $R2 == ".NoWeb"
        StrCpy $R1 $R1 42
      ${else}
        StrCpy $R1 $R1 36
      ${endIf}
      StrCpy $R2 $R1 20
      ${if} $R2 == "HaviHub.GameSandbox."
        System::Call 'userenv::DeleteAppContainerProfile(w R1) i .r0'
      ${endIf}
    ${loop}
    FileClose $R0
  ${endIf}
  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

; Before the files go: the folders given to the games (Downloads, the ones
; the person added) lose the games' entry in their permissions
; (havihub-sandbox.exe --forget). Not on an update.
!macro customUnInit
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    ${if} ${FileExists} "$APPDATA\havihub\sandbox\havihub-sandbox.txt"
    ${andIf} ${FileExists} "$INSTDIR\resources\havihub-sandbox.exe"
      nsExec::Exec `"$INSTDIR\resources\havihub-sandbox.exe" --forget --policy "$APPDATA\havihub\sandbox\havihub-sandbox.txt"`
      Pop $0
    ${endIf}
    ${if} $installMode == "all"
      SetShellVarContext all
    ${endif}
  ${endIf}
!macroend

!macro customUnInstall
  !insertmacro havihubStopHelper
  ${ifNot} ${isUpdated}
    ; how Discord opens Havi Hub for a friend's invite (app/discord-register.js)
    DeleteRegKey HKCU "Software\Classes\discord-1580438638322262099"
    !insertmacro havihubRemoveSandbox
    !insertmacro havihubRemoveEngine "$LOCALAPPDATA\havihub"
    !insertmacro havihubRemoveEngine "$LOCALAPPDATA\havi-hub"
    !insertmacro havihubRemoveEngine "$LOCALAPPDATA\Havi Hub"
  ${endIf}
!macroend
