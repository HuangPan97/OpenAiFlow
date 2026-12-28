; NSIS 卸载钩子：在 electron-builder 删除 %APPDATA% 与安装目录之前，
; 调用安装版程序清理系统凭据管理器（Windows Credential Manager）中的主密钥。
; --uninstall-cleanup 分支不打开窗口、不启动 Python 服务。
!macro customUnInstall
  ExecWait '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" --uninstall-cleanup' $0
!macroend
