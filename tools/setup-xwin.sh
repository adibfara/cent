#!/usr/bin/env bash
set -euo pipefail
mkdir -p /mnt/g/Apps/xwin-bin /mnt/g/Apps/xwin-cache /mnt/g/Apps/xwin
cd /mnt/g/Apps/xwin-bin
URL="$(curl -fsSL https://api.github.com/repos/Jake-Shadle/xwin/releases/latest | grep -oE 'https://[^"]+x86_64-unknown-linux-musl\.tar\.gz' | head -n 1)"
echo "Downloading $URL"
curl -fSL -o xwin.tar.gz "$URL"
tar -xzf xwin.tar.gz --strip-components=1
rm -f xwin.tar.gz
./xwin --version
./xwin --accept-license --cache-dir /mnt/g/Apps/xwin-cache splat --output /mnt/g/Apps/xwin
rm -rf /mnt/g/Apps/xwin-cache
ls -la /mnt/g/Apps/xwin
echo "XWIN_DONE"
