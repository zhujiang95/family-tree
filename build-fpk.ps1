# mini-family fpk build script (Feiniu fnOS app package)
# Usage: powershell -ExecutionPolicy Bypass -File build-fpk.ps1
$ErrorActionPreference = 'Stop'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path      # mini-family/
$FpkDir = Join-Path $Root 'fpk'
$Dist = Join-Path (Split-Path -Parent $Root) '.dist\app'   # 工作区 .dist/app（2026-12-25 产物规范）
$WsRoot = Split-Path -Parent $Root                            # workspace root
$Fnpack = Join-Path $WsRoot '.tools\fnpack.exe'

# 0. Generate default OTA source config shipped inside the fpk:
#    server.py 启动时若数据目录无 ota_cfg.json 则拷入此默认（已有配置不覆盖，见 seed_ota_cfg）
#    proxy 为 Release 资产下载加速前缀；GitHub API 检查始终直连
$OtaDefault = @{ repo = 'zhujiang95/mini-family'; proxy = 'https://ghfast.top/'; channel = 'stable' }
$OtaJson = $OtaDefault | ConvertTo-Json -Compress
New-Item -ItemType Directory -Force -Path (Join-Path $FpkDir 'app') | Out-Null
[System.IO.File]::WriteAllText((Join-Path $FpkDir 'app\ota_cfg.default.json'), $OtaJson,
  (New-Object System.Text.UTF8Encoding($false)))
Write-Host "OTA default config generated (repo $($OtaDefault.repo))"

