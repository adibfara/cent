#!/usr/bin/env bash
for arg in "$@"; do
  if [ "$arg" = "--version" ]; then
    exec /mnt/g/Apps/llvm-linux/bin/clang "$@"
  fi
done
EXTRA_LD=()
if [ "${SSB_WIN_SUBSYSTEM:-}" = "WINDOWS" ]; then
  EXTRA_LD+=("-Wl,/SUBSYSTEM:WINDOWS,/ENTRY:mainCRTStartup")
fi
exec /mnt/g/Apps/llvm-linux/bin/clang \
  -target x86_64-pc-windows-msvc \
  -fuse-ld=lld \
  -Qunused-arguments \
  -Wno-unused-command-line-argument \
  -resource-dir /usr/lib/clang/19 \
  -isystem /usr/include/xwin/crt/include \
  -isystem /usr/include/xwin/sdk/include/ucrt \
  -isystem /usr/include/xwin/sdk/include/um \
  -isystem /usr/include/xwin/sdk/include/shared \
  -isystem /usr/include/xwin/sdk/include/winrt \
  -L/usr/include/xwin/crt/lib/x86_64 \
  -L/usr/include/xwin/sdk/lib/ucrt/x86_64 \
  -L/usr/include/xwin/sdk/lib/um/x86_64 \
  "${EXTRA_LD[@]}" \
  "$@"
