#!/usr/bin/env pwsh
$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Push-Location $repoRoot
try {
    $bloodBin = Join-Path $env:LOCALAPPDATA "Programs\Blood\bin"
    $llvmBin = "C:\Program Files\LLVM\bin"
    if (Test-Path $bloodBin) { $env:Path = "$bloodBin;$env:Path" }
    if (Test-Path $llvmBin)  { $env:Path = "$llvmBin;$env:Path" }

    if (-not $env:LIB -and (Test-Path "G:\Apps\xwin\sdk\lib\um\x86_64")) {
        $env:LIB = "G:\Apps\xwin\crt\lib\x86_64;G:\Apps\xwin\sdk\lib\ucrt\x86_64;G:\Apps\xwin\sdk\lib\um\x86_64"
    }
    if (-not $env:INCLUDE -and (Test-Path "G:\Apps\xwin\sdk\include\um")) {
        $env:INCLUDE = "G:\Apps\xwin\crt\include;G:\Apps\xwin\sdk\include\ucrt;G:\Apps\xwin\sdk\include\um;G:\Apps\xwin\sdk\include\shared;G:\Apps\xwin\sdk\include\winrt"
    }

    New-Item -ItemType Directory -Force -Path "target" | Out-Null

    Write-Host "=== CLI_EXE ==="
    $env:BLOOD_CC = $null
    & blood build transcript_cli.main --release -o target/transcript-cli.exe
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "=== APP_EXE ==="
    $env:BLOOD_CC = $null
    & blood build ssb_studio.main --release -o target/ssb-studio.exe
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    $editbin = Get-ChildItem "G:\Apps\VSBuildTools\VC\Tools\MSVC\*\bin\Hostx64\x64\editbin.exe" -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
    if ($editbin) {
        & $editbin /NOLOGO /SUBSYSTEM:WINDOWS target\ssb-studio.exe
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }

    $wv2 = "G:\Apps\webview2\x64\WebView2Loader.dll"
    if (Test-Path $wv2) {
        Copy-Item -Force $wv2 "target\WebView2Loader.dll"
    }

    Get-ChildItem target | Format-Table Name, Length, LastWriteTime -AutoSize
} finally {
    Pop-Location
}
