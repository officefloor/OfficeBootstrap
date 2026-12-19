#!/usr/bin/env bash
#
# Runs OfficeAssistant end to end with the deterministic mock AI, building an
# application through OfficeAssistant's page with Playwright.
#
#   ./e2e/run.sh
#   ./e2e/run.sh --grep "web window"   Only the tests named, given to Playwright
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
# touch a running OfficeAssistant. Sites on the internet are stood in for by
# e2e/build/site, served on the test's network as bloom.test and reviews.test.
# AWS's sign in is stood in for by e2e/build/aws, as signin.aws.test, and AWS
# by AWS Emulator in OfficeAssistant's container. AWS Emulator can not run the
# release pipeline, so CodePipeline is stood in for by e2e/build/pipeline, run
# in the release pipeline's build image, public.ecr.aws/officefloor/officebuild,
# which OfficeBuild's build-local.sh builds. Set OFFICEBUILD_IMAGE for another.
# AWS Emulator's DSQL can not run the migrations, so the live database is stood
# in for by PostgreSQL, sharing the network of OfficeAssistant's container,
# which the stand in pipeline migrates and OfficeAssistant reads.

set -euo pipefail
cd "$(dirname "$0")/.."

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

REGISTRY="officeassistant-registry"
SITE="officeassistant-site-e2e"
AWS="officeassistant-aws-e2e"
PIPELINE="officeassistant-pipeline-e2e"
DATABASE="officeassistant-database-e2e"
# Where the live database is, as OfficeCloud is told for the database run locally
DATABASE_LOCAL="127.0.0.1:5690"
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

TMP="$(mktemp -d)"
USER_FOLDER="$TMP/user"
DEV_FOLDER="$TMP/dev"
CONFIG="$TMP/configuration.json"
SETTINGS="$HOME/.officeassistant"
BACKUP="$TMP/officeassistant-settings"
# AWS Emulator's folder is made here, so the stand in for CodePipeline can be
# given it before the emulator starts in OfficeAssistant's container
mkdir -p "$USER_FOLDER/.aws/emulator" "$DEV_FOLDER"
# The containers run as their own user, which is not the user running this script
chmod 0777 "$USER_FOLDER" "$USER_FOLDER/.aws" "$USER_FOLDER/.aws/emulator" "$DEV_FOLDER"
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
		echo "===== CodePipeline stand in log =====" >&2
		docker logs --tail 80 "$PIPELINE" 2>&1 || true
	fi
	docker rm --force "$PIPELINE" "$DATABASE" officeassistant-e2e officeassistant-ai-e2e "$SITE" "$AWS" > /dev/null 2>&1 || true
	docker network disconnect officeassistant-e2e "$REGISTRY" > /dev/null 2>&1 || true
	docker network rm officeassistant-e2e > /dev/null 2>&1 || true
	rm -rf "$SETTINGS"
	if [[ -d "$BACKUP" ]]; then
		cp -a "$BACKUP" "$SETTINGS"
	fi
	# The containers' own user wrote into the folders, so a container removes them
	docker run --rm --user 0 --entrypoint rm --volume "$TMP:/e2e" "$ASSISTANT_IMAGE" \
		-rf /e2e/user /e2e/dev > /dev/null 2>&1 || true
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

if ! docker image inspect "$BUILD_IMAGE" > /dev/null 2>&1; then
	echo "No release pipeline build image $BUILD_IMAGE. Build it with ~/OfficeBuild/build-image/build.sh" >&2
	exit 1
fi

# Only this test's containers and network
docker rm --force "$PIPELINE" officeassistant-e2e officeassistant-ai-e2e "$SITE" "$AWS" > /dev/null 2>&1 || true
docker network rm officeassistant-e2e > /dev/null 2>&1 || true

# The configuration with this test's folders and images
sed \
	-e "s|__USER__|$USER_FOLDER|g" \
	-e "s|__DEV__|$DEV_FOLDER|g" \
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
	add_arguments --env "pnpm_config_registry=http://$REGISTRY:4873/" \
		--env 'pnpm_config_minimum_release_age_exclude=["@officefloor/*"]'
fi

# Otherwise what is not yet published, from the Maven repository named, as CI
# builds it: the template the first project is seeded from, and OfficeBuild and
# OfficeCloud, which build and run it
if [[ "$LOCAL" != true && -n "${OFFICEASSISTANT_UNPUBLISHED_REPOSITORY:-}" ]]; then
	mkdir -p "$USER_FOLDER/.m2/repository/net/officefloor"
	cp -r "$OFFICEASSISTANT_UNPUBLISHED_REPOSITORY/net/officefloor/build" \
		"$OFFICEASSISTANT_UNPUBLISHED_REPOSITORY/net/officefloor/cloud" \
		"$USER_FOLDER/.m2/repository/net/officefloor/"
	chmod -R a+rwX "$USER_FOLDER/.m2"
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

