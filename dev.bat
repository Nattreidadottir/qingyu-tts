@echo off
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title 轻语 TTS 开发模式

rem ---- 定位 Node.js：优先 PATH，其次 WorkBuddy 托管运行时 ----
set "NODE_BIN="
for /f "delims=" %%I in ('where node 2^>nul') do if not defined NODE_BIN set "NODE_BIN=%%~dpI"
if not defined NODE_BIN (
  for /d %%D in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do (
    if exist "%%~fD\bin\node.exe" if not defined NODE_BIN set "NODE_BIN=%%~fD\bin"
    if exist "%%~fD\node.exe" if not defined NODE_BIN set "NODE_BIN=%%~fD"
  )
)
if not defined NODE_BIN (
  echo [错误] 没有找到 Node.js，需要 v22.12 或更高版本，推荐 Node 22 LTS。
  echo        请先安装 Node.js：https://nodejs.org/zh-cn
  pause
  exit /b 1
)
set "PATH=%NODE_BIN%;%PATH%"
for /f "delims=" %%V in ('node -v 2^>nul') do set "NODE_VER=%%V"
echo 使用 Node %NODE_VER%（%NODE_BIN%）

rem ---- 国内镜像加速，仅在未手动指定时生效 ----
if not defined ELECTRON_MIRROR set "ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/"
if not defined npm_config_registry set "npm_config_registry=https://registry.npmmirror.com"

if not exist "node_modules\electron\dist\electron.exe" (
  where npm >nul 2>nul
  if errorlevel 1 (
    echo.
    echo [错误] 找到了 Node，但没有找到 npm。
    echo        请安装完整版 Node.js 22 LTS：https://nodejs.org/zh-cn
    pause
    exit /b 1
  )
  echo.
  echo [1/2] 首次运行，正在安装依赖，约 150 MB，可能需要几分钟...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [错误] 依赖安装失败。可删除 node_modules 后重试；
    echo        或改用官方源：set npm_config_registry=https://registry.npmjs.org
    pause
    exit /b 1
  )
)

echo [2/2] 启动轻语 TTS 开发模式，关闭窗口或按 Ctrl+C 可结束...
call "node_modules\.bin\electron.cmd" . --dev %*
set "EXIT_CODE=%ERRORLEVEL%"
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [提示] 应用退出，退出码 %EXIT_CODE%。若为启动报错，请查看上方输出。
  pause
)
endlocal & exit /b %EXIT_CODE%
