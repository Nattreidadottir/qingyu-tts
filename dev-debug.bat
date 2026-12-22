@echo off
chcp 65001 >nul
rem 开发模式 + CDP 调试端口 9333
rem 启动后浏览器打开 http://127.0.0.1:9333/json/list 查看各窗口调试地址
call "%~dp0dev.bat" --remote-debugging-port=9333
