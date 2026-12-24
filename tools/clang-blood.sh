#!/usr/bin/env bash
exec /mnt/g/Apps/llvm-linux/bin/clang -Qunused-arguments -resource-dir /usr/lib/clang/19 -B/usr/lib/gcc/x86_64-linux-gnu/14 -L/usr/lib/gcc/x86_64-linux-gnu/14 "$@"
