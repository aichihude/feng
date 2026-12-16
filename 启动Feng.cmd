@echo off
chcp 65001 >nul
title FENG - Ride the Wind
cd /d "%~dp0"

where node >nul 2>nul
if %errorlevel%==0 (
  node server.mjs
  goto :done
)

echo.
echo  [!] 未检测到 Node.js，尝试用 Python 启动本地服务器...
echo.
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Milliseconds 900; Start-Process 'http://127.0.0.1:8787/'"
python -m http.server 8787 --bind 127.0.0.1

:done
echo.
pause
