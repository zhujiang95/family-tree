# minifamily fpk build script (Feiniu fnOS app package)
# Usage: powershell -ExecutionPolicy Bypass -File build-fpk.ps1
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path      # mini-family/
$FpkDir = Join-Path $Root 'fpk'
$Dist = Join-Path $Root 'dist'
$Version = '1.2.2'
$Fnpack = 'D:\dev\Codes\zhujiang.code\.tools\fnpack.exe'

# 1. Sync web assets into fpk/app (server.py serves files next to itself)
$App = Join-Path $FpkDir 'app'
Copy-Item (Join-Path $Root 'index.html') $App -Force
foreach ($d in @('css', 'js')) {
  $old = Join-Path $App $d
  if (Test-Path $old) { Remove-Item $old -Recurse -Force }
  Copy-Item (Join-Path $Root $d) (Join-Path $App $d) -Recurse -Force
}
New-Item -ItemType Directory -Force -Path (Join-Path $App 'data') | Out-Null
Copy-Item (Join-Path $Root 'data\family-import.json') (Join-Path $App 'data\family-import.json') -Force
Copy-Item (Join-Path $Root 'server.py') $App -Force
Write-Host "Web assets synced to fpk/app"

# 2. Normalize cmd scripts to LF line endings (NAS bash rejects CRLF)
Get-ChildItem (Join-Path $FpkDir 'cmd') -File | ForEach-Object {
  $bytes = [System.IO.File]::ReadAllBytes($_.FullName)
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  $text = $text -replace "`r`n", "`n"
  [System.IO.File]::WriteAllText($_.FullName, $text, (New-Object System.Text.UTF8Encoding($false)))
}
Write-Host "cmd scripts normalized to LF"

# 3. Copy icons (fpk/assets/icon-{64,256}.png -> package locations)
$ImgDir = Join-Path $App 'ui\images'
New-Item -ItemType Directory -Force -Path $ImgDir | Out-Null
Copy-Item (Join-Path $FpkDir 'assets\icon-64.png') (Join-Path $FpkDir 'ICON.PNG') -Force
Copy-Item (Join-Path $FpkDir 'assets\icon-256.png') (Join-Path $FpkDir 'ICON_256.PNG') -Force
Copy-Item (Join-Path $FpkDir 'assets\icon-64.png') (Join-Path $ImgDir 'icon-64.png') -Force
Copy-Item (Join-Path $FpkDir 'assets\icon-256.png') (Join-Path $ImgDir 'icon-256.png') -Force
Write-Host "Icons copied"

# 4. Pack with fnpack (unsigned, for manual install on NAS)
Push-Location $Root
& $Fnpack build --nosign -d $FpkDir
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "fnpack build failed" }

# 5. Locate produced fpk and move it into dist
$Produced = Get-ChildItem $FpkDir -Filter *.fpk -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $Produced) { $Produced = Get-ChildItem $Root -Filter *.fpk | Sort-Object LastWriteTime -Descending | Select-Object -First 1 }
if (-not $Produced) { throw "fpk not found after build" }

New-Item -ItemType Directory -Force -Path $Dist | Out-Null
$Target = Join-Path $Dist "minifamily_v$Version.fpk"
Move-Item $Produced.FullName $Target -Force
Write-Host "=== Build done ==="
Get-Item $Target | Select-Object FullName, Length
