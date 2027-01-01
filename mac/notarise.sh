#!/usr/bin/env bash
#
# Has Apple check the app or disk image, then attaches Apple's answer to it, so
# the Mac opens it without asking Apple online.
#
# Usage: mac/notarise.sh <app or disk image>
# Needs APPLE_ID, APPLE_TEAM_ID and APPLE_APP_PASSWORD.

set -euo pipefail
AUTH=(--apple-id "$APPLE_ID" --team-id "$APPLE_TEAM_ID" --password "$APPLE_APP_PASSWORD")
WORK="$(mktemp -d)"
SEND="$1"
if [[ -d "$1" ]]; then
	SEND="$WORK/notarise.zip"
	ditto -c -k --keepParent "$1" "$SEND"
fi

# Its id is shown at once, so a submission still being checked can be followed
xcrun notarytool submit "$SEND" "${AUTH[@]}" --output-format json > "$WORK/submit.json"
ID="$(plutil -extract id raw "$WORK/submit.json")"
echo "Sent $1 to Apple as submission $ID"

# Waits at most an hour, then asks Apple where it is, as notarytool can succeed
# even when Apple refuses it
xcrun notarytool wait "$ID" "${AUTH[@]}" --timeout 1h || true
xcrun notarytool info "$ID" "${AUTH[@]}" --output-format json > "$WORK/info.json"
STATUS="$(plutil -extract status raw "$WORK/info.json")"
case "$STATUS" in
	Accepted)
		echo "Apple accepted it" ;;
	"In Progress")
		echo "Apple is still checking submission $ID after an hour. Run this job again once it is accepted." >&2
		exit 1 ;;
	*)
		xcrun notarytool log "$ID" "${AUTH[@]}" || true
		echo "Apple did not accept it: $STATUS" >&2
		exit 1 ;;
esac
xcrun stapler staple "$1"
xcrun stapler validate "$1"
