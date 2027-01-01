#!/usr/bin/env bash
#
# Publishes site/ to the gh-pages branch: the configuration under the current
# generation of its key, signed in configuration.json.sig beside it, and every
# other file at the top, where the configuration names it, such as
# questions.json. Every other generation's folder is kept as it is.
#
#   .github/scripts/publish-site.sh <checkout of main> <checkout of gh-pages>
#
# Environment:
#   GENERATION   The current generation, CONFIGURATION_GENERATION
#   PRIVATE_KEY  Its private key, from CONFIGURATION_PRIVATE_KEY_<generation>
#   MARK_OLDER   true only from Release, once the new program is published:
#                every older generation's configuration becomes the word
#                upgrade, so its programs ask the person to download the newest
#   MESSAGE      What the commit says
#
# The private key is written only to a file only this job can read, and is
# never printed.

set -euo pipefail
MAIN="$1"
PAGES="$2"

if [[ -z "${GENERATION:-}" ]]; then
	echo "There is no key yet. Run New key first."
	exit 1
fi
if [[ -z "${PRIVATE_KEY:-}" ]]; then
	echo "The secret CONFIGURATION_PRIVATE_KEY_$GENERATION is missing. Run New key."
	exit 1
fi

# The key, only for as long as it is needed
umask 077
KEY="$(mktemp)"
trap 'rm -f "$KEY"' EXIT
printf '%s\n' "$PRIVATE_KEY" > "$KEY"
umask 022

# Everything but the configuration, at the top
for FILE in "$MAIN"/site/*; do
	case "$(basename "$FILE")" in
		configuration.json | configuration.json.sig) ;;
		*) cp -r "$FILE" "$PAGES/" ;;
	esac
done
rm -f "$PAGES/configuration.json" "$PAGES/configuration.json.sig"

# A release may go out without the Mac download, so the page never links to one
# that is not there
MAC='https://github.com/officefloor/OfficeBootstrap/releases/latest/download/OfficeAssistant-macos.dmg'
answer() {
	curl --silent --location --head --retry 3 --output /dev/null --write-out '%{http_code}' "$1"
}
if [[ "$(answer "$MAC")" == 404 ]]; then
	# 0.2.3 and before had the program in a zip. Remove once a later one is out
	ZIP="${MAC%.dmg}.zip"
	if [[ "$(answer "$ZIP")" == 200 ]]; then
		sed -i "s|$MAC|$ZIP|" "$PAGES/index.html"
		echo "The latest release has the Mac download as a zip, so the page links to that"
	else
		sed -i "s|<a href=\"$MAC\">Mac</a>|Mac, coming soon|" "$PAGES/index.html"
		echo "The latest release has no Mac download, so the page says it is coming soon"
	fi
fi

# The configuration of the current generation, checked as the program checks it
CONFIG="$PAGES/$GENERATION/configuration.json"
mkdir -p "$PAGES/$GENERATION"
cp "$MAIN/site/configuration.json" "$CONFIG"
openssl pkeyutl -sign -inkey "$KEY" -rawin -in "$CONFIG" | base64 -w0 > "$CONFIG.sig"
PUBLIC="$(mktemp)"
SIGNATURE="$(mktemp)"
openssl pkey -in "$KEY" -pubout > "$PUBLIC"
base64 -d "$CONFIG.sig" > "$SIGNATURE"
openssl pkeyutl -verify -pubin -inkey "$PUBLIC" -rawin -in "$CONFIG" -sigfile "$SIGNATURE"
rm -f "$PUBLIC" "$SIGNATURE"

# Older generations only ask to upgrade, once there is a program to upgrade to
if [[ "${MARK_OLDER:-false}" == "true" ]]; then
	for FOLDER in "$PAGES"/[0-9]*/; do
		OLDER="$(basename "$FOLDER")"
		if [[ "$OLDER" =~ ^[0-9]+$ ]] && (( OLDER < GENERATION )) \
			&& ! grep -qx upgrade "$FOLDER/configuration.json" 2> /dev/null; then
			echo upgrade > "$FOLDER/configuration.json"
			rm -f "$FOLDER/configuration.json.sig"
			echo "Generation $OLDER now asks to upgrade"
		fi
	done
fi

cd "$PAGES"
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
git add --all
if git diff --cached --quiet; then
	echo "Already published"
	exit 0
fi
git commit --quiet --message "${MESSAGE:-Publish the site} (generation $GENERATION)"
git push --quiet origin HEAD:gh-pages
