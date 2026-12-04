#!/usr/bin/env bash
#
# Verifies an AI image meets OfficeAssistant's AI interface. Run by hand, as a
# real AI needs a person to sign in, in the AI's own window.
#
#   ./e2e/verify.sh ghcr.io/officefloor/officeai-claude:local
#   ./e2e/verify.sh ghcr.io/officefloor/officeai-claude:local --env OFFICEAI_SIGN_IN=account
#
# The image must be in the local container cache: build it with the AI
# repository's build-image.sh, which ends by naming it, or pull it.
# Each --env is given to the AI's container, as the configuration gives it.
# VERIFY_GREP limits the run to the checks it names, such as "Signed out".
#
# The AI runs in a sandbox of its own: a new, empty home and work folder, and a
# stand in for OfficeBuild that records each call. Its names and ports differ
# from a real setup's, so a running OfficeAssistant is left alone. Everything,
# the sign in included, is removed at the end.
#
# Needs Docker and Node, and xpra to show the AI's window.

set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -lt 1 || "$1" == -* ]]; then
	echo "Name the AI image to verify, such as: ./e2e/verify.sh ghcr.io/officefloor/officeai-claude:local" >&2
	exit 2
fi
IMAGE="$1"
shift
ENVS=()
while [[ $# -gt 0 ]]; do
	if [[ "$1" == "--env" && $# -ge 2 ]]; then
		ENVS+=(--env "$2")
		shift 2
	else
		echo "Not understood: $1. Only --env NAME=VALUE may follow the image." >&2
		exit 2
	fi
done

if ! docker image inspect "$IMAGE" > /dev/null 2>&1; then
	echo "$IMAGE is not in the local container cache. Build it, or pull it, first." >&2
	exit 2
fi

NETWORK=officeai-verify
AI_CONTAINER=officeai-verify-ai
STANDIN_CONTAINER=officeai-verify-officebuild
STANDIN_IMAGE=node:22-alpine
AI_PORT=18080
CONTROL_PORT=18090
STANDIN_PORT=17979
DISPLAY_PORT=14511

TMP="$(mktemp -d)"
AI_HOME="$TMP/home"
WORK="$TMP/work"
mkdir -p "$AI_HOME" "$WORK/default"
# The containers run as their own user, which is not the user running this script
chmod 0777 "$AI_HOME" "$WORK" "$WORK/default"
XPRA_PID=""

cleanup() {
	status=$?
	if [[ $status -ne 0 ]]; then
		echo "===== The AI's log =====" >&2
		docker logs --tail 60 "$AI_CONTAINER" 2>&1 | sed 's/^/  /' >&2 || true
	fi
	if [[ -n "$XPRA_PID" ]]; then
		kill "$XPRA_PID" > /dev/null 2>&1 || true
	fi
	docker rm --force "$AI_CONTAINER" "$STANDIN_CONTAINER" > /dev/null 2>&1 || true
	docker network rm "$NETWORK" > /dev/null 2>&1 || true
	# The AI's own user wrote its sign in into the home, so a container removes it
	docker run --rm --user 0 --entrypoint rm --volume "$TMP:/verify" "$STANDIN_IMAGE" \
		-rf /verify/home /verify/work > /dev/null 2>&1 || true
	rm -rf "$TMP" || true
	if [[ $status -eq 0 ]]; then
		echo "Verified $IMAGE"
	else
		echo "$IMAGE did not pass" >&2
	fi
	exit "$status"
}
trap cleanup EXIT

# Anything left from a run that was stopped
docker rm --force "$AI_CONTAINER" "$STANDIN_CONTAINER" > /dev/null 2>&1 || true
docker network rm "$NETWORK" > /dev/null 2>&1 || true
docker network create "$NETWORK" > /dev/null

echo "Starting the stand in for OfficeBuild"
docker run --detach --name "$STANDIN_CONTAINER" \
	--network "$NETWORK" --network-alias officeassistant \
	--publish "127.0.0.1:$STANDIN_PORT:7879" \
	--volume "$PWD/e2e/verify/standin-mcp.mjs:/standin-mcp.mjs:ro" \
	"$STANDIN_IMAGE" node /standin-mcp.mjs > /dev/null

echo "Starting $IMAGE"
docker run --detach --name "$AI_CONTAINER" \
	--network "$NETWORK" --network-alias officeassistant-ai \
	--publish "127.0.0.1:$AI_PORT:8080" \
	--publish "127.0.0.1:$CONTROL_PORT:8090" \
	--publish "127.0.0.1:$DISPLAY_PORT:14500" \
	--env "OFFICEBUILD_MCP_URL=http://officeassistant:7879/mcp" \
	--env "OFFICEASSISTANT_WORK=/work" \
	"${ENVS[@]}" \
	--volume "$AI_HOME:/home/assistant" \
	--volume "$WORK:/work" \
	"$IMAGE" > /dev/null

STATUS=""
for _ in $(seq 1 120); do
	if STATUS=$(curl --silent --fail "http://127.0.0.1:$AI_PORT/api/status" 2> /dev/null); then
		break
	fi
	STATUS=""
	sleep 1
done
if [[ -z "$STATUS" ]]; then
	echo "$IMAGE did not answer on its interface within 2 minutes" >&2
	exit 1
fi
for _ in $(seq 1 30); do
	if curl --silent --fail "http://127.0.0.1:$STANDIN_PORT/record" > /dev/null 2>&1; then
		break
	fi
	sleep 1
done

PROVIDER=$(node -e 'console.log(JSON.parse(process.argv[1]).provider ?? "")' "$STATUS")
CONTROL=""
if [[ "$PROVIDER" == "mock" ]]; then
	# The mock is scripted through its control port, and has no window
	CONTROL="http://127.0.0.1:$CONTROL_PORT"
elif command -v xpra > /dev/null; then
	echo "Showing the AI's window"
	xpra attach "tcp://127.0.0.1:$DISPLAY_PORT" > "$TMP/xpra.log" 2>&1 &
	XPRA_PID=$!
else
	echo "xpra is not installed, so the AI's window can not be shown here." >&2
fi

cd e2e
VERIFY_AI_URL="http://127.0.0.1:$AI_PORT" \
	VERIFY_STANDIN_URL="http://127.0.0.1:$STANDIN_PORT" \
	VERIFY_CONTROL_URL="$CONTROL" \
	VERIFY_CONTAINER="$AI_CONTAINER" \
	VERIFY_WORK="$WORK" \
	VERIFY_DISPLAY="tcp://127.0.0.1:$DISPLAY_PORT" \
	pnpm exec playwright test --project=verify ${VERIFY_GREP:+--grep "$VERIFY_GREP"}
