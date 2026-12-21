# One-shot APK build script (aapt + javac + d8 + apksigner, no Gradle needed)
# Usage: powershell -ExecutionPolicy Bypass -File build-apk.ps1
$ErrorActionPreference = 'Stop'

# Android SDK location (shared with web-calendar, run its setup first if missing)
$SdkRoot = 'D:\dev\Codes\zhujiang.code\.android-sdk'
$JavaHome = 'C:\Users\Administrator\AppData\Roaming\Trae CN\User\globalStorage\pleiades.java-extension-pack-jdk\java\21'

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path   # android dir
$Out = Join-Path $Root 'build'
$Dist = Join-Path (Split-Path -Parent $Root) 'dist'
$BT = Join-Path $SdkRoot 'build-tools\34.0.0'
$AndroidJar = Join-Path $SdkRoot 'platforms\android-34\android.jar'

$env:JAVA_HOME = $JavaHome
$env:PATH = "$JavaHome\bin;$env:PATH"

New-Item -ItemType Directory -Force -Path "$Out\obj", "$Out\dex", $Dist | Out-Null

# 1. Sync web assets into assets/www (source of truth: mini-family root)
$WebRoot = Split-Path -Parent $Root
$Assets = Join-Path $Out 'assets\www'
if (Test-Path $Assets) { Remove-Item $Assets -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Assets | Out-Null
Copy-Item (Join-Path $WebRoot 'index.html') $Assets -Force
Copy-Item (Join-Path $WebRoot 'css') "$Assets\css" -Recurse -Force
Copy-Item (Join-Path $WebRoot 'js') "$Assets\js" -Recurse -Force

# 2. Compile Java -> class -> dex
Write-Host "Compiling MainActivity..."
javac --release 8 -parameters -encoding UTF-8 -classpath $AndroidJar -d "$Out\obj" (Join-Path $Root 'java\com\zhujiang\minifamily\MainActivity.java')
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

# 5. Align + sign
$Aligned = Join-Path $Out 'aligned.apk'
& "$BT\zipalign.exe" -f 4 $Unsigned $Aligned

$Keystore = Join-Path $Out 'debug.keystore'
if (!(Test-Path $Keystore)) {
  Write-Host "Generating signing key..."
  keytool -genkeypair -keystore $Keystore -alias family `
    -storepass family123 -keypass family123 `
    -dname "CN=Mini Family" -keyalg RSA -keysize 2048 -validity 10000
}
$Apk = Join-Path $Dist 'mini-family-v1.2.0.apk'
& "$BT\apksigner.bat" sign --ks $Keystore --ks-pass pass:family123 `
    --ks-key-alias family --out $Apk $Aligned

Write-Host "=== Build done ==="
Get-Item $Apk | Select-Object FullName, Length
