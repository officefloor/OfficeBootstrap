#!/usr/bin/env bash
#
# Puts a pinned image into the local container cache, for the end to end tests.
#
#   ./e2e/fetch-image.sh ghcr.io/officefloor/officeassistant:0.1.1 officefloor/OfficeAssistant
#
#   Released:      pulled from GitHub's container registry
#   Not released:  loaded from the newest artifact of the repository's builds of
#                  main, named such as officeassistant-0.1.1
#   Neither:       fails. Run the repository's Image workflow by hand on main to
#                  build the artifact again
#
# Checks for a release first, as an artifact built before the release may still
# be kept. Needs GH_TOKEN able to read the repository's Actions artifacts, as a
# workflow's own token reads only its own repository's.

set -euo pipefail

IMAGE="$1"
REPOSITORY="$2"
NAME="${IMAGE##*/}"
ARTIFACT="${NAME/:/-}"

if docker manifest inspect "$IMAGE" > /dev/null 2>&1; then
	echo "$IMAGE is released. Pulling it."
	docker pull --quiet "$IMAGE" > /dev/null
	exit 0
fi

ID=$(gh api "repos/$REPOSITORY/actions/artifacts?name=$ARTIFACT&per_page=100" \
	--jq '[.artifacts[] | select(.expired == false and .workflow_run.head_branch == "main")] | sort_by(.created_at) | last | .id // empty')
if [[ -z "$ID" ]]; then
	echo "$IMAGE is not released, and no build of main in $REPOSITORY has kept it." >&2
	echo "Run the Image workflow by hand on main in $REPOSITORY, then run this again." >&2
	exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
gh api "repos/$REPOSITORY/actions/artifacts/$ID/zip" > "$TMP/image.zip"
unzip -q "$TMP/image.zip" -d "$TMP"
docker load --quiet --input "$TMP/image.tar" > /dev/null
if ! docker image inspect "$IMAGE" > /dev/null 2>&1; then
	echo "The artifact $ARTIFACT in $REPOSITORY does not hold $IMAGE" >&2
	exit 1
fi
echo "$IMAGE is not released. Loaded it from the build of main in $REPOSITORY."
