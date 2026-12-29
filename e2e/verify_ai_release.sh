#!/usr/bin/env bash
#
# Verifies every AI image a configuration offers, one after another, before the
# configuration is published to the people using OfficeAssistant. Run by hand,
# on the release coordinator's computer, as each AI needs a person to sign in.
#
#   ./e2e/verify_ai_release.sh                      The configuration to publish, site/configuration.json
#   ./e2e/verify_ai_release.sh local/configuration.json
#
# The AI images are the configuration's containers in the ai choice. Each is
# run with the --env settings the configuration gives it, then verified by
# verify.sh, which asks for the sign in when it is needed.
#
# A released image is pulled. One not yet released is loaded from the artifact
# its repository's build of main keeps, with the GitHub command line's own sign
# in. A :local image must already be built.
#
# Every image is verified, even after one fails, and a summary ends the run.

set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG="${1:-site/configuration.json}"
if [[ ! -f "$CONFIG" ]]; then
	echo "There is no configuration at $CONFIG" >&2
	exit 2
fi

# One line for each AI: the image, then its --env settings, separated by tabs
AIS=$(node -e '
	const configuration = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
	for (const container of configuration.containers ?? []) {
		if (container.choice !== "ai") continue;
		const args = container.runArguments ?? [];
		const envs = [];
		for (let i = 0; i < args.length; i++) {
			if (args[i] === "--env" && i + 1 < args.length) envs.push(args[++i]);
			else if (args[i].startsWith("--env=")) envs.push(args[i].slice(6));
		}
		console.log([container.image, ...envs].join("\t"));
	}
' "$CONFIG")

if [[ -z "$AIS" ]]; then
	echo "$CONFIG offers no AI images, so there is nothing to verify."
	exit 0
fi

echo "AI images offered by $CONFIG:"
while IFS=$'\t' read -r IMAGE _; do
	echo "  $IMAGE"
done <<< "$AIS"
echo

# The repository building an image, by name: officeai-claude is OfficeAI_Claude,
# and officeai-openai is OfficeAI_OpenAI
repository() {
	local name="${1##*/}"
	name="${name%%:*}"
	name="${name#officeai-}"
	[[ "$name" == openai ]] && name=OpenAI
	echo "officefloor/OfficeAI_${name^}"
}

PASSED=()
FAILED=()
while IFS=$'\t' read -r -a ENTRY; do
	IMAGE="${ENTRY[0]}"
	ENVS=()
	for SETTING in "${ENTRY[@]:1}"; do
		ENVS+=(--env "$SETTING")
	done
	echo "===== $IMAGE ====="
	if [[ "$IMAGE" == *:local ]]; then
		if ! docker image inspect "$IMAGE" > /dev/null 2>&1; then
			echo "$IMAGE is not built. Build it with its repository's build-image.sh." >&2
			FAILED+=("$IMAGE, not built")
			continue
		fi
	elif ! ./e2e/fetch-image.sh "$IMAGE" "$(repository "$IMAGE")"; then
		FAILED+=("$IMAGE, not found")
		continue
	fi
	if ./e2e/verify.sh "$IMAGE" "${ENVS[@]}" < /dev/null; then
		PASSED+=("$IMAGE")
	else
		FAILED+=("$IMAGE")
	fi
	echo
done <<< "$AIS"

echo "===== Summary ====="
for IMAGE in "${PASSED[@]}"; do
	echo "  Passed  $IMAGE"
done
for IMAGE in "${FAILED[@]}"; do
	echo "  Failed  $IMAGE"
done
if [[ ${#FAILED[@]} -gt 0 ]]; then
	echo "Do not publish $CONFIG until every AI image passes."
	exit 1
fi
echo "Every AI image passed. $CONFIG may be published."
