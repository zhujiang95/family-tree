# One-shot APK build script (aapt + javac + d8 + apksigner, no Gradle needed)
# Usage: powershell -ExecutionPolicy Bypass -File android\build-apk.ps1
$ErrorActionPreference = 'Stop'

# Android SDK location (shared workspace SDK)
$SdkRoot = 'D:\dev\Codes\zhujiang.code\.android-sdk'
$JavaHome = 'C:\Users\Administrator\AppData\Roaming\Trae CN\User\globalStorage\pleiades.java-extension-pack-jdk\java\21'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path   # android dir
$Proj = Split-Path -Parent $Root                          # mini-family project root
$Out = Join-Path $Root 'build'
$Dist = Join-Path (Split-Path -Parent $Proj) '.dist\app'   # 工作区 .dist/app（2026-12-25 产物规范）
$BT = Join-Path $SdkRoot 'build-tools\34.0.0'
$AndroidJar = Join-Path $SdkRoot 'platforms\android-34\android.jar'

$env:JAVA_HOME = $JavaHome
$env:PATH = "$JavaHome\bin;$env:PATH"

New-Item -ItemType Directory -Force -Path "$Out\obj", "$Out\dex", $Dist | Out-Null

# 1. Sync web assets into assets/www (host page + js/css + module sources)
$Assets = Join-Path $Out 'assets\www'
if (Test-Path $Assets) { Remove-Item $Assets -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Assets | Out-Null
Copy-Item (Join-Path $Proj 'index.html') $Assets -Force
# delete-then-copy to avoid css/css, js/js nesting leftovers (assets holds dock icons)
foreach ($d in @('assets', 'css', 'js')) {
  $old = Join-Path $Assets $d
  if (Test-Path $old) { Remove-Item $old -Recurse -Force }
  Copy-Item (Join-Path $Proj $d) "$Assets\$d" -Recurse -Force
}
# sync modules from sibling projects (module projects are the single source of truth)
# keep this list identical to build-fpk.ps1
# 到期管家 expiry-mgr / 账号管家 account-vault 已于 2.0.0 合并进 belonging-mgr 并退役，不再打包
foreach ($m in @('time-calendar', 'family-tree', 'car-care', 'memo-todo',
                 'family-recipe', 'weather-pro', 'family-finance',
                 'growth-tracker', 'travel-plan', 'photo-book', 'belonging-mgr',
                 'health-center', 'contacts')) {
  $src = Join-Path (Split-Path -Parent $Proj) "$m"
  $dst = Join-Path $Assets "modules\$m"
  if (!(Test-Path $src)) { Write-Host "WARN: module source missing: $src"; continue }
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item (Join-Path $src 'index.html') $dst -Force
  foreach ($d in @('css', 'js')) {
    $sd = Join-Path $src $d
    if (Test-Path $sd) { Copy-Item $sd "$dst\$d" -Recurse -Force }
  }
}

# 2. Compile Java -> class -> dex (JDK 21: --release 8 keeps d8 happy, -parameters avoids null MethodParameters NPE)
# 2a. Generate R.java first (XjtWidgetProvider references widget layout/drawable/id resources)
New-Item -ItemType Directory -Force -Path "$Out\gen" | Out-Null
& "$BT\aapt.exe" package -f -m -J "$Out\gen" -M (Join-Path $Root 'AndroidManifest.xml') -S (Join-Path $Root 'res') -I $AndroidJar
# compile every java source under java/ (MainActivity + all widget providers + util)
$JavaSrc = (Get-ChildItem (Join-Path $Root 'java') -Recurse -Filter *.java).FullName
Write-Host ("Compiling " + $JavaSrc.Count + " java sources...")
javac --release 8 -parameters -encoding UTF-8 -classpath $AndroidJar -sourcepath "$Out\gen" -d "$Out\obj" $JavaSrc
& "$BT\d8.bat" --release --lib $AndroidJar --output "$Out\dex" (Get-ChildItem "$Out\obj" -Recurse -Filter *.class).FullName

# 3. Package manifest + assets -> unsigned APK
Write-Host "Packaging resources..."
$Unsigned = Join-Path $Out 'unsigned.apk'
& "$BT\aapt.exe" package -f -M (Join-Path $Root 'AndroidManifest.xml') `
    -S (Join-Path $Root 'res') `
    -I $AndroidJar -A (Join-Path $Out 'assets') -F $Unsigned

# 4. Add classes.dex
Push-Location "$Out\dex"
& "$BT\aapt.exe" add $Unsigned classes.dex | Out-Null
Pop-Location

# 5. Align + sign (keep debug.keystore forever, see doc/工作区开发规范.md 4.2)
$Aligned = Join-Path $Out 'aligned.apk'
& "$BT\zipalign.exe" -f 4 $Unsigned $Aligned

$Keystore = Join-Path $Out 'debug.keystore'
if (!(Test-Path $Keystore)) {
  Write-Host "Generating signing key..."
  keytool -genkeypair -keystore $Keystore -alias xiaojiating `
    -storepass xjt123456 -keypass xjt123456 `
    -dname "CN=Xiao Jia Ting" -keyalg RSA -keysize 2048 -validity 10000
}
$Manifest = Get-Content (Join-Path $Proj 'android\AndroidManifest.xml') -Raw
$VerName = if ($Manifest -match 'android:versionName="([^"]+)"') { $Matches[1] } else { '1.0.0' }
$Apk = Join-Path $Dist ('mini-family-v' + $VerName + '.apk')
& "$BT\apksigner.bat" sign --ks $Keystore --ks-pass pass:xjt123456 `
    --ks-key-alias xiaojiating --out $Apk $Aligned

# 6. Prune dist: keep only the current version's apk/idsig (workspace spec 4.2)
$ApkBase = 'mini-family-v' + $VerName
Get-ChildItem $Dist -File | Where-Object {
  ($_.Name -like 'mini-family-v*.apk' -or $_.Name -like 'mini-family-v*.apk.idsig') -and
  $_.Name -notlike ($ApkBase + '*')
} | Remove-Item -Force
Write-Host ("dist pruned: kept only " + $ApkBase + ".apk/.idsig")

Write-Host "=== Build done ==="
Get-Item $Apk | Select-Object FullName, Length
