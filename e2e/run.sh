#!/usr/bin/env bash
#
# Runs OfficeAssistant end to end with the deterministic mock AI, building an
# application through OfficeAssistant's page with Playwright.
#
#   ./e2e/run.sh                         Every stage, stopping at the first failure
#   ./e2e/run.sh --stage released        One stage: its setup, then its tests
#   ./e2e/run.sh --from released         That stage, then every stage after it
#   ./e2e/run.sh --stage released --grep "cancelled"
#                                        One stage's setup, then only the tests named
#   ./e2e/run.sh --part 3                One of the parts GitHub runs at the same time,
#                                        in e2e/parts.json
#   ./e2e/run.sh --list                  The stages in order, with their tests
#   ./e2e/run.sh --stage released --fresh
#                                        The same, with no stage saved before
#
# Run with no stage, it then checks every status that reaches the person was
# shown by a test, in 99-coverage.spec.ts.
#
# Each stage reached is saved, and kept for the next run, so a stage is
# restored in place of the steps reaching it. --fresh removes every save
# first, so each stage is reached by its steps again. Run with no stage, every
# save is removed, as the full run proves the steps.
#
# Other arguments are given to Playwright. The tests are in stages, one file
# each in e2e/build, numbered in the order of the tree in build/stages.ts. Each
# stage wipes the environment, then runs the steps reaching it, so any stage,
# or any test of one, runs alone. See "The build test in stages" in
# e2e/README.md.
#
# Builds the images locally by default, from ~/OfficeAssistant and
# ~/OfficeAI_Mock, or the folders in OFFICEASSISTANT_REPO and OFFICEAI_MOCK_REPO.
# A local OfficeAssistant image uses what is built on this computer, as
# local/configuration.json does: the Maven repository, ~/.m2/repository, and
# the local registry of npm packages, which must be running, as OfficeCloud's
# frontend/vite-plugin/install-local.sh starts it. So everything is proven
# together before anything is published.
# Set these to use other images, already in the local container cache, as CI
# puts them with fetch-image.sh, or else pulled:
#
#   OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:0.1.0 \
#   OFFICEAI_MOCK_IMAGE=ghcr.io/officefloor/officeai-mock:0.1.0 ./e2e/run.sh
#
# Such an image seeds the first project from the template on Maven Central,
# and builds it with OfficeBuild and OfficeCloud from there. Until they are
# published, OFFICEASSISTANT_UNPUBLISHED_REPOSITORY names a Maven repository
# holding them, and the local registry gives OfficeCloud's Vite plugin, as CI
# does. The registry is used whenever it is running.
#
# Set E2E_IMAGES_BUILT=true to use the local images as they are, without
# building them again, as build-all.sh does once it has built them.
#
# Needs Docker, Node, and the native OfficeBootstrap program at
# target/officebootstrap.
# The test uses its own network, containers, folders and ports, so it does not
# touch a running OfficeAssistant. build/environment.sh starts and wipes them:
# its comments say what each stand in is.

set -euo pipefail
cd "$(dirname "$0")/.."

# The stages, by their files' names: 01-fresh.spec.ts is the stage fresh
stage_files() {
	find e2e/build -maxdepth 1 -name '[0-9][0-9]-*.spec.ts' | sort
}
stage_file() {
	local file
	file="$(stage_files | grep --extended-regexp "/[0-9]{2}-$1\.spec\.ts$" || true)"
	if [[ -z "$file" ]]; then
		echo "No stage $1. The stages are:" >&2
		stage_files | sed -E 's|.*/[0-9]{2}-(.*)\.spec\.ts$|  \1|' >&2
		exit 1
	fi
	echo "$file"
}

FILES=()
ARGS=()
FRESH=false
while [[ $# -gt 0 ]]; do
	case "$1" in
		--stage)
			FILES+=("$(stage_file "$2")")
			shift 2
			;;
		--part)
			PART="$(node e2e/parts.cjs args "$2")"
			mapfile -t PART <<< "$PART"
			shift 2
			set -- "${PART[@]}" "$@"
			;;
		--from)
			FROM="$(stage_file "$2")"
			while read -r file; do
				[[ "$file" < "$FROM" ]] || FILES+=("$file")
			done < <(stage_files)
			shift 2
			;;
		--fresh)
			FRESH=true
			shift
			;;
		--list)
			cd e2e
			exec pnpm exec playwright test --project=build --list
			;;
		*)
			ARGS+=("$1")
			shift
			;;
	esac
