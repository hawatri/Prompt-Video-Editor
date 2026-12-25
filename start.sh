#!/bin/sh
# Start the editor on macOS and Linux:  ./start.sh
cd "$(dirname "$0")" || exit 1
[ -d node_modules ] || ./setup.sh || exit 1
EDITOR_OPEN=1 exec npm start
