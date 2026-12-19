#!/usr/bin/env bash
#
# Checks every image the configuration pins is released, as development may pin
# the next versions before they are.
#
#   .github/scripts/images-released.sh [configuration]
#
# Run by Release and Site before anything is published.

set -euo pipefail
CONFIG="${1:-site/configuration.json}"

for IMAGE in $(jq -r '.containers[] | select(.pull) | .image' "$CONFIG"); do
	if ! docker manifest inspect "$IMAGE" > /dev/null 2>&1; then
		echo "$IMAGE is not released. Release it before publishing the configuration."
		exit 1
	fi
	echo "$IMAGE is released"
done
