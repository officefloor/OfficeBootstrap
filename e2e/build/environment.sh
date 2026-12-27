#!/usr/bin/env bash
#
# Starts, stops and wipes the build test's environment: OfficeAssistant and
# the mock AI through the native program, and the stand ins beside them.
#
#   environment.sh start   Starts it, as nothing of it runs
#   environment.sh stop    Removes its containers and network
#   environment.sh wipe    Stops it, clears what the tests made, and starts it again
#   environment.sh again   Starts OfficeAssistant again through the native program,
#                          as the person does, so a container whose pinned image
#                          changed is replaced, keeping everything else
#   environment.sh save <name>     Saves the user and dev folders as a stage reached
#   environment.sh restore <name>  Stops it, clears it, puts back the folders saved,
#                                  and starts it again. AWS, the stand ins and the
#                                  live database are restored by stages.ts after
#
# run.sh sets what this needs, and so do the tests through it, as each stage
# wipes the environment before it is reached:
#
#   E2E_TMP            The run's own folder, holding the user and dev folders
#   E2E_ASSISTANT      OfficeAssistant's image
#   E2E_MOCK           The mock AI's image
#   E2E_BUILD_IMAGE    The release pipeline's build image
#   E2E_PROGRAM        The native OfficeBootstrap program
#   E2E_LOCAL          true when using what is built on this computer
#   E2E_REGISTRY       true when the local registry of npm packages is used
#
# A wipe keeps only what is downloaded, which is the same each time: the
# Maven repository, apart from the application's own artifacts under app, and
# pnpm's store. Everything else of the user and dev folders goes, so a stage
# is always reached from the same start.

set -euo pipefail
cd "$(dirname "$0")/../.."

: "${E2E_TMP:?Set by run.sh}"
: "${E2E_ASSISTANT:?Set by run.sh}"
: "${E2E_MOCK:?Set by run.sh}"
: "${E2E_BUILD_IMAGE:?Set by run.sh}"
: "${E2E_PROGRAM:?Set by run.sh}"
LOCAL="${E2E_LOCAL:-false}"
USE_REGISTRY="${E2E_REGISTRY:-false}"

TMP="$E2E_TMP"
USER_FOLDER="$TMP/user"
DEV_FOLDER="$TMP/dev"
# The program's own home, so the person's choices are left alone, and they can
# use OfficeAssistant while the tests run
mkdir -p "$TMP/home"
CONFIG="$TMP/configuration.json"

REGISTRY="officeassistant-registry"
SITE="officeassistant-site-e2e"
AWS="officeassistant-aws-e2e"
PIPELINE="officeassistant-pipeline-e2e"
DATABASE="officeassistant-database-e2e"
ASSISTANT="officeassistant-e2e"
MOCK="officeassistant-ai-e2e"
NETWORK="officeassistant-e2e"
# Where the live database is, as OfficeCloud is told for the database run locally
DATABASE_LOCAL="127.0.0.1:5690"

stop() {
	docker rm --force "$PIPELINE" "$DATABASE" "$ASSISTANT" "$MOCK" "$SITE" "$AWS" > /dev/null 2>&1 || true
	docker network disconnect --force "$NETWORK" "$REGISTRY" > /dev/null 2>&1 || true
	docker network rm "$NETWORK" > /dev/null 2>&1 || true
}

# Clears what the tests made. The containers' own user wrote into the folders,
# so a container removes it.
clear() {
	docker run --rm --user 0 --entrypoint sh --volume "$TMP:/e2e" "$E2E_ASSISTANT" -c '
		if [ -d /e2e/user ]; then
			cd /e2e/user
			for entry in * .[!.]*; do
				case "$entry" in
					"*" | ".[!.]*" | .m2 | .local) ;;
					*) rm -rf "$entry" ;;
				esac
			done
			if [ -d .local ]; then
				find .local -mindepth 1 -maxdepth 1 ! -name share -exec rm -rf {} +
				[ -d .local/share ] && find .local/share -mindepth 1 -maxdepth 1 ! -name pnpm -exec rm -rf {} +
			fi
			rm -rf .m2/repository/app
		fi
		rm -rf /e2e/dev
	'
	# Locally the Maven repository is this computer's own, mounted in its place
	if [[ "$LOCAL" == true ]]; then
		docker run --rm --user 0 --entrypoint rm --volume "$HOME/.m2/repository:/repository" "$E2E_ASSISTANT" \
			-rf /repository/app
	fi
}

