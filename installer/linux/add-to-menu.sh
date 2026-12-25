#!/bin/sh
# Adds the editor to your applications menu, from the folder it is in now. --remove takes it out again.
here="$(cd "$(dirname "$0")" && pwd)"
menu="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
if [ "$1" = "--remove" ]; then rm -f "$menu/prompt-video-editor.desktop"; echo "Removed from the menu."; exit; fi
mkdir -p "$menu" || exit 1
sed "s|@HERE@|$here|g" "$here/prompt-video-editor.desktop" > "$menu/prompt-video-editor.desktop" && echo "PromptVideoEditor is in your menu now."
