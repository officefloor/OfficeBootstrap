#!/usr/bin/env bash
#
# Builds OfficeBootstrap and runs it, to try it out by hand on Linux.
#
#   ./try.sh               Build the native program, then run it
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
# Uses the GraalVM pinned in .sdkmanrc, installed with: sdk env install

set -euo pipefail
cd "$(dirname "$0")"

# Run on the JVM or natively, and with the published or the local image
NATIVE=true
LOCAL=()
while [[ $# -gt 0 ]]; do
	case "$1" in
		--jvm)
			NATIVE=false
			shift
			;;
		--local)
			LOCAL=(--config "$PWD/local/configuration.json")
			shift
			;;
		*)
			break
			;;
	esac
done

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
	echo
	exec ./target/officebootstrap "${LOCAL[@]}" "$@"
else
	echo "Building OfficeBootstrap. The setup page opens as soon as it starts. This takes a few seconds."
	mvn -B -q package -DskipTests
	echo
	exec java -cp target/classes net.officefloor.bootstrap.OfficeBootstrap "${LOCAL[@]}" "$@"
fi