# What shares the network of OfficeAssistant's container, so starts once it runs
beside() {
	# The live database, standing in for the application's DSQL cluster in AWS. A
	# deploy migrates it, but never loads the seed data, as in AWS.
	docker run --detach --name "$DATABASE" --network "container:$ASSISTANT" \
		--env POSTGRES_USER=admin --env POSTGRES_DB=postgres --env POSTGRES_HOST_AUTH_METHOD=trust \
		postgres:16 -c port="${DATABASE_LOCAL##*:}" > /dev/null

	# CodePipeline, stood in for in the build image, sharing the network of
	# OfficeAssistant's container, so it reaches AWS Emulator there, and
	# OfficeAssistant reaches it, both on 127.0.0.1. It is given only AWS
	# Emulator's folder, read only, for its keys and certificate.
	REGISTRY_ENV=()
	if [[ "$USE_REGISTRY" == true ]]; then
		REGISTRY_ENV=(--env "pnpm_config_registry=http://$REGISTRY:4873/" \
			--env 'pnpm_config_minimum_release_age_exclude=["@officefloor/*"]')
	fi
	docker run --detach --name "$PIPELINE" --network "container:$ASSISTANT" \
		--volume "$PWD/e2e/build/pipeline:/pipeline:ro" \
		--volume "$USER_FOLDER/.aws/emulator:/root/.aws/emulator:ro" \
		"${REGISTRY_ENV[@]}" --env EMULATOR_PORT=9397 --env OFFICECLOUD_DATABASE_LOCAL="$DATABASE_LOCAL" \
		--entrypoint node \
		"$E2E_BUILD_IMAGE" /pipeline/server.cjs > /dev/null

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
}

start() {
	# AWS Emulator's folder is made here, so the stand in for CodePipeline can be
	# given it before the emulator starts in OfficeAssistant's container
	mkdir -p "$USER_FOLDER/.aws/emulator" "$DEV_FOLDER"
	# The containers run as their own user, which is not the user running this script
	chmod 0777 "$USER_FOLDER" "$USER_FOLDER/.aws" "$USER_FOLDER/.aws/emulator" "$DEV_FOLDER"

	# Otherwise what is not yet published, from the Maven repository named, as CI
	# builds it: the template the first project is seeded from, and all that builds
	# and runs it. Everything of ours is copied, whichever repository it is from, so
	# a new one is never left out, except the tutorials. Copied once, as a wipe keeps
	# it, and OfficeAssistant's own user has since written there
	local ours="$USER_FOLDER/.m2/repository/net/officefloor"
	if [[ "$LOCAL" != true && -n "${OFFICEASSISTANT_UNPUBLISHED_REPOSITORY:-}" && ! -e "$ours" ]]; then
		mkdir -p "$ours"
		local built
		for built in "$OFFICEASSISTANT_UNPUBLISHED_REPOSITORY"/net/officefloor/*; do
			if [[ "${built##*/}" != tutorial ]]; then
				cp -r "$built" "$ours/"
			fi
		done
		chmod -R a+rwX "$USER_FOLDER/.m2"
	fi

	# Start OfficeAssistant and the mock through the native program
	rm -f "$TMP/opened"
	PATH="$TMP/bin:$PATH" "$E2E_PROGRAM" "-Duser.home=$TMP/home" --config "$CONFIG" --console
	if ! grep --quiet --line-regexp "http://localhost:17878" "$TMP/opened" 2> /dev/null; then
		echo "OfficeAssistant was not opened in the browser" >&2
		exit 1
	fi

	# The local registry joins this test's network, so OfficeAssistant reaches it by name
	if [[ "$USE_REGISTRY" == true ]]; then
		# Forced, so an entry left by a run that was stopped part way is cleared
		docker network disconnect --force "$NETWORK" "$REGISTRY" > /dev/null 2>&1 || true
		docker network connect "$NETWORK" "$REGISTRY"
		docker exec "$ASSISTANT" pnpm view @officefloor/officecloud-vite version > /dev/null || {
			echo "OfficeAssistant can not find @officefloor/officecloud-vite in the local registry" >&2
			exit 1
		}
	fi

	# The sites on the internet the web window goes to, stood in for on the test's
	# network, served by the Node of OfficeAssistant's image
	docker run --detach --name "$SITE" --network "$NETWORK" \
		--network-alias bloom.test --network-alias reviews.test \
		--volume "$PWD/e2e/build/site:/site:ro" --entrypoint node \
		"$E2E_ASSISTANT" /site/server.cjs > /dev/null

	# AWS's sign in, stood in for on the test's network, as there is no AWS
	# account. AWS Emulator, inside OfficeAssistant's container, stands in for AWS
	# itself, as the configuration tells OfficeAssistant. The test says when the
	# person signs in, on its published port.
	docker run --detach --name "$AWS" --network "$NETWORK" \
		--network-alias signin.aws.test --publish 127.0.0.1:17880:8080 \
		--volume "$PWD/e2e/build/aws:/aws:ro" --entrypoint node \
		"$E2E_ASSISTANT" /aws/server.cjs > /dev/null || {
		echo "The stand in for AWS's sign in did not start. What uses its port 17880:" >&2
		ss --all --numeric --tcp --processes 'sport = :17880' >&2 || true
		exit 1
	}

	beside
}

