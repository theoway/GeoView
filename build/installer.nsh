; Keeps the old version until the new one has proved that it starts.
;
; By default the installer deletes the old version before it copies the new one, so a failed copy
; (full disk, antivirus) leaves the user without the app. Here the old version is set aside in
; "<folder>.previous", and put back if the new one does not start.

; The installer works from inside the app's folder, and Windows won't rename a folder that is in use.
!macro customInit
  SetOutPath "$TEMP"
!macroend

; Runs in the uninstaller of the OLD version.
!macro customRemoveFiles
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR.previous"
  ${if} ${isUpdated}
    ClearErrors
    Rename "$INSTDIR" "$INSTDIR.previous"
    ${if} ${errors}
      ; Nothing has been touched yet. The installer tries again, then gives up.
      Abort "The old version is in use."
    ${endif}
  ${else}
    RMDir /r "$INSTDIR"
  ${endif}
!macroend

; Runs in the installer of the NEW version when the old one could not be set aside, for example because
; antivirus holds a file. Nothing has changed yet, so stop, and don't bother the user during an update.
!macro customUnInstallCheck
  ${ifNot} ${errors}
  ${andIf} $R0 != 0
    ${ifNot} ${Silent}
      MessageBox MB_OK|MB_ICONEXCLAMATION "$(uninstallFailed): $R0"
    ${endif}
    SetErrorLevel 2
    Quit
  ${endif}
!macroend

; Runs in the installer of the NEW version, once its files are in place.
!macro customInstall
  ${if} ${FileExists} "$INSTDIR.previous\${APP_EXECUTABLE_FILENAME}"
    ; Generous, because antivirus may scan every new file first. Normally this takes a second or two.
    nsExec::Exec /TIMEOUT=120000 '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --self-check'
    Pop $0
    SetOutPath "$TEMP"
    ${if} $0 == "0"
      RMDir /r "$INSTDIR.previous"
    ${else}
      RMDir /r "$INSTDIR"
      ClearErrors
      Rename "$INSTDIR.previous" "$INSTDIR"
      ${if} ${errors}
        ; Something still holds the folder: copy the old files over it instead.
        CreateDirectory "$INSTDIR"
        CopyFiles /SILENT "$INSTDIR.previous\*.*" "$INSTDIR"
      ${endif}
    ${endif}
  ${endif}
!macroend
