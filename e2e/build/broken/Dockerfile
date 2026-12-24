# OfficeAssistant with a fault of its own, for the build test: Git refuses to
# make a worktree, so the code before a change can not be made, and the tests
# can not be run against it. Only a newer OfficeAssistant mends it, which the
# test then pins, as publishing a fix would.
ARG OFFICEASSISTANT
FROM ${OFFICEASSISTANT}
USER root
RUN mv /usr/bin/git /usr/bin/git.mended \
 && printf '%s\n' '#!/bin/sh' \
	'previous=' \
	'for argument in "$@"; do' \
	'	if [ "$previous" = worktree ] && [ "$argument" = add ]; then' \
	'		echo "fatal: could not create work tree dir" >&2' \
	'		exit 128' \
	'	fi' \
	'	previous="$argument"' \
	'done' \
	'exec /usr/bin/git.mended "$@"' > /usr/bin/git \
 && chmod 0755 /usr/bin/git
USER assistant