# The folders of a stage, in E2E_SAVED, which run.sh keeps between runs. What
# a wipe keeps is left out, and AWS Emulator's folder, which it makes again as
# it starts.
saved() {
	echo "${E2E_SAVED:-$TMP/saves}/$1"
}

save() {
	mkdir -p "$(saved "$1")"
	chmod 0777 "$(saved "$1")"
	# The application may be running, so a file changing as it is read is only
	# warned of, which tar answers with 1. Vite's cache it makes again.
	local status=0
	docker run --rm --user 0 --entrypoint tar --volume "$TMP:/e2e" --volume "$(saved "$1"):/save" "$E2E_ASSISTANT" \
		--create --file /save/folders.tar --directory /e2e \
		--warning=no-file-changed --warning=no-file-ignored \
		--exclude=user/.m2 --exclude=user/.local/share/pnpm --exclude=user/.aws/emulator \
		--exclude=dev/.pnpm-store --exclude='node_modules/.vite' user dev || status=$?
	if [[ "$status" -gt 1 ]]; then
		echo "The folders of stage $1 could not be saved" >&2
		exit 1
	fi
}

restore() {
	if [[ ! -f "$(saved "$1")/folders.tar" ]]; then
		echo "No stage $1 saved" >&2
		exit 1
	fi
	stop
	clear
	docker run --rm --user 0 --entrypoint tar --volume "$TMP:/e2e" --volume "$(saved "$1"):/save:ro" "$E2E_ASSISTANT" \
		--extract --file /save/folders.tar --directory /e2e
	start
}

# The person starts OfficeAssistant again, as the first time. The program
# replaces its container when the configuration pins another image. The live
# database and the stand in for CodePipeline share its network, so are made
# again with it, keeping nothing, so only a test that goes no further than
# final review starts again this way.
again() {
	rm -f "$TMP/opened"
	PATH="$TMP/bin:$PATH" "$E2E_PROGRAM" "-Duser.home=$TMP/home" --config "$CONFIG" --console
	docker rm --force "$PIPELINE" "$DATABASE" > /dev/null 2>&1 || true
	beside
}

case "${1:-}" in
	start) start ;;
	again) again ;;
	save) save "${2:?Name the stage}" ;;
	restore) restore "${2:?Name the stage}" ;;
	stop) stop ;;
	wipe)
		stop
		clear
		start
		;;
	*)
		echo "Usage: environment.sh start|stop|wipe|save <name>|restore <name>" >&2
		exit 1
		;;
esac
