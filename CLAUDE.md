# OfficeBootstrap

The program a person downloads to start OfficeAssistant.
It checks for a container engine, installs one if needed with the person approving, starts OfficeAssistant's image and opens the person's browser on it.
It is only a helper for non technical people. Anyone who knows containers runs OfficeAssistant's image directly.

Public repository: https://github.com/officefloor/OfficeBootstrap. Licence: Apache 2.0.

## Read first

* [docs/design.md](docs/design.md): the design, building for each system, releases, signing, updates, and what comes next.
* The decisions behind it are in OfficeCloud's [docs/decisions.md](https://github.com/officefloor/OfficeCloud/blob/main/docs/decisions.md), locally `~/OfficeCloud/docs/decisions.md`: the Decided row on OfficeAssistant's bootstrapper, and open questions 50 and 51.

## Where this fits

* OfficeAssistant, `~/OfficeAssistant`, builds the container image people use. OfficeBootstrap only starts it.
* OfficeBootstrap depends on OfficeAssistant's documented way of starting its image. OfficeAssistant never depends on OfficeBootstrap.
* People see the name OfficeAssistant, never OfficeBootstrap.

## The people it serves

Often non technical. So:

* Every step is plain and fixed.
* Messages are plain words, saying what happened and what to do next.
* Nothing costs money without the person approving it first.
* The person agrees to terms themselves, and gives administrator rights in the system's own box, never to this program.

## Rules

The rules of OfficeCloud apply here too: see `~/OfficeCloud/CLAUDE.md`. In particular:

* **Keep it small.** Every change means signing and notarising on three systems, so put anything that can live in OfficeAssistant's image there.
* **No dependencies at run time.** The JDK alone. Tests may use JUnit.
* **No telemetry.** Update checks send nothing that identifies the person or the computer. Command output that may hold details of the computer is not kept.
* **Secrets never appear** in logs, error messages, `toString` output, code or repositories. Signing keys live only in GitHub Actions secrets.
* **All dependencies must be Apache 2.0 compatible.**
* **Talk to the container engine only through `ContainerEngine`.**
* Java, with tabs. Match the surrounding style.
* The same writing style for documents and replies: short sentences, no dashes in prose, plain words.

## Building

* GraalVM Community Edition 25, pinned in `.sdkmanrc`. Run `sdk env` first.
* Java 25 is the compile level, as the program is only ever built by GraalVM 25. This differs from OfficeFloor's Java 17 on purpose.
* `mvn package` builds and tests on the JVM. `mvn -Pnative package` also builds the native program, `target/officebootstrap`.
* Resources the native program reads must be listed in `src/main/resources/META-INF/native-image/net.officefloor.bootstrap/officebootstrap/reachability-metadata.json`.
* CI is `.github/workflows/build.yml`. A tag `v*` releases to GitHub Releases. Mac and Windows signing are written there, commented out until the certificates are registered.

## Status

First version: checks whether Podman or Docker is running and says so. Builds natively on Linux, Windows and Mac in GitHub Actions, and releases on a tag. Next: pull and start OfficeAssistant's image and open the browser, once OfficeAssistant has a first image.

Commit directly to `main`, only when asked.
