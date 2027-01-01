#!/usr/bin/env bash
#
# Puts Office Assistant.app in a disk image, beside Applications to drag it to.
#
# Usage: mac/dmg.sh <folder holding the app> <disk image>

set -euo pipefail
STAGE="$(mktemp -d)"
ditto "$1/Office Assistant.app" "$STAGE/Office Assistant.app"
ln -s /Applications "$STAGE/Applications"
rm -f "$2"
# GitHub's Macs are at times still holding the last image
for TRY in 1 2 3 4 5; do
	if hdiutil create -volname 'Office Assistant' -srcfolder "$STAGE" -fs HFS+ -format UDZO -ov "$2"; then
		exit 0
	fi
	sleep 5
done
echo "The disk image was not made" >&2
exit 1
