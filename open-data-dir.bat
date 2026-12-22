@echo off
chcp 65001 >nul
if not exist "%APPDATA%\QingYuTTS" mkdir "%APPDATA%\QingYuTTS"
start "" explorer.exe "%APPDATA%\QingYuTTS"
