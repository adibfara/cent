$ErrorActionPreference = "Stop"

$BackendDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $BackendDir

$CacheDir = Join-Path $BackendDir ".cache"
$HfHome = Join-Path $CacheDir "hf"
$HfHubCache = Join-Path $HfHome "hub"
$HfTransformersCache = Join-Path $HfHome "transformers"
$TorchHome = Join-Path $CacheDir "torch"
$PipCacheDir = Join-Path $CacheDir "pip"
$TmpDir = Join-Path $BackendDir ".tmp"

foreach ($dir in @($HfHome, $HfHubCache, $HfTransformersCache, $TorchHome, $PipCacheDir, $TmpDir)) {
    if (-not (Test-Path $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
}

$env:HF_HOME = $HfHome
$env:HUGGINGFACE_HUB_CACHE = $HfHubCache
$env:TRANSFORMERS_CACHE = $HfTransformersCache
$env:TORCH_HOME = $TorchHome
$env:PIP_CACHE_DIR = $PipCacheDir
$env:TMP = $TmpDir
$env:TEMP = $TmpDir
$env:TMPDIR = $TmpDir

$VenvPython = Join-Path $BackendDir ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPython)) {
    throw "Virtual environment Python not found at: $VenvPython"
}

Push-Location $RepoRoot
try {
    & $VenvPython -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
} finally {
    Pop-Location
}
