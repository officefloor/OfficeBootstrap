#!/usr/bin/env bash
#
# Runs OfficeAssistant end to end with the deterministic mock AI, building an
# application through OfficeAssistant's page with Playwright.
#
#   ./e2e/run.sh
#
# Uses the locally built images by default. Set these to use published images:
#
#   OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:edge \
#   OFFICEAI_MOCK_IMAGE=ghcr.io/officefloor/officeai-mock:edge ./e2e/run.sh
#
# Needs Docker, Node, and the native OfficeBootstrap program at
# target/officebootstrap.
# The test uses its own network, containers, folders and ports, so it does not
# touch a running OfficeAssistant.

set -euo pipefail
cd "$(dirname "$0")/.."

ASSISTANT_IMAGE="${OFFICEASSISTANT_IMAGE:-ghcr.io/officefloor/officeassistant:local}"
MOCK_IMAGE="${OFFICEAI_MOCK_IMAGE:-ghcr.io/officefloor/officeai-mock:local}"
MOCK_REPO="${OFFICEAI_MOCK_REPO:-$HOME/OfficeAI_Mock}"
OFFICEBOOTSTRAP="${OFFICEBOOTSTRAP:-./target/officebootstrap}"

if [[ ! -x "$OFFICEBOOTSTRAP" ]]; then
	echo "Build OfficeBootstrap first: mvn -Pnative package" >&2
	exit 1
fi

TMP="$(mktemp -d)"
USER_FOLDER="$TMP/user"
DEV_FOLDER="$TMP/dev"
CONFIG="$TMP/configuration.json"
SETTINGS="$HOME/.officeassistant"
BACKUP="$TMP/officeassistant-settings"
mkdir -p "$USER_FOLDER" "$DEV_FOLDER"
# The containers run as their own user, which is not the user running this script
chmod 0777 "$USER_FOLDER" "$DEV_FOLDER"
if [[ -d "$SETTINGS" ]]; then
	cp -a "$SETTINGS" "$BACKUP"
fi

cleanup() {
	status=$?
	if [[ $status -ne 0 ]]; then
		echo "===== OfficeAssistant log =====" >&2
		docker logs --tail 80 officeassistant-e2e 2>&1 || true
		echo "===== Mock AI log =====" >&2
		docker logs --tail 80 officeassistant-ai-e2e 2>&1 || true
	fi
	docker rm --force officeassistant-e2e officeassistant-ai-e2e > /dev/null 2>&1 || true
	docker network rm officeassistant-e2e > /dev/null 2>&1 || true
	rm -rf "$SETTINGS"
	if [[ -d "$BACKUP" ]]; then
		cp -a "$BACKUP" "$SETTINGS"
	fi
	rm -rf "$TMP"
}
trap cleanup EXIT

# Images
if [[ "$ASSISTANT_IMAGE" == *:local ]]; then
	"$HOME/OfficeAssistant/build-image.sh"
else
	docker pull "$ASSISTANT_IMAGE"
fi
if [[ "$MOCK_IMAGE" == *:local ]]; then
	"$MOCK_REPO/build-image.sh"
else
	docker pull "$MOCK_IMAGE"
fi

# Only this test's containers and network
docker rm --force officeassistant-e2e officeassistant-ai-e2e > /dev/null 2>&1 || true
docker network rm officeassistant-e2e > /dev/null 2>&1 || true

# The configuration with this test's folders and images
sed \
	-e "s|__USER__|$USER_FOLDER|g" \
	-e "s|__DEV__|$DEV_FOLDER|g" \
	-e "s|__ASSISTANT_IMAGE__|$ASSISTANT_IMAGE|g" \
	-e "s|__MOCK_IMAGE__|$MOCK_IMAGE|g" \
	e2e/build/configuration.template.json > "$CONFIG"

# Start OfficeAssistant and the mock through the native program
"$OFFICEBOOTSTRAP" --config "$CONFIG" --console

# Wait for both to answer
for _ in $(seq 1 60); do
	if curl --fail --silent http://127.0.0.1:17878/api/status > /dev/null \
		&& curl --fail --silent http://127.0.0.1:14502/health > /dev/null; then
		break
	fi
	sleep 1
done
curl --fail --silent http://127.0.0.1:17878/api/status > /dev/null
curl --fail --silent http://127.0.0.1:14502/health > /dev/null

# Build an application through OfficeAssistant's page
(
	cd e2e
	if [[ ! -d node_modules ]]; then
		npm ci
	fi
	npx playwright install chromium
	OFFICEASSISTANT_URL=http://127.0.0.1:17878 \
	OFFICEAI_MOCK_CONTROL_URL=http://127.0.0.1:14502 \
	OFFICEASSISTANT_DEV="$DEV_FOLDER" \
		npx playwright test --project=build
)

echo
echo "End to end test passed."
