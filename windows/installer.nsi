; makensis -DAPPDIR=... -DOUTFILE=... -DAPPICON=... -DVERSION=1.2.0 installer.nsi
Unicode true
RequestExecutionLevel user
ManifestSupportedOS all
ManifestDPIAware true
SetCompressor /SOLID lzma
AllowSkipFiles off
!include MUI2.nsh
!include WinVer.nsh
!include x64.nsh

!define PRODUCT "页边 · Margin"
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\MarginReader"
Name "${PRODUCT}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\MarginReader"
InstallDirRegKey HKCU "${ARP}" "InstallLocation"
BrandingText "Margin  ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${PRODUCT}"
VIAddVersionKey "CompanyName" "Margin"
VIAddVersionKey "FileDescription" "${PRODUCT} 安装程序"
VIAddVersionKey "LegalCopyright" "© Margin"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"

!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "页边将安装到当前用户账户，无需管理员权限。$\r$\n$\r$\n升级前请先退出页边。已有文库和批注会保留。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Margin.exe"
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "卸载前请先退出页边。卸载只会移除程序和快捷方式，保留文库、批注及设置。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

; Compile a literal file list using the build's Node.js. No runtime manifest
; to trust, no wildcards at uninstall. Children precede their directories.
!tempfile GEN
!tempfile LIST
!appendfile /CHARSET=UTF8 "${LIST}" "${APPDIR}"
!appendfile "${GEN}" `const fs = require('fs'), path = require('path'), out = process.argv[2];$\n`
!appendfile "${GEN}" `const root = fs.readFileSync(out, 'utf8').replace(/^\uFEFF/, '');$\n`
!appendfile "${GEN}" `fs.accessSync(path.join(root,'Margin.exe'));$\n`
!appendfile "${GEN}" `const check = [], remove = [];$\n`
!appendfile "${GEN}" `for (const file of fs.readdirSync(root,{recursive:true}).sort().reverse()) {$\n`
!appendfile "${GEN}" `  const stat = fs.lstatSync(path.join(root,file));$\n`
!appendfile "${GEN}" `  if (stat.isSymbolicLink() || /[\x00-\x1f$:*?"<>|]/.test(file)) throw Error(file);$\n`
!appendfile "${GEN}" `  const target = '"$INSTDIR\\' + file.replaceAll('/', '\\') + '"';$\n`
!appendfile "${GEN}" `  if (stat.isFile()) check.push('IfFileExists ' + target + ' conflict');$\n`
!appendfile "${GEN}" `  remove.push((stat.isDirectory() ? 'RMDir ' : 'Delete ') + target);$\n`
!appendfile "${GEN}" `}$\n`
!appendfile "${GEN}" `fs.writeFileSync(out,['!ifdef CHECK_FILES',...check,'!else',...remove,'!endif'].join('\n'));$\n`
!system 'node "${GEN}" "${LIST}"' = 0
!delfile "${GEN}"

Function .onInit
  ${IfNot} ${AtLeastWin10}
  ${OrIfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "页边需要 Windows 10 或 11 的 64 位系统。" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
  ${If} ${IsNativeARM64}
  ${AndIfNot} ${AtLeastBuild} 22000
    MessageBox MB_OK|MB_ICONSTOP "ARM 设备需要支持 x64 应用的 Windows 11。" /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
FunctionEnd

!macro CheckClosed
  IfFileExists "$INSTDIR\Margin.exe" 0 done
  ClearErrors
  FileOpen $1 "$INSTDIR\Margin.exe" a
  IfErrors busy
  FileClose $1
  Goto done
  busy:
    MessageBox MB_OK|MB_ICONSTOP "无法更新程序文件。请退出页边后重试。" /SD IDOK
    SetErrorLevel 3
    Abort
  done:
!macroend

Section "页边"
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 $INSTDIR install
  IfFileExists "$INSTDIR\Uninstall.exe" conflict
  !define CHECK_FILES
  !include /CHARSET=UTF8 "${LIST}"
  !undef CHECK_FILES
  Goto install
  conflict:
    MessageBox MB_OK|MB_ICONSTOP "此目录中已有同名文件。请选择单独的安装目录。" /SD IDOK
    SetErrorLevel 4
    Abort
  install:
  !insertmacro CheckClosed
  SetOutPath "$INSTDIR"
  File /r "${APPDIR}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$DESKTOP\${PRODUCT}.lnk" "$INSTDIR\Margin.exe"
  CreateShortCut "$SMPROGRAMS\${PRODUCT}.lnk" "$INSTDIR\Margin.exe"
  WriteRegStr HKCU "${ARP}" "DisplayName" "${PRODUCT}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Publisher" "Margin"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${ARP}" "DisplayIcon" '"$INSTDIR\Margin.exe",0'
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
  SectionGetSize 0 $0
  WriteRegDWORD HKCU "${ARP}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  SetRegView 64
  SetShellVarContext current
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  ${If} $0 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "安装路径与记录不符，请从 Windows 设置中卸载页边。" /SD IDOK
    SetErrorLevel 4
    Abort
  ${EndIf}
  !insertmacro CheckClosed
  SetOutPath "$TEMP"
  !include /CHARSET=UTF8 "${LIST}"
  Delete "$DESKTOP\${PRODUCT}.lnk"
  Delete "$SMPROGRAMS\${PRODUCT}.lnk"
  DeleteRegKey HKCU "${ARP}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
!delfile "${LIST}"
