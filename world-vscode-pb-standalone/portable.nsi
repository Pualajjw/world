Unicode true
Name "World Vscode"
OutFile "${OUTPUT}"
RequestExecutionLevel user
SetCompressor lzma
Icon "${ICONFILE}"
; Use the native progress page: it can paint before the Electron payload exists.
Caption "World Vscode"
SubCaption 3 " — 正在启动"
BrandingText " "
ShowInstDetails nevershow
Page instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"
AutoCloseWindow true
!include FileFunc.nsh
!include LogicLib.nsh
AllowSkipFiles off
Var lockHandle

Function CheckCache
  StrCpy $0 0
  IfFileExists "$INSTDIR\.ready" 0 done
  IfFileExists "$INSTDIR\world vscode.exe" 0 done
  IfFileExists "$INSTDIR\resources\app\world\standalone\dist\editor.js" 0 done
  StrCpy $0 1
  done:
FunctionEnd

Function .onInit
  StrCmp $LOCALAPPDATA "" 0 +2
    Abort "无法找到当前用户的本地应用数据目录。"
  StrCpy $INSTDIR "$LOCALAPPDATA\World Vscode\portable\${BUILD_ID}"
  Call CheckCache
  ${If} $0 == 1
    SetSilent silent
  ${EndIf}
FunctionEnd

Section
  Call CheckCache
  StrCmp $0 1 launch
  DetailPrint "正在准备编辑器文件，请稍候…"
  SetDetailsPrint none
  ClearErrors
  CreateDirectory "$INSTDIR"
  IfErrors cacheError

  ; Exclusive file handle also serializes launches in different logon sessions.
  ; Windows releases it if extraction is interrupted; the lock file may remain.
  acquire:
  System::Call 'kernel32::CreateFileW(w "$INSTDIR\.extract.lock", i 0x40000000, i 0, p 0, i 4, i 0x80, p 0) p.r1 ?e'
  Pop $2
  ${If} $1 == -1
    StrCmp $2 32 waiting ; ERROR_SHARING_VIOLATION
    Goto cacheError
    waiting:
    Sleep 100
    Goto acquire
  ${EndIf}
  StrCpy $lockHandle $1
  Call CheckCache
  StrCmp $0 1 unlock

  ; Publish the marker only after a successful extraction (including CRC checks).
  IfFileExists "$INSTDIR\.ready" 0 extract
  ClearErrors
  Delete "$INSTDIR\.ready"
  IfErrors cacheError
  extract:
  SetDetailsPrint textonly
  DetailPrint "正在解压编辑器文件，请稍候…"
  SetDetailsPrint none
  ClearErrors
  InitPluginsDir
  SetOutPath "$PLUGINSDIR"
  File /oname=7zr.exe "${DECODER}"
  IfErrors cacheError
  SetCompress off
  File /oname=payload.7z "${PAYLOAD}"
  SetCompress auto
  IfErrors cacheError
  ; nsExec inherits handles. If the wrapper is killed, the decoder keeps the
  ; cache locked until it too exits. The editor never inherits this handle.
  System::Call 'kernel32::SetHandleInformation(p $lockHandle, i 1, i 1) i.r0'
  StrCmp $0 0 cacheError
  nsExec::Exec '"$PLUGINSDIR\7zr.exe" x -y -bso0 -bsp0 "-o$INSTDIR" "$PLUGINSDIR\payload.7z"'
  Pop $0
  Delete "$PLUGINSDIR\payload.7z"
  Delete "$PLUGINSDIR\7zr.exe"
  StrCmp $0 0 0 cacheError
  ClearErrors
  FileOpen $1 "$INSTDIR\.ready" w
  IfErrors cacheError
  FileClose $1
  unlock:
  System::Call 'kernel32::CloseHandle(p $lockHandle)'

  launch:
  SetOutPath "$EXEDIR"
  System::Call 'kernel32::SetEnvironmentVariable(t "ELECTRON_RUN_AS_NODE", p 0)'
  System::Call 'kernel32::SetEnvironmentVariable(t "WORLD_VSCODE_PORTABLE_DIR", t "$EXEDIR")'
  ${GetParameters} $1
  HideWindow
  ClearErrors
  ExecWait '"$INSTDIR\world vscode.exe" $1' $0
  IfErrors 0 launched
    MessageBox MB_OK|MB_ICONSTOP "未能启动 World Vscode。" /SD IDOK
    StrCpy $0 1
  launched:
  SetErrorLevel $0
  Goto done

  cacheError:
  MessageBox MB_OK|MB_ICONSTOP "未能准备编辑器缓存。请检查可用磁盘空间和写入权限：$\r$\n$INSTDIR" /SD IDOK
  SetErrorLevel 1
  Quit
  done:
SectionEnd
