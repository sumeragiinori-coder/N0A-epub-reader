# 配布用 ZIP を作る: dist\EpubReader.zip と、このフォルダの1つ上の EpubReader.exe
$ErrorActionPreference = 'Stop'
$dist = "$PSScriptRoot\dist"
$app = "$dist\EpubReader"
Remove-Item $dist -Recurse -Force -ErrorAction SilentlyContinue
dotnet publish "$PSScriptRoot\src" -c Release -o "$dist\out" -v q
if ($LASTEXITCODE) { throw 'ビルドに失敗しました' }
New-Item -ItemType Directory -Force "$app\data" | Out-Null
Copy-Item "$dist\out\EpubReader.exe" $app
Copy-Item "$PSScriptRoot\web", "$PSScriptRoot\README.md", "$PSScriptRoot\LICENSE", "$PSScriptRoot\licenses" "$app\data" -Recurse
Compress-Archive $app "$dist\EpubReader.zip"
try { Copy-Item "$app\EpubReader.exe" (Split-Path $PSScriptRoot) -Force }
catch [System.IO.IOException] { Write-Warning 'アプリが起動中のため、手元の EpubReader.exe は差し替えていません。閉じてからもう一度実行してください。' }
Get-Item "$dist\EpubReader.zip", "$app\EpubReader.exe" | Select-Object Name, Length
