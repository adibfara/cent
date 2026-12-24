#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.blood/bin:/mnt/g/Apps/llvm-linux/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export BLOOD_PKG_CACHE="/mnt/g/Apps/Blood/pkgs"
export BLOOD_CC="/mnt/h/Projects/Web/accent/tools/clang-win-xwin.sh"
cd /mnt/h/Projects/Web/accent
echo "=== CLI_EXE ==="
blood build transcript_cli.main --release --target x86_64-pc-windows-msvc -o target/transcript-cli.exe
echo "=== APP_EXE ==="
SSB_WIN_SUBSYSTEM=WINDOWS blood build ssb_studio.main --release --target x86_64-pc-windows-msvc -o target/ssb-studio.exe
if [ -f /mnt/g/Apps/webview2/x64/WebView2Loader.dll ]; then
  cp -f /mnt/g/Apps/webview2/x64/WebView2Loader.dll target/WebView2Loader.dll
fi
ls -lh target/
