#!/bin/sh
# Setup for macOS and Linux:  ./setup.sh
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 22 or newer is needed first."
  if command -v brew >/dev/null 2>&1; then
    printf "Install it with Homebrew? [Y/n] "; read -r a
    case "$a" in n*|N*) exit 1 ;; *) brew install node || exit 1 ;; esac
  else
    echo "Get it from https://nodejs.org (or your system's package manager), then run ./setup.sh again."; exit 1
  fi
fi
exec node setup.mjs "$@"
