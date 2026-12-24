@echo off
title Catatan Keuangan
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js belum terpasang. Unduh di https://nodejs.org lalu coba lagi.
  pause
  exit /b 1
)
if not exist node_modules call npm install
node --disable-warning=ExperimentalWarning server.js --buka
if errorlevel 1 pause
