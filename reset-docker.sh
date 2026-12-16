#!/usr/bin/env bash
#
# Removes the Docker containers OfficeAssistant runs on this computer, and its
# network, so the next ./try.sh --local starts them afresh. For trying it from
# a clean start while developing. Never run by OfficeBootstrap.
#
# Usage: reset-docker.sh [--registry]
#
# Removes OfficeAssistant's container, the AI's, the registry of packages built
# on this computer, and the AWS Emulator and PostgreSQL containers the tests
# and local runs start, PostgreSQL standing in for the application's DSQL. The
# registry's packages are kept in its volume, so they are there when it starts
# again. --registry removes them too, so put OfficeCloud's Vite plugin back
# after with ~/OfficeCloud/frontend/vite-plugin/install-local.sh.
#
# Keeps the images built on this computer, and the folders of settings and
# applications in ~/.officefloor, so nothing built or written is lost. Lists
# what it removes, and asks before removing it.

set -euo pipefail

REGISTRY="${1:-}"
if [[ -n "$REGISTRY" && "$REGISTRY" != "--registry" ]]; then
	echo "Usage: $0 [--registry]" >&2
	exit 1
fi
ENGINE="${CONTAINER_ENGINE:-docker}"
NETWORK=officeassistant
VOLUME=officeassistant-registry

# Only OfficeAssistant's own, never another project's containers
mapfile -t CONTAINERS < <("$ENGINE" ps -a --format '{{.Names}}' \
	| grep -E '^(officeassistant|officeassistant-ai|officeassistant-registry|officecloud-aws-emulator-[0-9]+|officecloud-postgres-[0-9]+)$' || true)
HAS_NETWORK="$("$ENGINE" network ls --format '{{.Name}}' | grep -x "$NETWORK" || true)"
HAS_VOLUME=""
if [[ "$REGISTRY" == "--registry" ]]; then
	HAS_VOLUME="$("$ENGINE" volume ls --format '{{.Name}}' | grep -x "$VOLUME" || true)"
fi

if [[ ${#CONTAINERS[@]} -eq 0 && -z "$HAS_NETWORK" && -z "$HAS_VOLUME" ]]; then
	echo "Nothing to remove: none of OfficeAssistant's containers are here."
	exit 0
fi
echo "This removes:"
for NAME in "${CONTAINERS[@]}"; do
	echo "  the container $NAME ($("$ENGINE" ps -a --filter "name=^${NAME}$" --format '{{.Status}}'))"
done
[[ -n "$HAS_NETWORK" ]] && echo "  the network $NETWORK"
[[ -n "$HAS_VOLUME" ]] && echo "  the registry's packages, in the volume $VOLUME"
echo "Images, and your settings and applications in ~/.officefloor, are kept."
echo
read -r -p "Remove them? Type yes: " CONFIRM
if [[ "$CONFIRM" != "yes" ]]; then
	echo "Nothing removed."
	exit 1
fi

for NAME in "${CONTAINERS[@]}"; do
	echo "Removing the container $NAME"
	"$ENGINE" rm --force "$NAME" > /dev/null
done
if [[ -n "$HAS_NETWORK" ]]; then
	echo "Removing the network $NETWORK"
	"$ENGINE" network rm "$NETWORK" > /dev/null
fi
if [[ -n "$HAS_VOLUME" ]]; then
	echo "Removing the volume $VOLUME"
	"$ENGINE" volume rm "$VOLUME" > /dev/null
fi

echo
echo "Removed. Start afresh with: ./try.sh --local"
if [[ -n "$HAS_VOLUME" ]]; then
	echo "Then put OfficeCloud's Vite plugin back with: ~/OfficeCloud/frontend/vite-plugin/install-local.sh"
fi
