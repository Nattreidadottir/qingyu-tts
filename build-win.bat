@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title 轻语 TTS - 打包 Windows 便携版

rem ---- 定位 Node.js ----
set "NODE_BIN="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%~dpI"
if not defined NODE_BIN (
  for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
    if exist "%%~fD\bin\node.exe" if not defined NODE_BIN set "NODE_BIN=%%~fD\bin"
    if exist "%%~fD\node.exe" if not defined NODE_BIN set "NODE_BIN=%%~fD"
  )
)
if not defined NODE_BIN (
  echo [错误] 没有找到 Node.js，打包需要 v22.12 或更高版本，推荐 Node 22 LTS。
  echo        请先安装 Node.js：https://nodejs.org/zh-cn
  pause
  exit /b 1
)
set "PATH=%NODE_BIN%;%PATH%"
where npm >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有找到 npm，请安装完整版 Node.js 22 LTS：https://nodejs.org/zh-cn
  pause
  exit /b 1
)
if not defined ELECTRON_MIRROR set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
if not defined npm_config_registry set "npm_config_registry=https://registry.npmmirror.com"

if not exist "node_modules\electron\dist\electron.exe" (
  echo [1/3] 正在安装依赖...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo [错误] 依赖安装失败。
    pause
    exit /b 1
  )
) else (
  if not exist "node_modules\@electron\packager\package.json" (
    echo [1/3] 正在安装打包依赖...
    call npm install --no-audit --no-fund
    if errorlevel 1 (
      echo [错误] 依赖安装失败。
      pause
      exit /b 1
    )
  )
)

for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "VERSION=%%V"
set "APP_NAME=轻语 TTS"
echo [2/3] 正在打包 Windows x64 便携版 v%VERSION% ...
call npx electron-packager . "%APP_NAME%" --platform=win32 --arch=x64 --out=dist --overwrite ^
  --icon=assets/icon.ico --app-version=%VERSION% ^
  --win32metadata.CompanyName=QingYu ^
  --win32metadata.FileDescription="轻语 TTS 桌面语音工具" ^
  --win32metadata.ProductName="%APP_NAME%" ^
  --win32metadata.InternalName=QingYuTTS ^
  --ignore="^/(scripts|dist|packaging|\.vscode)(/|$)" ^
  --ignore="^/(dev\.bat|dev-debug\.bat|build-win\.bat|open-data-dir\.bat|README-Windows\.md)$" ^
  --prune=true
if errorlevel 1 (
  echo [错误] 打包失败，请查看上方输出。
  pause
  exit /b 1
)

echo [3/3] 正在压缩 zip ...
powershell -NoProfile -ExecutionPolicy Bypass -Command "if (Test-Path ('dist\QingYuTTS-win32-x64-v' + $env:VERSION + '.zip')) { Remove-Item ('dist\QingYuTTS-win32-x64-v' + $env:VERSION + '.zip') -Force }; Compress-Archive -Path ('dist\' + $env:APP_NAME + '-win32-x64') -DestinationPath ('dist\QingYuTTS-win32-x64-v' + $env:VERSION + '.zip')"
if errorlevel 1 (
  echo [提示] zip 压缩失败，但程序目录已生成，可直接使用。
)
echo.
echo 完成！
echo   程序目录：dist\%APP_NAME%-win32-x64\
echo   可执行文件：dist\%APP_NAME%-win32-x64\%APP_NAME%.exe
echo   压缩包：dist\QingYuTTS-win32-x64-v%VERSION%.zip
echo.
pause
endlocal
