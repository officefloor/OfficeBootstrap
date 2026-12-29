# OfficeBootstrap

The program you download to start [OfficeAssistant](https://github.com/officefloor/OfficeAssistant), your small business's own IT team for its online presence.

Download it for your computer, and run it. That is all.

OfficeAssistant is free and open source. You pay only for your own AI subscription and what AWS charges to run your application, often little or nothing for a small business.

It installs Docker if Docker is missing, starts Docker if it is not running, and installs xpra on Mac and Windows.
The first time, it asks which AI you would like to use, listing those free to try before those needing payment, then remembers your choice. It starts OfficeAssistant and that AI, each in a container of its own, and shows OfficeAssistant's browser window on your screen.
It asks you before installing anything.

You will see it called OfficeAssistant. OfficeBootstrap is only the name of this repository.

This is an early version. The Windows program is not signed yet, so Windows may say it does not know it. Press More info, then Run anyway.

What it installs comes from its setup instructions at https://bootstrap.officefloor.net/configuration.json, published from `site/` in this repository.
The instructions name the versions of the images to run, so everyone gets the same versions.
Changing them needs no new download.
The architecture is in OfficeAssistant's [docs/architecture.md](https://github.com/officefloor/OfficeAssistant/blob/main/docs/architecture.md).

## Why

AI is taking over much of the work junior developers once learned on, so fewer of them get the chance to gain experience.
AI also brings down what custom software costs to build.
OfficeAssistant aims to make custom software affordable for small businesses, a market that could rarely pay for it before.
A bigger market means more work where junior developers can help small businesses with their IT, and gain experience doing it.

## Already know containers?

You do not need this program. Run OfficeAssistant's image directly, as its README describes.

## Downloads

From the [latest release](https://github.com/officefloor/OfficeBootstrap/releases/latest):

| Computer | File |
| --- | --- |
| Linux | `OfficeAssistant-linux-x64.tar.gz` |
| Windows | `OfficeAssistant-windows-x64.exe` |
| Mac, Apple silicon or Intel | `OfficeAssistant-macos.zip` |

The Windows program is not signed yet, so Windows will warn about it.

## Building

Needs GraalVM Community Edition 25. With SDKMAN:

```bash
sdk env install
mvn -Pnative package
./target/officebootstrap
```

`mvn package` without `-Pnative` builds and tests on the JVM only, which is quicker.

To try it out on Linux, `./try.sh` builds the native program with the pinned GraalVM and runs it.
`./try.sh --jvm` runs on the JVM instead, skipping the slower native build.
Other arguments go to the program, such as `./try.sh --version`.

It shows its page in your browser.
Add `--console` to use the terminal instead.
Add `--setup` to set up again: every choice is shown, marking what is already installed, and whatever you choose that is missing is installed.
For example, `./try.sh --local --setup`.
To follow a configuration from a file, give `--config <file>`.
`./try.sh --local` follows `local/configuration.json`, which starts the OfficeAssistant image you built with `~/OfficeAssistant/build-image.sh` without pulling, mounts your `~/.m2/repository`, and offers ChatGPT, Claude and Gemini from the images built by `build-image.sh` in `~/OfficeAI_OpenAI`, `~/OfficeAI_Claude` and `~/OfficeAI_Gemini`.
So nothing needs publishing: `./try.sh --local`, or `./try.sh --jvm --local`.

The end to end tests are driven by Playwright, in two parts:

```bash
mvn -Pnative package
(cd e2e && pnpm install --frozen-lockfile && pnpm exec playwright install chromium && pnpm exec playwright test --project=setup)
./e2e/run.sh
```

The setup test runs the native program with a configuration of stand ins for Docker and xpra, and drives its setup page. It runs on Linux, Windows and Mac.
`./e2e/run.sh` starts OfficeAssistant and the deterministic mock AI through the native program, then builds an application through OfficeAssistant's page. It needs Docker, so it runs on Linux.
See [e2e/README.md](e2e/README.md).

## Releasing

Run the Release workflow on `main` from the Actions page. It publishes the program, then the site with its configuration.
Before the first release, and if a key may ever have leaked, run New key first. Release then moves everyone to the new release.
GitHub Actions builds the program on Linux, Windows and Mac, and publishes them as a release.
How it works is in [docs/design.md](docs/design.md).

## Licence

Apache 2.0. See [LICENSE.txt](LICENSE.txt).
