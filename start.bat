@echo off
title Smart Image Sorter
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 18+ is required: https://nodejs.org
  pause
  exit /b 1
)
echo Starting Smart Image Sorter... the browser opens at http://localhost:3000
node server.js
pause
