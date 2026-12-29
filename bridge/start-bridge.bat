@echo off
title AnyModel Bridge
cd /d "%~dp0"
echo Starting AnyModel Bridge...
echo Keep this window open while you chat. Close it to stop the bridge.
echo.
node bridge.mjs
echo.
echo Bridge stopped. Press any key to close this window.
pause >nul
