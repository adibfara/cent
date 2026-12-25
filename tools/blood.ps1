#!/usr/bin/env pwsh
$ErrorActionPreference = "Stop"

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

& blood @args
exit $LASTEXITCODE
