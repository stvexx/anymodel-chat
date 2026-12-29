@echo off
title AnyModel Bridge
cd /d "%~dp0"
rem Optional settings: bridge.env next to this file (KEY=VALUE lines,
rem # comments). See bridge.env.example.
if exist "%~dp0bridge.env" for /f "usebackq eol=# tokens=1,* delims==" %%A in ("%~dp0bridge.env") do set "%%A=%%B"
echo Starting AnyModel Bridge...
echo Keep this window open while you chat. Close it to stop the bridge.
echo.
node bridge.mjs
echo.
echo Bridge stopped. Press any key to close this window.
pause >nul
