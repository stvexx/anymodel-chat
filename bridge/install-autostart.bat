@echo off
setlocal
rem Creates a shortcut in the Windows Startup folder that launches
rem bridge-hidden.vbs (and therefore the bridge) at every logon.
set "TMPVBS=%TEMP%\anymodel-mkshortcut.vbs"
> "%TMPVBS%" echo Set oWS = WScript.CreateObject("WScript.Shell")
>> "%TMPVBS%" echo sLinkFile = oWS.ExpandEnvironmentStrings("%%APPDATA%%") ^& "\Microsoft\Windows\Start Menu\Programs\Startup\AnyModel Bridge.lnk"
>> "%TMPVBS%" echo Set oLink = oWS.CreateShortcut(sLinkFile)
>> "%TMPVBS%" echo oLink.TargetPath = "wscript.exe"
>> "%TMPVBS%" echo oLink.Arguments = """%~dp0bridge-hidden.vbs"""
>> "%TMPVBS%" echo oLink.WorkingDirectory = "%~dp0"
>> "%TMPVBS%" echo oLink.Description = "AnyModel Bridge (ACP) autostart"
>> "%TMPVBS%" echo oLink.Save
cscript //nologo "%TMPVBS%"
del "%TMPVBS%" 2>nul
echo.
echo Done. The bridge will now start hidden every time you log in.
echo To use it right away without logging out, double-click bridge-hidden.vbs once.
echo To undo this later, run uninstall-autostart.bat.
echo.
pause
