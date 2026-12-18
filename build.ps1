# 配布用 ZIP を作る: dist\EpubReader.zip と、このフォルダの1つ上の EpubReader.exe
$ErrorActionPreference = 'Stop'
$dist = "$PSScriptRoot\dist"
$app = "$dist\EpubReader"
Remove-Item $dist -Recurse -Force -ErrorAction SilentlyContinue
dotnet publish "$PSScriptRoot\src" -c Release -o "$dist\out" -v q
if ($LASTEXITCODE) { throw 'ビルドに失敗しました' }
New-Item -ItemType Directory -Force "$app\data" | Out-Null
Copy-Item "$dist\out\EpubReader.exe" $app
Copy-Item "$PSScriptRoot\web", "$PSScriptRoot\README.md", "$PSScriptRoot\licenses" "$app\data" -Recurse
Compress-Archive $app "$dist\EpubReader.zip"
Copy-Item "$app\EpubReader.exe" (Split-Path $PSScriptRoot) -Force
Get-Item "$dist\EpubReader.zip", "$app\EpubReader.exe" | Select-Object Name, Length
