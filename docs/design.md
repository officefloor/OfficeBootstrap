# OfficeBootstrap design

## Purpose

OfficeBootstrap is the program a person downloads to start OfficeAssistant.
It is there only for people who are not technical.
A person who knows containers runs OfficeAssistant's image directly, and never needs it.

It does as little as it can, so it rarely changes:

1. Check a container engine is installed and running. If not, install one with the person approving.
2. Pull OfficeAssistant's newest image and start it, with the port on `127.0.0.1` only and the person's work in volumes.
3. Wait until it answers, then open the person's own browser on it.

Everything after that, including choosing the AI, is in OfficeAssistant's image, so people running the image directly get it too.

## Where this fits

| Project | Holds | Published to |
| --- | --- | --- |
| OfficeBootstrap | This program | GitHub Releases |
| [OfficeAssistant](https://github.com/officefloor/OfficeAssistant) | The container image, and everything the person uses | `ghcr.io` |

OfficeBootstrap knows where OfficeAssistant's image is. OfficeAssistant knows nothing of OfficeBootstrap.
How OfficeBootstrap starts the image, its port, volumes and settings, is the documented command in OfficeAssistant's README. OfficeBootstrap runs that same command, so the two ways of starting cannot drift apart.

The decisions behind it are in OfficeCloud's [decisions](https://github.com/officefloor/OfficeCloud/blob/main/docs/decisions.md): the Decided row on OfficeAssistant's bootstrapper, and open questions 50 and 51.

## The name people see

People never see the name OfficeBootstrap.
The download, the program, its icon and the name in the Mac and Windows boxes all say OfficeAssistant.
OfficeBootstrap is only the repository's name.

## One native program for each system

Written in Java and made into one native program for each system with GraalVM.
A native program starts at once, needs no Java installed, and is one file.

| System | Built on | Published as |
| --- | --- | --- |
| Linux, x64 | `ubuntu-22.04` | `OfficeAssistant-linux-x64.tar.gz`, holding `officeassistant` |
| Windows, x64 | `windows-2025` | `OfficeAssistant-windows-x64.exe` |
| Mac, Apple silicon and Intel | `macos-15` and `macos-15-intel`, joined by `lipo` | `OfficeAssistant-macos.zip`, holding `OfficeAssistant` |

* `native-image` cannot build for another system, so each is built on its own GitHub Actions runner.
* Linux is built on the oldest Ubuntu runner, as the program needs that version of glibc or newer. It also needs `libz`, which every desktop Linux has.
* The two Mac builds are joined into one program for both chips, so there is one download.
* Linux is shipped in a `.tar.gz` and Mac in a `.zip`, as both keep the program runnable. A bare download is not.
* `jpackage` is the fallback from the same code, should a native build ever fail on a system.

### GraalVM

GraalVM Community Edition 25, the same version locally, through `.sdkmanrc`, and in GitHub Actions.
Its licence is GPL 2 with the Classpath Exception, the same as OpenJDK. Part of GraalVM's runtime is built into the program, and the exception is what lets the program stay Apache 2.0.
Oracle's edition makes slightly faster programs, which does not matter for a program that mostly waits on downloads, and its terms are not open source.

### No dependencies

The program uses the JDK alone. Nothing to check for licences, nothing for native image to need configuring, and a small program.
Its only test dependency is JUnit.

## Container engine

The rest of the program reaches an engine only through `ContainerEngine`, so adding another is a small change.

* Use whichever engine is already running. A business that has paid for Docker Desktop keeps it.
* When none is running, Podman is preferred, then Docker. Podman is free for businesses of any size. Docker Desktop is not, for businesses of 250 people or more, or over US$10 million a year.
* An engine counts as running only when its `version` command succeeds, as that needs the engine itself to answer.

Finch, from AWS, is the fallback if Podman proves poor on Windows or Mac.

## Releases

Every push and pull request builds, tests and tries the program on each system.
Pushing a tag such as `v0.1.0` also releases it:

1. Each system's program is built, tested and tried.
2. The two Mac builds are joined.
3. Each is packaged under the name people see, with `SHA256SUMS.txt`.
4. A draft release is created with every file attached.
5. Only then is it published, so nobody ever gets half a release.

A tag with a hyphen, such as `v0.1.0-rc1`, is published as a pre-release, which GitHub's "latest" skips.

File names carry no version, so the newest is always at:

```
https://github.com/officefloor/OfficeBootstrap/releases/latest/download/<file>
```

Release files are free to host and download from a public repository, with no limit on total size or bandwidth. Standard GitHub Actions runners are free for public repositories.

## Signing

Without signing, the Mac refuses to open the program, and Windows warns the person to stop.
Both are written in `.github/workflows/build.yml`, commented out until the certificates are registered.

### Mac

* Needs Apple Developer Program membership, US$99 a year. Joining as an organisation shows its name, and needs a D-U-N-S number.
* `codesign` with the Developer ID certificate and the hardened runtime, then `notarytool` to have Apple check it.
* A native program needs no special permissions under the hardened runtime, as it makes no code while running.
* A bare program cannot have Apple's answer stapled to it, so the Mac asks Apple online the first time it opens. The next step is wrapping it in an `.app` inside a `.dmg`, which can be stapled, and which opens without Terminal.

Secrets: `MACOS_CERTIFICATE_P12`, `MACOS_CERTIFICATE_PASSWORD`, `MACOS_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_TEAM_ID`, `APPLE_APP_PASSWORD`.

### Windows

* A certificate's key must be held in hardware or a cloud service, so signing in GitHub Actions uses one. Written for Microsoft's Artifact Signing, formerly Trusted Signing, which is limited by country and by how long a business has existed. A certificate authority's cloud signing is the other way.
* Signed and timestamped, so the signature stays valid after the certificate expires.
* A new certificate still shows SmartScreen's "Windows protected your PC" box until enough people have run the program. The download page should show the box and say what to choose, until it fades.

Secrets: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`, `AZURE_CERTIFICATE_PROFILE`.

### Linux

No signing needed. `SHA256SUMS.txt` lets anyone check a download.

## Updates

Not built yet, as there is nothing to update until a second release. Suggested design:

* Each release attaches a `latest.json`, signed with an Ed25519 key whose public half is built into the program. Java has Ed25519 with no dependency.
* The program fetches it from the release files, not GitHub's API, which allows only 60 requests an hour from one internet address.
* If a newer version exists, it downloads its own system's file, checks the signature, swaps itself in and restarts. On Windows, a running program is renamed, not overwritten. On Mac, the program must first be in Applications.
* No internet means starting what is already there.
* The check sends nothing that identifies the person or the computer.

OfficeAssistant's image is updated separately, from its own `latest.json`, which also names the oldest OfficeBootstrap able to run it.

## Download page

People should land on one page with one button that picks their system, never on a GitHub Releases page.
The plan is to make `https://officefloor.net` that page, and move OfficeFloor's own site to `https://framework.officefloor.net` or similar.
The page links to the files above.

## What comes next, in order

| Next | Why it waits |
| --- | --- |
| Pull and start OfficeAssistant's image, and open the browser | Needs a first image from OfficeAssistant, serving the page to choose the AI |
| Install Podman on Linux, with the person approving | |
| Updating itself, and the signed `latest.json` | Nothing to update until a second release |
| Signing, then the `.app` and `.dmg` for Mac | Needs the certificates registered |
| Windows, then Mac, proven on real computers | As decided: Linux first |
| Checks for virtualisation, BitLocker and administrator rights | Windows only |
| "Get help", linking to booking on the website | Starts as a plain link |
| A window of its own instead of a console on Windows | Once it has screens, shown as a page in the person's browser |
