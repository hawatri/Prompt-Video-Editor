#!/bin/sh
# Runs the launcher with the Node.js inside the app. Also usable from a terminal: --quit, --folder, --setup.
here="$(cd "$(dirname "$0")" && pwd)"
exec "$here/runtime/node" "$here/app/installer/launch.mjs" "$@"
