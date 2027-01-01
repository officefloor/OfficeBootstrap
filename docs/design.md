# OfficeBootstrap design

## Purpose

OfficeBootstrap is the program a person downloads to start OfficeAssistant.
It is there only for people who are not technical. A person who knows containers runs OfficeAssistant's image directly.

It is a small interpreter of a configuration it downloads.
The configuration says what to install and which images to start, so changes need no new version of the program.

The architecture of OfficeAssistant and every repository around it is in [OfficeAssistant's architecture](https://github.com/officefloor/OfficeAssistant/blob/main/docs/architecture.md), locally `~/OfficeAssistant/docs/architecture.md`.
This document covers only OfficeBootstrap.

In order, OfficeBootstrap:

1. **Obtains Docker.** It uses Docker already on the computer, starts it when it is installed but not running, or installs it with the person's approval.
2. **Obtains xpra.** On Mac and Windows, and on Linux where it is missing, it installs xpra, which shows the application's window from inside a container on the host's display.
3. **Creates the folders.** `~/.officefloor/user` holds settings, sign ins and the browser profile. `~/.officefloor/dev` holds one folder for each application. `~/.officefloor/m2` holds the Maven repository, so components are downloaded from Maven Central once.
4. **Creates the Docker network,** so the containers reach each other by name.
5. **Starts the containers.** OfficeAssistant first, then the chosen AI provider, from the pinned image versions in the configuration.
6. **Starts the xpra client,** which shows the application's window on the person's screen.
7. **Hands over.** The setup page moves on to OfficeAssistant in the person's own browser.

OfficeBootstrap is never an MCP server itself. All tools grow in OfficeBuild, which is contained in OfficeAssistant's image, and the image updates easily.

## Where this fits

| Project | Holds | Published to |
| --- | --- | --- |
| OfficeBootstrap | This program, and its configuration | GitHub Releases and `bootstrap.officefloor.net` |
| [OfficeAssistant](https://github.com/officefloor/OfficeAssistant) | The image with the web interface and browser, containing OfficeBuild's MCP server and command line tools | `ghcr.io` |
| `OfficeAI_Claude`, `OfficeAI_Gemini`, `OfficeAI_OpenAI`, `OfficeAI_Antigravity`, `OfficeAI_Copilot` | One image for each AI provider, implementing the agent interface | `ghcr.io` |

OfficeBootstrap knows the image names and versions, because its configuration gives them.
OfficeAssistant knows nothing of OfficeBootstrap.
How OfficeBootstrap starts OfficeAssistant's image, its ports and folders, is the documented command in OfficeAssistant's README. OfficeBootstrap runs that same command, so the two ways of starting cannot drift apart.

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
| Mac, Apple silicon and Intel | `macos-15` and `macos-15-intel`, joined by `lipo`. Intel is held on GraalVM 25.0.1, see "Intel Macs" | `OfficeAssistant-macos.dmg`, holding `Office Assistant.app` |

* `native-image` cannot build for another system, so each is built on its own GitHub Actions runner.
* Linux is built on the oldest Ubuntu runner, as the program needs that version of glibc or newer. It also needs `libz`, which every desktop Linux has.
* The two Mac builds are joined into one program for both chips, so there is one download.
* Linux is shipped in a `.tar.gz`, as that keeps the program runnable. A bare download is not.
* Mac is shipped as an app in a disk image, `.dmg`, beside Applications to drag it to, as Mac people expect. The scripts in `mac` make it. It has no icon in the Dock, as its page is in the browser, so an icon would bounce as though it never opened.
* `jpackage` is the fallback from the same code, should a native build ever fail on a system.

### GraalVM

GraalVM Community Edition 25, the same version locally, through `.sdkmanrc`, and in GitHub Actions.
Its licence is GPL 2 with the Classpath Exception, the same as OpenJDK. Part of GraalVM's runtime is built into the program, and the exception is what lets the program stay Apache 2.0.
Oracle's edition makes slightly faster programs, which does not matter for a program that mostly waits on downloads, and its terms are not open source.

### Intel Macs

GraalVM CE's last build for Intel Macs is for JDK 25.0.1. Found on the first GitHub Actions build, 1 December 2026.

Decided: the Intel Mac build stays on 25.0.1, pinned in `.github/workflows/build.yml`, while the other systems move on. It is dropped, and the Mac download becomes Apple silicon only, when it is good to stop supporting Intel Macs.

The cost: the Intel half of the Mac program gets no later security fixes from GraalVM. The program only installs Docker and xpra, starts containers and opens a window, so this is acceptable for now. If a fix that matters is ever needed before Intel Macs are dropped, `jpackage` with a normal JDK, which still supports Intel, is the way out for that build alone.

### No dependencies

The program uses the JDK alone. Nothing to check for licences, nothing for native image to need configuring, and a small program.
Its only test dependency is JUnit.

## What the person sees

A page in their own browser, served by the program on `127.0.0.1`, at a random port with a secret in its address, so no other computer or web site can use it. It shows one heading at a time:

1. **Checking what is installed.**
2. **Installing what OfficeAssistant needs,** only when something is missing. Each approval is a button on the page.
3. **Starting OfficeAssistant.**
4. **OfficeAssistant is ready,** then the page moves on to OfficeAssistant itself. The page is always shown for at least 3 seconds from when it opens, so even a quick setup leaves time to see it.

Above everything, in view from the moment the page opens other than while a question is asked, are two buttons. **Set up again** takes the person straight back to the choices, so they can change what is installed without restarting the program. **Get help** is greyed out, saying it is coming soon, until paid help from a person is available.

### Messages and progress

The person often waits while Docker downloads or installs. Messages and progress indicators are key parts of the page, not decoration. A still page makes a person think it has hung. So:

* A question is the only thing on the page, under OfficeAssistant's name, until it is answered, so the person sees only what they are asked.
* Otherwise a progress bar is always on the page. It fills as the checks and installs complete, and keeps moving while one of them runs.
* A second bar shows this step alone, as one step, such as installing Docker, can be most of the wait. A download says how much is downloaded, of how much, and about how long is left. Getting an image says how many of its parts are downloaded and unpacked. Anything else can not be measured, so the bar keeps moving, over the newest line the command writes. While an installer with windows of its own runs, a box says to look for another window, as the browser hides it and the person would wait on a button they can not see. With the computer's animations turned off, the bar fades in and out instead.
* A plain message says what is happening now, such as "Installing Docker. This can take a few minutes."
* After ten seconds on one step, the page says how long it has been working.
* The steps already taken are listed below, newest last.
* The page is shown for at least 3 seconds from when it opens. If the setup is ready before then, the page says so until the 3 seconds are up, so the person still has time to press Set up again. If the setup takes longer than 3 seconds, OfficeAssistant opens as soon as it is ready.
* When the setup ends, the page says what happened. A failure shows the message for the person's AI.

The xpra window opens for 5 seconds, confirming the display works.
The setup page then moves to OfficeAssistant in the person's own browser.

When a step fails, the page says what went wrong and shows the message for the person's AI. Get help from the AI they chose copies the message, then opens that AI's own chat, from its `chat` in the configuration, for them to paste it into. The message is never put in the address, so nothing is sent until they send it. Copy the message is beside it, and is the only button before an AI is chosen. All of it stays until the page is closed.

* **Passwords go to the system's own box,** such as `pkexec` on Linux, never to the page.
* **Running the program again while its page is open** shows that page again, instead of starting twice. Its address is kept in `~/.officeassistant/running` while it runs.
* **The program ends** once the page has moved on to OfficeAssistant, or has been closed.
* **If the browser can not be opened,** or with `--console`, the same steps run in the terminal instead.

A window of the program's own was considered. A browser is needed anyway, for signing in to each service and for OfficeAssistant itself, and a page looks the same on every system without adding toolkits to the native program.

## The configuration

Published at `https://bootstrap.officefloor.net/configuration.json`, from `site/configuration.json` in this repository, by `.github/workflows/site.yml`. Publishing it needs no release of the program, and no change to `officefloor.net`.

| Part | Holds |
| --- | --- |
| `version`, `minimumBootstrap` | The format, and the oldest program able to follow it. An older program asks the person to download the newest |
| `user` | The folder for OfficeAssistant's settings, sign ins and browser profile, `{home}/.officefloor/user`, mounted at `/home/assistant` |
| `dev` | The folder for the applications, `{home}/.officefloor/dev`, mounted at `/work` |
| `folders` | Further folders to create, such as the Maven repository at `{home}/.officefloor/m2`, mounted at `/home/assistant/.m2`, and the AI's home at `{home}/.officefloor/ai/<provider>/home` |
| `network` | The Docker network joining the containers, such as `officeassistant` |
| `tools` | Groups where one tool is needed, such as the container engine and xpra. The first already installed is used, otherwise one is installed. A group can be optional |
| `containers` | The images to run, in order. Each names its title, container name, pinned image, whether to pull, whether it is required, its run arguments, the address answering when ready, its timeout, and an optional `choice` group with a description for the person, whether it is `free` to try, and its `cost` in plain words. Only the chosen container of a group starts |
| `display` | The xpra client command showing the application's window, the address and xpra command answering once its xpra server is ready, and the timeout |
| `aiDisplay` | The same for the AI's own browser. It names the container it belongs to, so it is skipped when that container is not running |
| `handover` | The address opened in the person's browser |
| `terms` | The terms the person agrees to before anything is done, and the address of the full terms, over HTTPS |

**Steps are data, never scripts.** Installing and starting use only the steps the program knows:

| Step | Does |
| --- | --- |
| `tell` | Tells the person something |
| `download` | Downloads over HTTPS, only from the component's `allowedHosts`, including after redirects, checking a SHA 256 when given. A fault likely to pass, such as a dropped connection or a server briefly unavailable, is tried up to three more times. The file is `{download}` |
| `run` | Runs a command, in a folder if given. `interactive` lets it use the window, such as an installer asking for a password. `detached` leaves it running. `restart` is the exit status saying the computer must restart: on Windows the person is asked, then Office Assistant opens again by itself and runs the steps again. `problems` gives plain words for other exit statuses. `guides` gives, by exit status, what the person changes in the settings shown as their computer starts, with steps for each make and for each processor, and a general one. `computer` is the command saying the make, then the processor. The page has a button restarting into those settings |
| `wait` | Waits until a command succeeds or an address answers |
| `mergeJson` | Merges an entry into a JSON settings file, keeping all else in it |

Nothing is installed without the person approving it, with its cost shown.

**The terms come first.** Before any folder is made or command run, the person reads the terms and presses I agree, with a link to the full terms, the Apache License 2.0. The terms say OfficeAssistant is free and given as is, that the AI can make mistakes, and that the person is responsible for their AWS account, its costs, and the applications they put live. Agreeing is kept in `~/.officeassistant/settings.json` as the SHA 256 of the terms, so a change to the wording asks everyone again, and Set up again does not. Saying no stops with nothing done. The wording is in the configuration, so it changes without a release.
Values such as `{home}`, `{user}`, `{dev}`, `{program}`, `{arch}`, `{engine}` and `{xpra}` are filled in, and a list is spliced into a command with `{name...}`.
`{userName}` and `{userFullName}` are the person's login and full name, which OfficeAssistant's container gets to say who asked for each change. `{configurationFolder}` is the folder of a configuration read from a file.

The questions OfficeAssistant works through before building a change are published beside the configuration, from `site/questions.json`. See the Questions section in [CLAUDE.md](../CLAUDE.md).
A system key can be `linux`, `mac` or `windows`, or name the architecture, such as `mac-arm64`, so a download matches the computer.

**Kept between runs,** in `~/.officeassistant/`, never with secrets:

* `settings.json`: the tool chosen in each group, and optional tools declined, so the person is not asked again.
* `configuration.json`: the last configuration read, used when the internet is not available.

**Choices are easy to see at a glance.** Each is a button with its name, and its description smaller under it. The description is a few words, such as what it costs. A tool already on this computer is green, listed first, and says Already installed at its top right. The AI in use is green too, and says Currently selected there. Any other choice is blue.

**Setting up again,** with `--setup`: every choice is shown again, marking what is already on this computer. Whatever is chosen but missing is installed, with the person's approval, and the choices are kept.
The setup page offers Set up again at the top, from as soon as it opens until OfficeAssistant opens, other than while it asks a question.
The page is shown for at least 3 seconds, so the button is always there long enough to be seen and pressed.
It takes effect after the current step finishes, so nothing is left half done.
Pressing it before the page opens OfficeAssistant stops the opening, and the choices are shown again.
If the setup takes longer than 3 seconds, OfficeAssistant opens as soon as it is ready.

**Docker on Mac.** Its app is copied to Applications, which needs no password. Its settings are then written before it first starts, so none of its own windows open: its terms, which the person agreed to when asked to install it, its welcome, and its dashboard. With settings already there, Docker takes itself as an older version and asks for a password, to put its commands and socket where every account finds them. So the settings also say to keep to the person's own folders, as Docker does by itself when new. Office Assistant finds Docker by its full path, so needs neither. On Intel, xpra's full download is used, as its Light one has no `xpra` command.

**The window on Mac.** Before its first word, the Mac's xpra looks up the computer's own name on the network, which took 37 seconds on GitHub's Macs, while xpra's server hangs up after 20. So no window opened, though setup said all was ready. Both containers are given `XPRA_SOCKET_TIMEOUT`, so their servers wait 300 seconds. It changes only how long a new client may take. The Mac also asks whether Xpra can find devices on local networks, which none of its options tried stop, so the person is told beforehand to press Allow.

**Docker on Windows.** It is installed for one person, which needs no administrator. First the configuration checks virtualisation is on, before Docker is downloaded, and adds or updates WSL 2 if needed. Should Windows not add it, its own reason is in the message for the AI. A step ending with its `restart` status has the person asked to restart. Windows then opens Office Assistant again as they sign in, and it carries on without asking to install again. Still needing a restart after one is a failure, so it never asks forever. Virtualisation being off shows the guide for the computer's make: HP, Dell, Lenovo, ASUS, Acer, or a general one. Its button has Windows restart straight into the computer's settings, for which Windows asks permission. Where Windows can not, the guide says the key to press instead. Still off afterwards, the guide is shown again. The words are in the configuration, in `guides`, so another make needs no release. Programs up to 0.2.2 say only what is wrong, from `problems`. Docker installed before for everyone is used when it works. When it does not start it is left alone, as it may hold someone's work, and the person is given the message for their AI. Only the usual path is automated, and anything unusual is handed to their AI.

**Restarting only when needed.** Each container is labelled with a fingerprint of how it was started. Running again leaves it running if the image and the fingerprint match, and starts it again otherwise, such as after the configuration mounts a new folder.

### The configuration's key

Whoever changes what `bootstrap.officefloor.net` serves could otherwise change what every person installs. So the configuration is signed, and the program follows it only if the signature is right.

* **A key for each generation.** Each key is an Ed25519 key pair, and a number, its generation. A program has its generation's public key built in, and reads only its own generation's configuration, at `https://bootstrap.officefloor.net/<generation>/configuration.json`, with the signature in `configuration.json.sig` beside it. Java has Ed25519 with no dependency.
* **Many versions share a generation.** Only New key moves it on. Every release builds with the current one, so its configuration reaches every version of that generation.
* **Nobody sees the private key.** New key, run by hand, moves the variable `CONFIGURATION_GENERATION` on, makes that generation's key pair, keeps it only as the secret `CONFIGURATION_PRIVATE_KEY_<generation>`, and deletes the old generation's private key, as nothing signs with it again. A workflow's own token can not change secrets or variables, so New key uses `ROTATE_TOKEN`, a fine grained token for this repository alone, with Secrets and Variables read and write. It expires, so it is made again before then. Run New key before the first release, and whenever a key may have leaked, then Release.
* **Nothing changes for people until Release.** After New key, the old generation's configuration stays as it was, signed with the old key. The Site workflow then publishes only to the new generation, which no program reads yet, so Release should follow soon.
* **Release moves everyone on.** `main` is the source of truth, so Release publishes the program, then the site from the released commit, with its configuration signed under the current generation, then replaces every older generation's configuration with the word `upgrade`. So a new key and a new configuration go out together with the program. A program reading only that word asks the person to download the newest OfficeAssistant, from the address built into it. It trusts nothing else in that file, so the word needs no signature, and works even if a key is lost. The download address, `https://bootstrap.officefloor.net/download/`, is OfficeFloor's own, and sends people on to the latest release, so if the downloads ever move, only that redirect changes.
* **Every generation is kept.** The `gh-pages` branch holds each generation's folder. Release and Site publish only the current one, with `.github/scripts/publish-site.sh`, and only Release asks older ones to upgrade, once there is a program to upgrade to.
* **What it does not stop.** Someone holding both the site and the current private key could serve anything to that generation, and could stop it being told to upgrade. Someone holding only the site could serve an older signed configuration of the same generation. The private key is only in GitHub's secrets, so guard GitHub sign in, and the domain with a registrar lock and two factor sign in.
* **Kept for when offline.** The last configuration followed is kept with its signature, in `~/.officeassistant/`, and is checked again before it is used. A configuration that is not signed is never followed, and the kept one is used instead if there is one.
* **Files are checked too.** A configuration file given with `--config` is followed only if signed by the same key, in `<file>.sig` beside it.
* **Every build other than a release has a key of its own.** `BuildKey`, run by Maven before the tests, makes a key pair in `target/configuration-key`, cleared with the build, as generation 0, builds it in, and signs `site/configuration.json` and `local/configuration.json` with it. The tests, `try.sh` and the end to end tests sign their configurations with it too. So the program checks a signature on every run, and signing is proven on every build before it goes live. In CI, one such key is shared by a build's jobs, so the joined Mac program has one key. No release trusts it.
* **A release is tested with its own key.** Release puts the current generation's key pair from the secret in `target/configuration-key` of each job, so the program is built with it, and every test, the setup tests on each system and the end to end tests sign with it. The program tested is the program released, and nothing is published unless every test passes. The key pair is removed when each job ends, and a release keeps no test report, as a report holds what the key signed.

## The containers

The configuration starts OfficeAssistant, then the chosen AI provider.

The AI providers share a `choice` group. Setup asks which to use the first time, before starting anything. OfficeAssistant is the framework around the AI, so it favours none: every AI looks the same until the person has chosen one, and only the order differs, by cost then by name. Those marked `free` come first, under Free to try, and the others under Needs payment before you start, so a person can get somewhere at no cost before they pay. Each says only who it is from and its `cost`, in a few words, so the choice is easy to see. How to sign in, and any limits, are for the AI's own sign in page. An offer that changes is a change to the configuration, with no release. The choice is kept in `~/.officeassistant/settings.json`, so a normal start uses it without asking. Only the chosen provider's container starts, using the shared name `officeassistant-ai` and the shared xpra port. Pressing Set up again asks all the choices again, with Currently selected at the top right of the current AI's button, so the person can switch providers without changing the configuration. Each provider keeps its own home folder, so switching back keeps its sign in.

OfficeAssistant's image holds the web interface, OfficeBuild's MCP server and command line tools, Chromium and the xpra server.
OfficeAssistant itself has no MCP server. OfficeBuild provides it, listening on 7879 on the Docker network only.
Only three ports are published, all on the person's `127.0.0.1`:

| Port | Holds |
| --- | --- |
| `7878` | OfficeAssistant's web interface |
| `14500` | OfficeAssistant's xpra server, which shows the application's window |
| `14501` | The AI's xpra server, which shows the AI's own browser |

The AI container is on the Docker network only, apart from its xpra port. It implements the agent interface in OfficeAssistant's `docs/ai-interface.md`, and reaches OfficeBuild's MCP server, contained in OfficeAssistant's image, by name.

The containers mount OfficeAssistant's user folder, the AI's own home folder and the applications folder.
Nothing else of the person's computer is mounted.

The local configuration offers `OfficeAI_Claude`, `OfficeAI_Gemini` and `OfficeAI_OpenAI`, each with its own home folder, sharing the xpra display, and asks which to use.
The published configuration offers the same two from their pinned images. There Claude signs in with an API key, as Anthropic allows no other product to offer signing in with a Claude account without its approval, so its cost says the person pays for what they use. Signing in with the account is for development only. The AI chosen is required, so one that can not be downloaded stops the setup with a plain message.
A container with `required` false is skipped, with a plain message, when its image is not available yet.

### How xpra shows the application's window

OfficeAssistant runs in the person's own browser at `http://localhost:7878`.
The image starts an xpra server for the application's window, listening on port 14500.

OfficeBootstrap waits until the container answers, then runs this until it succeeds:

```
docker exec officeassistant python3 -c "import socket; socket.create_connection(('127.0.0.1', 14500), 1).close()"
```

It checks the port inside the container, because Docker answers on the published port before the server inside the container is listening.
Checking the port does not connect as an xpra client, so OfficeAssistant is not told a screen connected.
Then it starts:

```
xpra attach tcp://127.0.0.1:14500
```

The xpra client runs on the person's computer and shows the application's window, so the person sees windows appear, which confirms the display works.
Until there is an application to try, the window says the application will be shown in a window like it. See The application's window in OfficeAssistant's `docs/lifecycle.md`.
On Mac and Windows, xpra is installed by OfficeBootstrap.
On Linux, xpra is installed from xpra.org's own packages, so the client matches the server in the image.
Only the client packages are installed, so the computer's own xpra server does not take port 14500.

The AI image has its own xpra server, listening on 14500 inside its container, published as `127.0.0.1:14501`.
OfficeBootstrap checks it the same way inside the AI container, then runs:

```
xpra attach tcp://127.0.0.1:14501
```

The xpra client attaches at setup, but no AI window opens yet.
The AI's browser opens only when the person presses Sign in in OfficeAssistant. It then shows the provider's sign in page.
The AI's browser profile is in the AI's home folder, so sign ins survive a new image.
OfficeAssistant's browser profile is in its user folder.

## Trying locally

Everything builds and runs locally with nothing published.

* `--config <file>` follows a configuration from a file instead of the published one.
* `local/configuration.json` is the published one, except that it starts the local OfficeAssistant image without pulling, mounts this computer's `~/.m2/repository` in place of `~/.officefloor/m2`, so components built with `mvn install` are used without publishing them, offers the local ChatGPT, Claude and Gemini images, signing in to Claude with the person's account, and starts the local registry. A test checks the two differ only there.
* The local registry is Verdaccio, in the container `officeassistant-registry`, on `127.0.0.1:4873` and to the other containers by name. It holds npm packages built on this computer, such as `@officefloor/officecloud-vite`, as `~/.m2/repository` holds Maven's, so they are used without publishing them. Its packages are kept in the volume `officeassistant-registry`. OfficeCloud's `frontend/vite-plugin/install-local.sh` publishes to it, starting it on the `officeassistant` network when not running. OfficeAssistant's `run-image.sh` uses it the same way for the local image. OfficeAssistant's container reaches it by name through two variables, `pnpm_config_registry` and `pnpm_config_minimum_release_age_exclude`, as its home is a volume, and pnpm 12 reads `pnpm_config_` variables though not `npm_config_` ones. With the local image, `./e2e/run.sh` does the same.
* `./try.sh --local` builds the program and follows `local/configuration.json`.

The local images are built by `~/OfficeAssistant/build-image.sh`, and `build-image.sh` in `~/OfficeAI_Claude`, `~/OfficeAI_Gemini` and `~/OfficeAI_OpenAI`.
On this computer's own Linux, the xpra client shows the application's window, and `http://localhost:7878` reaches the page in the host browser.

## End to end tests

The end to end tests are driven by Playwright, in `e2e`, in two parts.

The setup test confirms the native program follows a configuration on each system.
GitHub's Windows and Mac runners can not run Linux containers, so its configuration installs and starts a stand in container engine, and shows windows with a stand in xpra.
It uses every kind of step: a download over HTTPS checked by its SHA 256, commands kept, detached and interactive, a wait and a JSON merge.
Playwright drives the setup page in a browser: choosing the AI, approving the install, being handed over, then starting again, and Set up again.
In the console it confirms nothing is installed without approval, and that a failure gives a message for the AI without personal details.
Each native job runs it with the program it built, and the Mac universal program is run too.

GitHub at times has no Apple silicon Mac free, and gives up on its job after 15 minutes. That happened about three times in ten in December 2026. A release then goes out without the Mac download, and the page says it is coming soon, as `publish-site.sh` finds the release has none. Linux, Windows and every end to end test must still pass. Release run again with Mac only ticked builds, tests, signs and notarises the Mac program from the same commit and key, without the end to end tests, which the release passed, and adds it to that release. Joining the two halves, signing and notarising are on an Intel Mac, which is nearly always free, so the signed program is run there, and its Apple silicon half before it is signed.

The build test, `e2e/run.sh`, starts OfficeAssistant and `OfficeAI_Mock` through the native program.
It uses its own Docker network, container names, folders and ports, so it does not touch a running OfficeAssistant.
Playwright types prompts on OfficeAssistant's page. The mock writes a small Maven application, and OfficeBuild's MCP server builds it inside OfficeAssistant's container, without its tests while prototyping, so each change is tried at once.
The page shows the build, then a change its tests do not yet match still tried, a question answered with a button, and a fix made after the AI looks at the window. No test runs while prototyping.
The mock has no AI provider. Its control port records the turns and is published only on `127.0.0.1`.
OfficeAssistant and the mock run as Linux containers, so the build test runs in the Linux job, after the native jobs.
Locally it builds both images from their repositories. In CI it uses the images pinned: OfficeAssistant's in `site/configuration.json`, and the mock's in `e2e/build/mock-image`, each released or from its repository's build of `main`. See [Upgrading people](#upgrading-people).

## Releases

Every push and pull request builds, tests and tries the program on each system.
Release, `.github/workflows/release.yml`, run by hand on `main`, releases the version in development, the revision in `pom.xml` without `-SNAPSHOT`, as every release job does:

1. It checks every image the configuration pins is released.
2. Each system's program is built, tested and tried, with the current generation's key, and the Mac program is signed and notarised. See [The configuration's key](#the-configurations-key).
3. The two Mac builds are joined.
4. Each is packaged under the name people see, with `SHA256SUMS.txt`.
5. A draft release is created with every file attached, and tagged.
6. Only then is it published, so nobody ever gets half a release.
7. The site is published from the released commit, and every older generation is asked to upgrade.
8. Development moves to the next patch, such as `0.2.1-SNAPSHOT`, once the native builds and the end to end tests pass on it, as `main` requires both. GitHub having no Mac free fails only this step, so run that job again.

When only this program changed, and the images pinned are as last released, Release can be run with Without end to end ticked. It then does not wait hours for the tests of building through OfficeAssistant. Every system's build, its tests and its setup test must still pass. The end to end tests still run on `main`, for the push and for the next version.

With Without Mac ticked, it goes out without the Mac download, waiting for neither a Mac nor Apple's check. The page then says the Mac is coming soon, until Release is run with Mac only ticked.

A version with a hyphen, such as `0.2.0-rc1`, set as the revision first, is published as a pre-release, which GitHub's "latest" skips. It publishes only the program, not the site, as people never download it.

The Site workflow publishes the site alone, to upgrade the configuration without a new program, which may stay the same for some time, as it always starts the OfficeAssistant the configuration pins.

File names carry no version, so the newest is always at:

```
https://github.com/officefloor/OfficeBootstrap/releases/latest/download/<file>
```

Release files are free to host and download from a public repository, with no limit on total size or bandwidth. Standard GitHub Actions runners are free for public repositories.

## Signing

Without signing, the Mac refuses to open the program, and Windows warns the person to stop.
Both are written in `.github/workflows/build.yml`. Mac signing is on. Windows signing is commented out until its certificate is registered.

### Mac

* Needs Apple Developer Program membership, US$99 a year. Joining as an organisation shows its name, and needs a D-U-N-S number.
* `codesign` with the Developer ID certificate and the hardened runtime, then `notarytool` to have Apple check it, failing unless Apple accepts it.
* Signed on every push, before the setup test, so the program tested is the one people get. Pull requests are not given the secrets, so their program is not signed.
* Notarised only for a release, as only a release is downloaded, and Apple can take hours. Running `build.yml` by hand notarises too, so notarising is proven without a release. The submission's id is shown at once. After an hour the job stops, saying Apple is still checking, and is run again once Apple accepts it. A release is published only once Apple accepts its program.
* The certificate is `Developer ID Application: Daniel Sagenschneider (Z8NACV4788)`, valid until 16 January 2028. Renew it before then, and replace `MACOS_CERTIFICATE_P12` and `MACOS_CERTIFICATE_PASSWORD`.
* A native program needs no special permissions under the hardened runtime, as it makes no code while running.
* The app is notarised and Apple's answer stapled to it, then the same for the disk image holding it, so each opens without the Mac asking Apple online. Both are signed.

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

OfficeAssistant's image is updated separately. The configuration pins the image version, so moving everyone to a new version is a change to `site/configuration.json`. See [Upgrading people](#upgrading-people).

## Upgrading people

Each upgrade means a download for the person, and the people OfficeAssistant serves are small businesses. Upgrading them with every change would tire them, so upgrades are planned, monthly or quarterly.
Changes are merged all the time. Merging only moves `main` forward. Nothing a person runs changes.

A release moves through three steps, each its own deliberate act:

| Step | Repositories | How | Who gets it |
| --- | --- | --- | --- |
| 1. Release the components and tools | OfficeCloud, OfficePayment, OfficeBuild with its platform BOM | Each repository's release job, run by hand, tags the version and uploads to Maven Central | Developers who choose the new version. People get it only through step 2 |
| 2. Release the images | OfficeAssistant, each `OfficeAI_<provider>` | Each repository's `release.yml`, run by hand, publishes the image as that version and `latest`, tags it, and moves `VERSION` to the next patch | Only people running the image by hand with `latest`. People using OfficeBootstrap get it only through step 3 |
| 3. Upgrade people | OfficeBootstrap's `site/configuration.json` | `site.yml`, run by hand, checks every pinned image is released, then publishes the configuration | Everyone, on their next start |

* **Every release job works the same way, as a Maven release does.** It is run by hand on `main`, releases the version in development, tags the code with it, then moves development to the next patch, such as `0.1.0` to `0.1.1`. A version given, such as `0.2.0` or `1.0.0`, makes a minor or major release instead. A version must come after the last release. Nobody pushes a `v*` tag by hand. For an image, the version in development is in the repository's `VERSION` file.
* **Step 3 is the upgrade people feel.** Steps 1 and 2 can happen as often as useful, to try a release candidate or gather changes. Step 3 is monthly or quarterly.
* **What people get is pinned.** OfficeAssistant's image contains OfficeBuild, whose version is the platform BOM's version, so the configuration's pinned image also pins the components applications start from. See OfficeBuild's design.
* **The template moves forward on its own,** with Dependabot, released and tagged by its own job. The platform is locked to the template's latest release as the platform is released, once its versions shared with the platform, such as Playwright, agree. So the template reaches people only with the monthly upgrade carrying that platform. See The template in OfficeBuild's design.
* **Only releases are published to the registry.** To try a change on this computer, build the image locally into the container cache, with each repository's `build-image.sh`.
* **Each build of `main` keeps its image as an artifact**, for Intel, named with the version in development, such as `officeassistant-0.1.1`, for 90 days. Running a repository's Image workflow by hand on `main` builds it again, quickly when its tests are skipped. The release job starts that build for the next version itself, as a push by a workflow starts no other workflow.
* **`main` takes only a commit its checks passed on,** a release's own among them. So each release job puts the next version on a branch of its own, starts the checks there, and moves `main` to it once they pass, with `.github/to-main.sh`. Should they fail, the release is still out, and `main` is as it was, so fix `main` and run that job again.
* **Development pins the next versions.** OfficeBootstrap's configuration names the version each image is developing, such as `officeassistant:0.1.1`, as soon as work needs it. Its end to end tests in CI put each pinned image into the container cache with `e2e/fetch-image.sh`: a released image is pulled from the registry, and one not yet released is loaded from the newest artifact of its repository's builds of `main`. Released comes first, as an artifact built before the release may still be kept. With neither, the tests fail, saying which Image workflow to run. Images not being changed stay at their released versions, so they are pulled.
* **Reading another repository's artifacts needs a token.** A workflow's own token reads only its own repository's. OfficeBootstrap keeps a fine-grained token with read access to the Actions of the image repositories as the secret `IMAGE_ARTIFACTS_TOKEN`.
* **A version with a hyphen**, such as `0.2.0-rc1`, is a release candidate. It never becomes `latest`.
* **A security fix** may be a step 3 of its own, outside the plan.
* **Everything in the configuration is part of the upgrade.** A change to `site/configuration.json` that keeps the same images, such as a new folder or mount, still changes what people run. It goes out with the next upgrade, never on its own.

`site.yml` publishes the configuration only when run by hand on `main`, so merging a change to `site/` only moves `main` forward. It first checks every image the configuration pins is released, so people are never pointed at an image they cannot pull. So an upgrade is: release each image being changed, then publish the configuration.

## Download page

People should land on one page with one button that picks their system, never on a GitHub Releases page.
The plan is to make `https://officefloor.net` that page, and move OfficeFloor's own site to `https://framework.officefloor.net` or similar.
The page links to the files above.

## What comes next, in order

| Next | Why it waits |
| --- | --- |
| Publishing the configuration to `bootstrap.officefloor.net` | Needs OfficeAssistant's, ChatGPT's, Claude's and Gemini's images released, then New key and the first Release, which publishes it. The domain, its HTTPS and GitHub Pages already serve a placeholder page from the `gh-pages` branch, which Release publishes over |
| Updating itself, and the signed `latest.json` | Nothing to update until a second release |
| Windows signing | Windows needs its certificate registered |
| Windows and Mac steps in the configuration, proven on real computers | As decided: Linux first |
| Checks for BitLocker | Windows only |
