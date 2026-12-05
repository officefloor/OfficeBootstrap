#!/usr/bin/env bash
#
# Builds OfficeBootstrap on this computer, as the native program, target/officebootstrap,
# with the GraalVM pinned in .sdkmanrc.
# Runs no tests: test-local.sh does.
#
# OfficeBootstrap's build-all.sh runs this for every repository, in order,
# then each test-local.sh. So this repository decides how it is built.

set -euo pipefail
cd "$(dirname "$0")"

set +u
# shellcheck disable=SC1091
source "${SDKMAN_DIR:-$HOME/.sdkman}/bin/sdkman-init.sh"
sdk env > /dev/null
set -u
mvn -B -Pnative package -DskipTests
