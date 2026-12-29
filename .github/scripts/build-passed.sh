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
# Everything must have passed. With WITHOUT_MAC=true only the Mac jobs may not
# have, as GitHub at times has no Mac free. The Mac download is then left out,
# so a Mac program that failed its tests is never published either.

set -euo pipefail
JOBS="$1"

conclusion() {
	jq -r --arg name "Build / $1" '[.jobs[] | select(.name == $name)] | last | .conclusion // "missing"' "$JOBS"
}

# Always needed, so named, in case a job is missing altogether
for JOB in 'Native linux-x64' 'Native windows-x64' 'End to end'; do
	if [[ "$(conclusion "$JOB")" != success ]]; then
		echo "$JOB did not pass: $(conclusion "$JOB")" >&2
		exit 1
	fi
done
OTHERS="$(jq -r '.jobs[] | select(.name | startswith("Build / ")) | select(.name | startswith("Build / Native macos-") | not)
	| select(.conclusion != "success" and .conclusion != "skipped") | "\(.name): \(.conclusion)"' "$JOBS")"
if [[ -n "$OTHERS" ]]; then
	echo "Did not pass: $OTHERS" >&2
	exit 1
fi

if [[ "$(conclusion 'Native macos-universal')" == success ]]; then
	echo "mac=true"
elif [[ "${WITHOUT_MAC:-false}" == true ]]; then
	echo "Releasing without the Mac download, as asked" >&2
	echo "mac=false"
else
	echo "The Mac program is not built. Press Re-run failed jobs, or release again with the box ticked to carry on without it" >&2
	exit 1
fi
