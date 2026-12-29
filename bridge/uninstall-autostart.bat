@echo off
del "%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\AnyModel Bridge.lnk" 2>nul
echo.
echo Autostart removed. The bridge will no longer start at logon.
echo (If it is running right now, it keeps running until you log out
echo  or end the node.exe process in Task Manager.)
echo.
pause