done
# Playwright takes files relative to e2e
FILES=("${FILES[@]/#e2e\//}")

ASSISTANT_IMAGE="${OFFICEASSISTANT_IMAGE:-ghcr.io/officefloor/officeassistant:local}"
MOCK_IMAGE="${OFFICEAI_MOCK_IMAGE:-ghcr.io/officefloor/officeai-mock:local}"
ASSISTANT_REPO="${OFFICEASSISTANT_REPO:-$HOME/OfficeAssistant}"
MOCK_REPO="${OFFICEAI_MOCK_REPO:-$HOME/OfficeAI_Mock}"
BUILD_IMAGE="${OFFICEBUILD_IMAGE:-public.ecr.aws/officefloor/officebuild:1.0.0-SNAPSHOT}"
OFFICEBOOTSTRAP="${OFFICEBOOTSTRAP:-./target/officebootstrap}"

if [[ ! -x "$OFFICEBOOTSTRAP" ]]; then
	echo "Build OfficeBootstrap first: mvn -Pnative package" >&2
	exit 1
fi

LOCAL=false
if [[ "$ASSISTANT_IMAGE" == *:local ]]; then
	LOCAL=true
fi
USE_REGISTRY=false
if curl --fail --silent --output /dev/null http://127.0.0.1:4873/-/ping; then
	USE_REGISTRY=true
elif [[ "$LOCAL" == true ]]; then
	echo "The local registry is not running. Start it with ~/OfficeCloud/frontend/vite-plugin/install-local.sh" >&2
	exit 1
fi

SETTINGS="$HOME/.officeassistant"

# The run's folder is on disk, never in /tmp, which may be held in memory, as
# each stage saved holds a copy of the projects. Only one run goes at a time,
# as the containers' names are fixed, so a folder left by a run that was
# stopped is removed, with the person's settings it kept put back first.
RUNS="${E2E_RUNS:-${XDG_CACHE_HOME:-$HOME/.cache}/officeassistant-e2e}"
mkdir -p "$RUNS"
RESTORED=false
for left in $(ls -1dtr "$RUNS"/run.* 2> /dev/null); do
	if [[ "$RESTORED" == false && -d "$left/officeassistant-settings" ]]; then
		rm -rf "$SETTINGS"
		cp -a "$left/officeassistant-settings" "$SETTINGS"
		RESTORED=true
		echo "Put back the settings kept by a run that was stopped" >&2
	fi
	# The containers' own user wrote into the folders, so a container removes them
	docker run --rm --user 0 --entrypoint rm --volume "$left:/e2e" "$ASSISTANT_IMAGE" \
		-rf /e2e/user /e2e/dev /e2e/saves > /dev/null 2>&1 || true
	rm -rf "$left"
done

