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

; The page that says who it is for sets the folder again from the last install:
; the old name is looked at again after it (a page with nothing to show).
!macro customPageAfterChangeDir
  Page custom havihubAfterDir
  Function havihubAfterDir
    !insertmacro havihubOldFolder
    ; as electron-builder does with the folder chosen, right after this
    ${StrContains} $R4 "${APP_FILENAME}" "$INSTDIR"
    ${if} $R4 == ""
      StrCpy $INSTDIR "$INSTDIR\${APP_FILENAME}"
    ${endIf}
    !insertmacro havihubOwnFolder
    Abort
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
