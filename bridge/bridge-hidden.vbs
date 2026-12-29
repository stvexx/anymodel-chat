' AnyModel Bridge - hidden launcher
' Starts the bridge with no visible window, from this file's own folder.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
bridgeDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = bridgeDir
shell.Run "node bridge.mjs", 0, False