# 1. Sync host web assets into fpk/app/www
$Www = Join-Path $FpkDir 'app\www'
if (Test-Path $Www) { Remove-Item $Www -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Www | Out-Null
Copy-Item (Join-Path $Root 'index.html') $Www -Force
Copy-Item (Join-Path $Root 'import.html') $Www -Force   # data import tool page (served at /import.html)
foreach ($d in @('css', 'js')) {
  $old = Join-Path $Www $d
  if (Test-Path $old) { Remove-Item $old -Recurse -Force }
  Copy-Item (Join-Path $Root $d) "$Www\$d" -Recurse -Force
}
$AssetsDir = Join-Path $Www 'assets'
if (Test-Path $AssetsDir) { Remove-Item $AssetsDir -Recurse -Force }
Copy-Item (Join-Path $Root 'assets') $AssetsDir -Recurse -Force

# 2. Sync module sources from sibling projects (single source of truth)
# 到期管家 expiry-mgr / 账号管家 account-vault 已于 2.0.0 合并进 belonging-mgr 并退役：
# 不再打包；其历史 JSON（ex_items_v1 / av_vault_v1）由 belonging-mgr 迁移 + 主页兼容读取兜底。
foreach ($m in @('time-calendar', 'family-tree', 'car-care', 'memo-todo',
                 'family-recipe', 'weather-pro', 'family-finance',
                 'growth-tracker', 'travel-plan', 'photo-book', 'belonging-mgr',
                 'health-center', 'contacts')) {
  $src = Join-Path $WsRoot $m
  $dst = Join-Path $Www "modules\$m"
  if (!(Test-Path $src)) { Write-Host "WARN: module source missing: $src"; continue }
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item (Join-Path $src 'index.html') $dst -Force
  foreach ($d in @('css', 'js')) {
    $sd = Join-Path $src $d
    if (Test-Path $sd) { Copy-Item $sd "$dst\$d" -Recurse -Force }
  }
}
Write-Host "Web assets synced to fpk/app/www (host + modules)"

# www/version.txt：NAS 端本机版本标识（server.py local_web_version() 读它做 OTA 对比；
# 不写则显示 unknown，永远提示更新甚至被 GitHub 上的旧版降级）
$FpkVer = @((Get-Content (Join-Path $FpkDir 'manifest') | Where-Object { $_ -match '^version=(.+?)\s*$' }) -replace '^version=', '')[0].Trim()
[System.IO.File]::WriteAllText((Join-Path $Www 'version.txt'), ($FpkVer + "`r`n"), (New-Object System.Text.UTF8Encoding($false)))
Write-Host "www version stamped: $FpkVer"

# 1.5 Embed OTA package: copy the dist APK matching the manifest version into www/apk and
# write www/version.json so installed phones can detect/download updates from this NAS.
# Run android\build-apk.ps1 BEFORE this script, otherwise the OTA package is skipped.
$ApkManifest = Get-Content (Join-Path $Root 'android\AndroidManifest.xml') -Raw
$ApkVerName = if ($ApkManifest -match 'android:versionName="([^"]+)"') { $Matches[1] } else { '' }
$ApkVerCode = if ($ApkManifest -match 'android:versionCode="(\d+)"') { $Matches[1] } else { '' }
if ($ApkVerName -and $ApkVerCode) {
  $ApkName = 'mini-family-v' + $ApkVerName + '.apk'
  $ApkSrc = Join-Path $Dist $ApkName
  $ApkDir = Join-Path $Www 'apk'
  if (Test-Path $ApkSrc) {
    if (Test-Path $ApkDir) { Remove-Item $ApkDir -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $ApkDir | Out-Null
    Copy-Item $ApkSrc (Join-Path $ApkDir $ApkName) -Force
    # whatsnew.txt（多行更新说明）随 version.json 发布；无此文件则不写字段，弹窗退回一句话文案
    $Obj = @{ versionCode = [int]$ApkVerCode; versionName = $ApkVerName; apkUrl = 'apk/' + $ApkName }
    $WhatsnewPath = Join-Path $Root 'fpk\whatsnew.txt'
    if (Test-Path $WhatsnewPath) {
      $Whatsnew = ((Get-Content $WhatsnewPath -Raw -Encoding UTF8) -replace "`r`n", "`n").Trim()
      if ($Whatsnew) { $Obj.whatsnew = $Whatsnew }
    }
    $Json = $Obj | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText((Join-Path $Www 'version.json'), $Json, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "OTA package embedded: $ApkName (versionCode $ApkVerCode)"
  } else {
    Write-Host "WARN: OTA APK missing ($ApkName); run android\build-apk.ps1 first. version.json not written."
  }
} else {
  Write-Host "WARN: cannot read version from android\AndroidManifest.xml; OTA package skipped."
}

# 3. Normalize cmd scripts to LF line endings (NAS bash rejects CRLF)
Get-ChildItem (Join-Path $FpkDir 'cmd') -File | ForEach-Object {
  $bytes = [System.IO.File]::ReadAllBytes($_.FullName)
  $text = [System.Text.Encoding]::UTF8.GetString($bytes)
  $text = $text -replace "`r`n", "`n"
  [System.IO.File]::WriteAllText($_.FullName, $text, (New-Object System.Text.UTF8Encoding($false)))
}
Write-Host "cmd scripts normalized to LF"

# 4. Generate icons (assets/logo/icon-64.png / icon-256.png -> fpk ICON.PNG / ICON_256.PNG)
Copy-Item (Join-Path $Root 'assets\logo\icon-64.png') (Join-Path $FpkDir 'ICON.PNG') -Force
Copy-Item (Join-Path $Root 'assets\logo\icon-256.png') (Join-Path $FpkDir 'ICON_256.PNG') -Force
$ImgDir = Join-Path $FpkDir 'app\ui\images'
New-Item -ItemType Directory -Force -Path $ImgDir | Out-Null
Copy-Item (Join-Path $Root 'assets\logo\icon-64.png') (Join-Path $ImgDir 'icon-64.png') -Force
Copy-Item (Join-Path $Root 'assets\logo\icon-256.png') (Join-Path $ImgDir 'icon-256.png') -Force
Write-Host "Icons copied"

# 5. Pack with fnpack (unsigned, for manual install on NAS)
Push-Location $Root
& $Fnpack build --nosign -d $FpkDir
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "fnpack build failed" }

# 5.5 Self-embed the fpk into www/apk, then repack:
# server.py 启动/热更新检查时会把 www/apk 下的 *.apk/*.fpk 归档进 NAS「应用文件」区
# 数据目录 installers/，因此把整包 fpk 也随包带上去，备份数据目录即含全部历史安装包。
$Ver = ((Get-Content (Join-Path $FpkDir 'manifest') | Where-Object { $_ -match '^version=(.+?)\s*$' }) -replace '^version=', '')
$FpkName = 'mini-family_v' + $Ver + '.fpk'
$Produced = @(Get-ChildItem $FpkDir -Filter *.fpk -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)[0]
if (-not $Produced) { $Produced = @(Get-ChildItem $Root -Filter *.fpk | Sort-Object LastWriteTime -Descending)[0] }
if (-not $Produced) { throw "fpk not found after build" }
New-Item -ItemType Directory -Force -Path (Join-Path $Www 'apk') | Out-Null
Copy-Item $Produced.FullName (Join-Path (Join-Path $Www 'apk') $FpkName) -Force
Move-Item $Produced.FullName (Join-Path $Dist $FpkName) -Force   # 移出源目录避免二次打包嵌套
Write-Host "Self-embedded $FpkName into www/apk, repacking..."
Push-Location $Root
& $Fnpack build --nosign -d $FpkDir
Pop-Location
if ($LASTEXITCODE -ne 0) { throw "fnpack repack failed" }

# 6. Locate final fpk and move it into dist
$Produced = @(Get-ChildItem $FpkDir -Filter *.fpk -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)[0]
if (-not $Produced) { $Produced = @(Get-ChildItem $Root -Filter *.fpk | Sort-Object LastWriteTime -Descending)[0] }
if (-not $Produced) { throw "fpk not found after repack" }

New-Item -ItemType Directory -Force -Path $Dist | Out-Null
$Target = Join-Path $Dist $FpkName
Move-Item $Produced.FullName $Target -Force

# 7. Prune dist: keep only the current version's installers (apk/idsig + this fpk)
$ApkBase = 'mini-family-v' + $ApkVerName
Get-ChildItem $Dist -File | Where-Object {
  ($_.Name -like 'mini-family-v*.apk' -or $_.Name -like 'mini-family-v*.apk.idsig' -or
   $_.Name -like 'mini-family_v*.fpk') -and
  $_.Name -notlike ($ApkBase + '*') -and $_.Name -ne $FpkName
} | Remove-Item -Force
Write-Host "dist pruned: kept only current-version installers"
Write-Host "=== Build done ==="
Get-Item $Target | Select-Object FullName, Length