# Start OfficeAssistant and the mock through the native program
PATH="$TMP/bin:$PATH" "$OFFICEBOOTSTRAP" --config "$CONFIG" --console
if ! grep --quiet --line-regexp "http://localhost:17878" "$TMP/opened" 2> /dev/null; then
	echo "OfficeAssistant was not opened in the browser" >&2
	exit 1
fi

# The local registry joins this test's network, so OfficeAssistant reaches it by name
if [[ "$USE_REGISTRY" == true ]]; then
	# Forced, so an entry left by a run that was stopped part way is cleared
	docker network disconnect --force officeassistant-e2e "$REGISTRY" > /dev/null 2>&1 || true
	docker network connect officeassistant-e2e "$REGISTRY"
	docker exec officeassistant-e2e pnpm view @officefloor/officecloud-vite version > /dev/null || {
		echo "OfficeAssistant can not find @officefloor/officecloud-vite in the local registry" >&2
		exit 1
	}
fi

# The sites on the internet the web window goes to, stood in for on the test's
# network, served by the Node of OfficeAssistant's image
docker run --detach --name "$SITE" --network officeassistant-e2e \
	--network-alias bloom.test --network-alias reviews.test \
	--volume "$PWD/e2e/build/site:/site:ro" --entrypoint node \
	"$ASSISTANT_IMAGE" /site/server.cjs > /dev/null

# AWS's sign in, stood in for on the test's network, as there is no AWS
# account. AWS Emulator, inside OfficeAssistant's container, stands in for AWS
# itself, as the configuration tells OfficeAssistant. The test says when the
# person signs in, on its published port.
docker run --detach --name "$AWS" --network officeassistant-e2e \
	--network-alias signin.aws.test --publish 127.0.0.1:17880:8080 \
	--volume "$PWD/e2e/build/aws:/aws:ro" --entrypoint node \
	"$ASSISTANT_IMAGE" /aws/server.cjs > /dev/null

# CodePipeline, stood in for in the build image, sharing the network of
# OfficeAssistant's container, so it reaches AWS Emulator there, and
# OfficeAssistant reaches it, both on 127.0.0.1. It is given only AWS
# Emulator's folder, read only, for its keys and certificate.
# The live database, standing in for the application's DSQL cluster in AWS. A
# deploy migrates it, but never loads the seed data, as in AWS.
docker run --detach --name "$DATABASE" --network container:officeassistant-e2e \
	--env POSTGRES_USER=admin --env POSTGRES_DB=postgres --env POSTGRES_HOST_AUTH_METHOD=trust \
	postgres:16 -c port="${DATABASE_LOCAL##*:}" > /dev/null

REGISTRY_ENV=()
if [[ "$USE_REGISTRY" == true ]]; then
	REGISTRY_ENV=(--env "pnpm_config_registry=http://$REGISTRY:4873/" \
		--env 'pnpm_config_minimum_release_age_exclude=["@officefloor/*"]')
fi
docker run --detach --name "$PIPELINE" --network container:officeassistant-e2e \
	--volume "$PWD/e2e/build/pipeline:/pipeline:ro" \
	--volume "$USER_FOLDER/.aws/emulator:/root/.aws/emulator:ro" \
	"${REGISTRY_ENV[@]}" --env EMULATOR_PORT=9397 --env OFFICECLOUD_DATABASE_LOCAL="$DATABASE_LOCAL" \
	--entrypoint node \
	"$BUILD_IMAGE" /pipeline/server.cjs > /dev/null

# Wait for both to answer, and the live database
for _ in $(seq 1 60); do
	if docker exec "$DATABASE" pg_isready --quiet --port "${DATABASE_LOCAL##*:}" --username admin; then
		break
	fi
	sleep 1
done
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
		pnpm install --frozen-lockfile
	fi
	pnpm exec playwright install chromium
	OFFICEASSISTANT_URL=http://127.0.0.1:17878 \
	OFFICEAI_MOCK_CONTROL_URL=http://127.0.0.1:14502 \
	OFFICEASSISTANT_AWS_CONTROL_URL=http://127.0.0.1:17880 \
	OFFICEASSISTANT_DEV="$DEV_FOLDER" \
	OFFICEASSISTANT_DATABASE="$DATABASE" \
		pnpm exec playwright test --project=build "$@"
)

echo
echo "End to end test passed."
