#!/usr/bin/env bash
#
# Tries the disk image as a person does: opens it, puts the app in Applications
# and opens that, then checks its setup page is there. Only for a throwaway Mac.
#
# Usage: mac/try.sh <disk image>

set -euo pipefail
[[ -n "${GITHUB_ACTIONS:-}" ]] || { echo "Only for a throwaway Mac" >&2; exit 1; }
APP="/Applications/Office Assistant.app"
hdiutil attach "$1" -nobrowse
ls -la "/Volumes/Office Assistant"
[[ "$(readlink '/Volumes/Office Assistant/Applications')" == /Applications ]]
ditto "/Volumes/Office Assistant/Office Assistant.app" "$APP"
hdiutil detach "/Volumes/Office Assistant"

HOME_TRIED="$(mktemp -d)"
open "$APP" --args "-Duser.home=$HOME_TRIED"
for _ in $(seq 30); do
	if [[ -s "$HOME_TRIED/.officeassistant/running" ]]; then
		ADDRESS="$(head -n 1 "$HOME_TRIED/.officeassistant/running")"
		if curl --silent --fail "$ADDRESS" | grep -q '<title>.*Office Assistant'; then
			echo "The app opened from Applications shows its setup page"
			pkill -f "$APP/Contents/MacOS/OfficeAssistant" || true
			exit 0
		fi
	fi
	sleep 2
done
echo "The app did not show its setup page" >&2
ls -la "$HOME_TRIED" "$HOME_TRIED/.officeassistant" >&2 || true
exit 1
