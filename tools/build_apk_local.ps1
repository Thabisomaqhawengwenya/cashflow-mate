param(
    [string]$Variant = "Release"
)

$ErrorActionPreference = "Stop"

Write-Host "=== CASHFLOW MATE LOCAL APK BUILDER ===" -ForegroundColor Cyan

# 1. Resolve JDK from Android Studio JBR
$javaHome = "C:\Program Files\Android\Android Studio\jbr"
if (-not (Test-Path $javaHome)) {
    throw "Java home directory not found at $javaHome"
}
$env:JAVA_HOME = $javaHome
$env:PATH = "$javaHome\bin;$env:PATH"

# 2. Resolve Android SDK
$sdkHome = "C:\Users\Maqhawe T Ngwenya\AppData\Local\Android\Sdk"
if (-not (Test-Path $sdkHome)) {
    throw "Android SDK not found at $sdkHome"
}
$env:ANDROID_HOME = $sdkHome
$env:ANDROID_SDK_ROOT = $sdkHome
$env:PATH = "$sdkHome\platform-tools;$sdkHome\build-tools\36.0.0;$env:PATH"

Write-Host "Java Version:" -ForegroundColor Green
& java -version

Write-Host "`nAndroid SDK: $sdkHome" -ForegroundColor Green

# 3. Target Android project directory
$androidDir = Join-Path $PSScriptRoot "..\my-app\android"
if (-not (Test-Path $androidDir)) {
    Write-Host "Native android project not found. Running expo prebuild..." -ForegroundColor Yellow
    Push-Location (Join-Path $PSScriptRoot "..\my-app")
    npx expo prebuild -p android --no-install
    Pop-Location
}

# 4. Run Gradle Build
Push-Location $androidDir
Write-Host "`nRunning Gradle assemble$Variant..." -ForegroundColor Cyan

$gradleCmd = ".\gradlew.bat"
& $gradleCmd "assemble$Variant" --no-daemon

if ($LASTEXITCODE -ne 0) {
    Pop-Location
    throw "Gradle build failed with exit code $LASTEXITCODE"
}
Pop-Location

# 5. Locate Output APK
$outputApk = Join-Path $androidDir "app\build\outputs\apk\$($Variant.ToLower())\app-$($Variant.ToLower()).apk"
if (-not (Test-Path $outputApk)) {
    $candidates = Get-ChildItem (Join-Path $androidDir "app\build\outputs\apk") -Filter "*.apk" -Recurse
    if ($candidates.Count -gt 0) {
        $outputApk = $candidates[0].FullName
    } else {
        throw "Could not locate compiled APK in $androidDir\app\build\outputs\apk"
    }
}

# 6. Copy to root directory for easy access
$targetApk = Join-Path $PSScriptRoot "..\CashFlow-Mate-v1.3.0-$($Variant.ToLower()).apk"
Copy-Item -Path $outputApk -Destination $targetApk -Force

$item = Get-Item $targetApk
$hash = (Get-FileHash -Path $targetApk -Algorithm SHA256).Hash

Write-Host "`n========================================================" -ForegroundColor Green
Write-Host "SUCCESS! Local APK Generated:" -ForegroundColor Green
Write-Host "File : $($item.FullName)" -ForegroundColor White
Write-Host "Size : $([math]::Round($item.Length / 1MB, 2)) MB ($($item.Length) bytes)" -ForegroundColor White
Write-Host "SHA256: $hash" -ForegroundColor White
Write-Host "========================================================" -ForegroundColor Green
