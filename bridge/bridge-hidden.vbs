' AnyModel Bridge - hidden launcher
' Starts the bridge with no visible window, from this file's own folder.
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
bridgeDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = bridgeDir
' Optional settings: if a bridge.env file sits next to this script, load
' its KEY=VALUE lines (# comments) into the process environment first.
envPath = fso.BuildPath(bridgeDir, "bridge.env")
If fso.FileExists(envPath) Then
  Set envFile = fso.OpenTextFile(envPath, 1)
  Set procEnv = shell.Environment("PROCESS")
  Do Until envFile.AtEndOfStream
    line = Trim(envFile.ReadLine)
    If Len(line) > 0 And Left(line, 1) <> "#" Then
      eq = InStr(line, "=")
      If eq > 1 Then procEnv(Trim(Left(line, eq - 1))) = Trim(Mid(line, eq + 1))
    End If
  Loop
  envFile.Close
End If
shell.Run "node bridge.mjs", 0, False
