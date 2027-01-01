#!/usr/bin/env bash
#
# Says whether a release may be published, from the jobs of its build, and
# whether it has a Mac download. Run by Release.
#
#   .github/scripts/build-passed.sh <jobs.json>
#
# Reads the jobs as GitHub lists them, {"jobs": [{"name", "conclusion"}]}, with
# those of the build named "Build / ...". Prints mac=true or mac=false.
#
# Everything must have passed, except the Mac jobs, as GitHub at times has no
# Mac free. The Mac download is then left out, so a Mac program that failed its
# tests is never published either. With MAC_ONLY=true only the Mac's matter.
# With WITHOUT_END_TO_END=true the end to end tests were left out on purpose.

set -euo pipefail
JOBS="$1"

conclusion() {
	jq -r --arg name "Build / $1" '[.jobs[] | select(.name == $name)] | last | .conclusion // "missing"' "$JOBS"
}

# Built, and setting up a real Mac
macPassed() {
	[[ "$(conclusion 'Native macos-universal')" == success && "$(conclusion 'Mac setup / no-docker')" == success ]]
}

if [[ "${MAC_ONLY:-false}" == true ]]; then
	if ! macPassed; then
		echo "The Mac program is not built, or did not set up a Mac. Press Re-run failed jobs, or run this again at a quieter time" >&2
		exit 1
	fi
	echo "mac=true"
	exit 0
fi

# Always needed, so named, in case a job is missing altogether
NEEDED=('Native linux-x64' 'Native windows-x64')
if [[ "${WITHOUT_END_TO_END:-false}" == true ]]; then
	echo "Released without the end to end tests, as asked" >&2
else
	NEEDED+=('End to end')
fi
for JOB in "${NEEDED[@]}"; do
	if [[ "$(conclusion "$JOB")" != success ]]; then
		echo "$JOB did not pass: $(conclusion "$JOB")" >&2
		exit 1
	fi
done
OTHERS="$(jq -r '.jobs[] | select(.name | startswith("Build / ")) | select(.name | test("^Build / (Native macos-|Mac setup)") | not)
	| select(.conclusion != "success" and .conclusion != "skipped") | "\(.name): \(.conclusion)"' "$JOBS")"
if [[ -n "$OTHERS" ]]; then
	echo "Did not pass: $OTHERS" >&2
	exit 1
fi

if macPassed; then
	echo "mac=true"
else
	echo "The Mac program is not built, or did not set up a Mac, so this release goes out without it. Run Release with Mac only ticked to add it" >&2
	echo "mac=false"
fi
