param([ValidateSet('copy','reveal')][string]$Action)
$ErrorActionPreference = 'Stop'
$path = $env:WORLD_FILE_TARGET
if (!(Test-Path -LiteralPath $path)) { throw 'Target no longer exists.' }
if ($Action -eq 'copy') {
  Add-Type -AssemblyName System.Windows.Forms
  $list = New-Object System.Collections.Specialized.StringCollection
  [void]$list.Add($path)
  [Windows.Forms.Clipboard]::SetFileDropList($list)
  if (!([Windows.Forms.Clipboard]::GetFileDropList().Contains($path))) { throw 'Clipboard did not retain the file.' }
  return
}
# Do not start explorer.exe with /select: its exit status does not confirm selection.
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class WorldShell {
 [DllImport("shell32.dll", CharSet=CharSet.Unicode)] public static extern int SHParseDisplayName(string name, IntPtr ctx, out IntPtr item, uint flags, out uint attr);
 [DllImport("shell32.dll")] public static extern int SHOpenFolderAndSelectItems(IntPtr item, uint count, IntPtr children, uint flags);
 public static void Reveal(string path) {
   IntPtr item; uint attr; Marshal.ThrowExceptionForHR(SHParseDisplayName(path,IntPtr.Zero,out item,0,out attr));
   try { Marshal.ThrowExceptionForHR(SHOpenFolderAndSelectItems(item,0,IntPtr.Zero,0)); }
   finally { Marshal.FreeCoTaskMem(item); }
 }
}
"@
[WorldShell]::Reveal($path)
$shell = New-Object -ComObject Shell.Application
$until = [DateTime]::UtcNow.AddSeconds(4)
do {
  foreach ($w in $shell.Windows()) {
    try {
      if (!$w.Visible) { continue }
      foreach ($item in $w.Document.SelectedItems()) { if ($item.Path -ieq $path) { return } }
      if ($w.Document.Folder.Self.Path -ieq $path) { return }
    } catch { }
  }
  Start-Sleep -Milliseconds 120
} while ([DateTime]::UtcNow -lt $until)
throw 'Explorer did not confirm that the item was shown.'
