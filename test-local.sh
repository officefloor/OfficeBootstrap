#!/usr/bin/env bash
#
# Tests OfficeBootstrap on this computer: its code, the setup page followed by the native program, then
# OfficeAssistant end to end with the mock AI, from the images built here.
# Every repository is built first, with its build-local.sh, as OfficeBootstrap's
# build-all.sh does, so this tests against what was built here.

set -euo pipefail
cd "$(dirname "$0")"

# The GraalVM pinned in .sdkmanrc, which the program is compiled for
set +u
# shellcheck disable=SC1091
source "${SDKMAN_DIR:-$HOME/.sdkman}/bin/sdkman-init.sh"
sdk env > /dev/null
set -u

mvn -B test
(cd e2e && pnpm install --frozen-lockfile && pnpm exec playwright install chromium \
	&& pnpm exec playwright test --project=setup)
E2E_IMAGES_BUILT=true ./e2e/run.sh
