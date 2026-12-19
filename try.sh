#!/usr/bin/env bash
#
# Builds OfficeBootstrap and runs it, to try it out by hand on Linux.
#
#   ./try.sh               Build the native program, then run it, following
#                          site/configuration.json, the configuration to be published
#   ./try.sh --jvm         Run on the JVM instead, which skips the slower native build
#                          and the tests, so the setup page opens in seconds
#   ./try.sh --local       Follow local/configuration.json: the OfficeAssistant image built
#                          locally, without pulling, with this computer's Maven repository
#                          mounted, so components built locally, such as OfficeFloor and
#                          OfficeCloud, are used. Build it with ~/OfficeAssistant/build-image.sh.
#                          Uses ~/.officefloor/user and ~/.officefloor/dev, and needs xpra
#                          to show the browser window.
#   ./try.sh --config FILE Follow another configuration, such as one being changed
#   ./try.sh --setup       Set up again: every choice is shown, marking what is already
#                          installed, and whatever is chosen but missing is installed
#   ./try.sh --console     Use this window instead of a page in the browser
#   ./try.sh --version     Any other arguments are passed to the program
#
# Options can be combined, such as: ./try.sh --local --setup
# The build has a key of its own, in target/configuration-key, which signs the
# configuration followed, as the program follows only a signed one.
# Uses the GraalVM pinned in .sdkmanrc, installed with: sdk env install

set -euo pipefail
cd "$(dirname "$0")"

# Run on the JVM or natively, and with the published or the local image
NATIVE=true
CONFIG="$PWD/site/configuration.json"
ARGS=()
while [[ $# -gt 0 ]]; do
	case "$1" in
		--jvm)
			NATIVE=false
			shift
			;;
		--local)
			CONFIG="$PWD/local/configuration.json"
			shift
			;;
		--config)
			CONFIG="$(realpath "$2")"
			shift 2
			;;
		*)
			ARGS+=("$1")
			shift
			;;
	esac
done
LOCAL=(--config "$CONFIG")

# Use the GraalVM pinned in .sdkmanrc, whatever Java is the default
GRAALVM_VERSION="$(sed -n 's/^java=//p' .sdkmanrc)"
GRAALVM_HOME="${SDKMAN_DIR:-$HOME/.sdkman}/candidates/java/$GRAALVM_VERSION"
if [[ ! -x "$GRAALVM_HOME/bin/native-image" ]]; then
	echo "GraalVM $GRAALVM_VERSION is not installed. Install it with: sdk env install" >&2
	exit 1
fi
export JAVA_HOME="$GRAALVM_HOME"
export PATH="$JAVA_HOME/bin:$PATH"

# Build, then run
if [[ "$NATIVE" == true ]]; then
	echo "Building the native program. This takes about a minute."
	mvn -B -q -Pnative package
	java src/test/java/net/officefloor/bootstrap/BuildKey.java sign --target=target "$CONFIG"
	echo
	exec ./target/officebootstrap "${LOCAL[@]}" "${ARGS[@]}"
else
	echo "Building OfficeBootstrap. The setup page opens as soon as it starts. This takes a few seconds."
	mvn -B -q package -DskipTests
	java src/test/java/net/officefloor/bootstrap/BuildKey.java sign --target=target "$CONFIG"
	echo
	exec java -cp target/classes net.officefloor.bootstrap.OfficeBootstrap "${LOCAL[@]}" "${ARGS[@]}"
fi
