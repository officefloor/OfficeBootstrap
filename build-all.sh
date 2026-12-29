#!/usr/bin/env bash
#
# Builds every part of OfficeAssistant on this computer, with nothing
# published, then optionally tests every part, ending with the end to end tests.
#
#   ./build-all.sh                    Build every part
#   ./build-all.sh --test             Build every part, then test every part
#   ./build-all.sh --from OfficeBuild Start at that part, as the parts before it are built
#   ./build-all.sh --list             List the parts, in order
#
# It only coordinates. Each repository decides how it is built and tested,
# with two scripts of its own:
#
#   build-local.sh   Builds it, and puts what it makes where local development
#                    takes it from: the local Maven repository, the local
#                    registry, or the local container cache. Runs no tests.
#   test-local.sh    Runs its tests, against every part as built here.
#
# A repository with nothing to build, or nothing to test, has no such script.
# Every part is built before any is tested, as some tests use parts built after
# their own, such as the template's tests using OfficeBuild's platform.
#
# Every repository sits beside this one, such as ~/OfficeCloud beside
# ~/OfficeBootstrap. A missing one is named, with the command to get it.
# Then ./try.sh --local runs it all.

set -Eeo pipefail
cd "$(dirname "$0")"
ROOT="$(dirname "$PWD")"

# The parts, in the order each depends on the ones before it
PARTS=(
	OfficeFloor
	OfficeCloud
	OfficeAuthentication
	OfficeTemplate
	OfficeBuild
	OfficeCloudCheck
	OfficeAssistant
	OfficeAI_Claude
	OfficeAI_Gemini
	OfficeAI_OpenAI
	OfficeAI_Mock
	OfficeBootstrap
)

TEST=false
FROM=""
while [[ $# -gt 0 ]]; do
	case "$1" in
		--test)
			TEST=true
			;;
		--from)
			FROM="${2:-}"
			shift
			;;
		--from=*)
			FROM="${1#--from=}"
			;;
		--list)
			printf '%s\n' "${PARTS[@]}"
			exit 0
			;;
		-h|--help)
			sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
			exit 0
			;;
		*)
			echo "Unknown option $1. See ./build-all.sh --help" >&2
			exit 1
			;;
	esac
	shift
done

# Where to start
START=0
if [[ -n "$FROM" ]]; then
	START=-1
	for i in "${!PARTS[@]}"; do
		[[ "${PARTS[$i]}" == "$FROM" ]] && START=$i
	done
	if [[ $START -lt 0 ]]; then
		echo "There is no part $FROM. The parts are: ${PARTS[*]}" >&2
		exit 1
	fi
fi
SELECTED=("${PARTS[@]:$START}")

# Every repository must be beside this one
missing=()
for part in "${SELECTED[@]}"; do
	[[ -d "$ROOT/$part/.git" ]] || missing+=("$part")
done
if [[ ${#missing[@]} -gt 0 ]]; then
	echo "These repositories are missing from $ROOT:" >&2
	printf '  %s\n' "${missing[@]}" >&2
	echo >&2
	echo "Get them with:" >&2
	for part in "${missing[@]}"; do
		echo "  git clone https://github.com/officefloor/$part.git \"$ROOT/$part\"" >&2
	done
	exit 1
fi

# Runs one of a part's scripts, when it has it
STEP=""
STARTED=$SECONDS
run() {
	local part="$1" script="$2" doing="$3"
	STEP="$doing $part"
	if [[ ! -e "$ROOT/$part/$script" ]]; then
		echo
		echo "===== $part has nothing to ${doing,,}, as it has no $script ====="
		return
	fi
	echo
	echo "===== $doing $part, with its $script ====="
	"$ROOT/$part/$script"
}
on_failure() {
	echo >&2
	echo "Failed: $STEP. Fix it, then carry on with:" >&2
	echo "  ./build-all.sh $([[ "$TEST" == true ]] && echo '--test ')--from ${STEP##* }" >&2
}
trap on_failure ERR

for part in "${SELECTED[@]}"; do
	run "$part" build-local.sh Build
done
if [[ "$TEST" == true ]]; then
	for part in "${SELECTED[@]}"; do
		run "$part" test-local.sh Test
	done
fi

trap - ERR
minutes=$(((SECONDS - STARTED) / 60))
echo
if [[ "$TEST" == true ]]; then
	echo "Every part is built and tested, in $minutes minutes."
else
	echo "Every part is built, in $minutes minutes. Test them with: ./build-all.sh --test"
fi
echo "Run it all with: ./try.sh --local"
