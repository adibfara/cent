#!/usr/bin/env bash
set -euo pipefail
export PATH="$HOME/.blood/bin:/mnt/g/Apps/llvm-linux/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"
export BLOOD_PKG_CACHE="/mnt/g/Apps/Blood/pkgs"
if [ -x /mnt/h/Projects/Web/accent/tools/clang-blood.sh ]; then
  export BLOOD_CC="/mnt/h/Projects/Web/accent/tools/clang-blood.sh"
fi
exec blood "$@"
