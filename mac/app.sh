#!/usr/bin/env bash
#
# Wraps the program as Office Assistant.app, as Mac people expect, so it opens by
# itself, with its name and icon, rather than in a Terminal window.
#
# Usage: mac/app.sh <program> <version> <folder for the app>

set -euo pipefail
PROGRAM="$1"
VERSION="$2"
APP="$3/Office Assistant.app"
HERE="$(cd "$(dirname "$0")" && pwd)"

rm -rf "$APP"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$PROGRAM" "$APP/Contents/MacOS/OfficeAssistant"
chmod +x "$APP/Contents/MacOS/OfficeAssistant"
# The version is numbers only, as the Mac wants
sed "s/__VERSION__/${VERSION%%-*}/" "$HERE/Info.plist" > "$APP/Contents/Info.plist"
plutil -lint "$APP/Contents/Info.plist"

# Every size the Mac shows an icon at
ICONS="$(mktemp -d)/OfficeAssistant.iconset"
mkdir "$ICONS"
for SIZE in 16 32 128 256 512; do
	sips -z $SIZE $SIZE "$HERE/icon.png" --out "$ICONS/icon_${SIZE}x${SIZE}.png" > /dev/null
	sips -z $((SIZE * 2)) $((SIZE * 2)) "$HERE/icon.png" --out "$ICONS/icon_${SIZE}x${SIZE}@2x.png" > /dev/null
done
iconutil --convert icns --output "$APP/Contents/Resources/OfficeAssistant.icns" "$ICONS"
echo "Made $APP"