# The stages saved, kept between runs. A full run removes them, as it proves
# every step.
SAVED="$RUNS/saves"
if [[ "$FRESH" == true || ( ${#FILES[@]} -eq 0 && ${#ARGS[@]} -eq 0 ) ]]; then
	# The containers' own user wrote into the saves, so a container removes them
	docker run --rm --user 0 --entrypoint rm --volume "$RUNS:/e2e" "$ASSISTANT_IMAGE" \
		-rf /e2e/saves > /dev/null 2>&1 || true
	rm -rf "$SAVED"
	echo "Starting fresh, with no stage saved" >&2
fi
mkdir -p "$SAVED"

TMP="$(mktemp -d "$RUNS/run.XXXXXXXX")"
CONFIG="$TMP/configuration.json"
BACKUP="$TMP/officeassistant-settings"
if [[ -d "$SETTINGS" ]]; then
	cp -a "$SETTINGS" "$BACKUP"
fi

# What build/environment.sh needs, here and in the tests, which wipe it
export E2E_TMP="$TMP"
export E2E_SAVED="$SAVED"
export E2E_ASSISTANT="$ASSISTANT_IMAGE"
export E2E_MOCK="$MOCK_IMAGE"
export E2E_BUILD_IMAGE="$BUILD_IMAGE"
export E2E_PROGRAM
E2E_PROGRAM="$(cd "$(dirname "$OFFICEBOOTSTRAP")" && pwd)/$(basename "$OFFICEBOOTSTRAP")"
export E2E_LOCAL="$LOCAL"
export E2E_REGISTRY="$USE_REGISTRY"
# OfficeAssistant with a fault of its own, and the key the configuration is
# signed with, so a test pins it, then the good one as a fix published would
export E2E_BROKEN_ASSISTANT="${ASSISTANT_IMAGE%:*}:broken"
export E2E_CONFIG_KEY
E2E_CONFIG_KEY="$(realpath "${OFFICEBOOTSTRAP_KEY:-target/configuration-key/private.pem}")"
# The words OfficeAssistant's page gives each status, for the coverage of the
# statuses, which is checked only once every stage has run
export E2E_WORDS="$ASSISTANT_REPO/web/src/failures.ts"
if [[ ${#FILES[@]} -eq 0 && ${#ARGS[@]} -eq 0 ]]; then
	export E2E_COVERAGE=1
fi

cleanup() {
	status=$?
	if [[ $status -ne 0 ]]; then
		# Every container's whole log is kept, as the run's folder is removed
		LOGS="${E2E_LOGS:-e2e/test-results/logs}"
		mkdir -p "$LOGS"
		for container in officeassistant-e2e officeassistant-ai-e2e officeassistant-pipeline-e2e officeassistant-aws-e2e; do
			docker logs "$container" > "$LOGS/$container.log" 2>&1 || true
		done
		echo "Each container's whole log is in $LOGS" >&2
		echo "===== OfficeAssistant log =====" >&2
		docker logs --tail 80 officeassistant-e2e 2>&1 || true
		echo "===== Mock AI log =====" >&2
		docker logs --tail 80 officeassistant-ai-e2e 2>&1 || true
		echo "===== CodePipeline stand in log =====" >&2
		docker logs --tail 80 officeassistant-pipeline-e2e 2>&1 || true
	fi
	e2e/build/environment.sh stop || true
	rm -rf "$SETTINGS"
	if [[ -d "$BACKUP" ]]; then
		cp -a "$BACKUP" "$SETTINGS"
	fi
	# The containers' own user wrote into the folders, so a container removes them
	docker run --rm --user 0 --entrypoint rm --volume "$TMP:/e2e" "$ASSISTANT_IMAGE" \
		-rf /e2e/user /e2e/dev /e2e/saves > /dev/null 2>&1 || true
	rm -rf "$TMP" || true
	# The result is the tests', not the cleanup's
	exit "$status"
}
trap cleanup EXIT

# Images, unless just built, as build-all.sh does
if [[ "${E2E_IMAGES_BUILT:-}" == true ]]; then
	:
elif [[ "$ASSISTANT_IMAGE" == *:local ]]; then
	"$ASSISTANT_REPO/build-image.sh" -DskipTests # tested in its own repository
elif ! docker image inspect "$ASSISTANT_IMAGE" > /dev/null 2>&1; then
	docker pull "$ASSISTANT_IMAGE"
fi
if [[ "${E2E_IMAGES_BUILT:-}" == true ]]; then
	:
elif [[ "$MOCK_IMAGE" == *:local ]]; then
	"$MOCK_REPO/build-image.sh"
elif ! docker image inspect "$MOCK_IMAGE" > /dev/null 2>&1; then
	docker pull "$MOCK_IMAGE"
fi

# OfficeAssistant with a fault of its own, built on the one tested, so the
# test pins it, then the good one as newer
BROKEN_IMAGE="${ASSISTANT_IMAGE%:*}:broken"
docker build --quiet --tag "$BROKEN_IMAGE" --build-arg OFFICEASSISTANT="$ASSISTANT_IMAGE" e2e/build/broken > /dev/null

if ! docker image inspect "$BUILD_IMAGE" > /dev/null 2>&1; then
	echo "No release pipeline build image $BUILD_IMAGE. Build it with ~/OfficeBuild/build-image/build.sh" >&2
	exit 1
fi

# Only this test's containers and network, as a run stopped part way may leave them
e2e/build/environment.sh stop

# The configuration with this test's folders and images
sed \
	-e "s|__USER__|$TMP/user|g" \
	-e "s|__DEV__|$TMP/dev|g" \
	-e "s|__ASSISTANT_IMAGE__|$ASSISTANT_IMAGE|g" \
	-e "s|__MOCK_IMAGE__|$MOCK_IMAGE|g" \
	-e "s|__QUESTIONS__|$PWD/e2e/build/questions.json|g" \
	e2e/build/configuration.template.json > "$CONFIG"

# Gives OfficeAssistant's container more arguments
add_arguments() {
	node -e '
		const fs = require("fs");
		const [file, ...added] = process.argv.slice(1);
		const configuration = JSON.parse(fs.readFileSync(file, "utf8"));
		const assistant = configuration.containers.find((container) => container.name === "officeassistant-e2e");
		assistant.runArguments.push(...added);
		fs.writeFileSync(file, JSON.stringify(configuration, null, "\t"));
	' "$CONFIG" "$@"
}

# Locally, what is built on this computer, as in local/configuration.json
if [[ "$LOCAL" == true ]]; then
	add_arguments --volume "$HOME/.m2/repository:/home/assistant/.m2/repository"
fi

# The local registry, for the npm packages not yet published
if [[ "$USE_REGISTRY" == true ]]; then
	add_arguments --env "pnpm_config_registry=http://officeassistant-registry:4873/" \
		--env 'pnpm_config_minimum_release_age_exclude=["@officefloor/*"]'
fi

# A stand in for xdg-open, so the handover leaves no window open in the
# person's own browser. The test drives its own browser. It records the
# address, so the handover is still checked.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/xdg-open" <<-EOF
	#!/usr/bin/env bash
	echo "\$*" >> "$TMP/opened"
EOF
chmod +x "$TMP/bin/xdg-open"

# Signed with the build's own key, as the program follows only a signed configuration
node -e '
	const crypto = require("crypto");
	const fs = require("fs");
	const [file, key] = process.argv.slice(1);
	const signature = crypto.sign(null, fs.readFileSync(file), crypto.createPrivateKey(fs.readFileSync(key, "utf8")));
	fs.writeFileSync(file + ".sig", signature.toString("base64"));
' "$CONFIG" "${OFFICEBOOTSTRAP_KEY:-target/configuration-key/private.pem}"

# Build an application through OfficeAssistant's page. Each stage starts the
# environment afresh, so the first starts it. The first failure stops the run,
# so a fix is made before anything more is run.
(
	cd e2e
	if [[ ! -d node_modules ]]; then
		pnpm install --frozen-lockfile
	fi
	pnpm exec playwright install chromium
	OFFICEASSISTANT_URL=http://127.0.0.1:17878 \
	OFFICEAI_MOCK_CONTROL_URL=http://127.0.0.1:14502 \
	OFFICEASSISTANT_AWS_CONTROL_URL=http://127.0.0.1:17880 \
	OFFICEASSISTANT_DEV="$TMP/dev" \
	OFFICEASSISTANT_DATABASE=officeassistant-database-e2e \
		pnpm exec playwright test --project=build --max-failures=1 "${FILES[@]}" "${ARGS[@]}" || failed=$?
	# Which statuses that reach the person this run showed, whether or not it passed
	if [[ -f "$TMP/statuses-shown.jsonl" ]]; then
		echo
		echo "Statuses shown to the person in this run:"
		sed -E 's/^\{"status":"([^"]*)".*/  \1/' "$TMP/statuses-shown.jsonl" | sort -u
		# Kept when asked, as GitHub checks the statuses of every part together
		if [[ -n "${E2E_STATUSES:-}" ]]; then
			cp "$TMP/statuses-shown.jsonl" "$E2E_STATUSES"
		fi
	fi
	exit "${failed:-0}"
)

echo
echo "End to end test passed."
