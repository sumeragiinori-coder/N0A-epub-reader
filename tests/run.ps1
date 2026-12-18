# 使い方: run.ps1 -Exe <TestHook=1 でビルドした exe> -Script <js> -User <記録フォルダ> [-Book <epub>]
param($Exe, $Script, $User, $Book, [int]$Timeout = 120)
$env:EPUBREADER_DATA = Split-Path $PSScriptRoot
$env:EPUBREADER_USER = $User
$env:EPUBREADER_SCRIPT = $Script
Remove-Item "$User\result.json" -ErrorAction SilentlyContinue
$p = if ($Book) { Start-Process $Exe -ArgumentList "`"$Book`"" -PassThru } else { Start-Process $Exe -PassThru }
if (-not $p.WaitForExit($Timeout * 1000)) { Stop-Process -Id $p.Id; "時間切れ" }
Get-Content "$User\result.json" -Raw -Encoding UTF8 -ErrorAction SilentlyContinue
if (Test-Path "$User\error.log") { "--- error.log"; Get-Content "$User\error.log" -Encoding UTF8 }
