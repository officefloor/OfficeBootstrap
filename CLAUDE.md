# OfficeBootstrap

The program a person downloads to start OfficeAssistant.
It follows a configuration it downloads from `https://bootstrap.officefloor.net/configuration.json`.
It obtains Docker, installs xpra on Mac and Windows, starts Docker and the containers, starts the xpra client showing the application's window, and opens OfficeAssistant in the person's browser.
It is never an MCP server itself, and it holds no AI, build tool or business rule.

Public repository: https://github.com/officefloor/OfficeBootstrap. Licence: Apache 2.0.

## Read first

* [OfficeAssistant's architecture](https://github.com/officefloor/OfficeAssistant/blob/main/docs/architecture.md), locally `~/OfficeAssistant/docs/architecture.md`. This is the one place the architecture is described. OfficeBootstrap links to it and keeps only its own configuration.
* [OfficeAssistant's AI interface](https://github.com/officefloor/OfficeAssistant/blob/main/docs/ai-interface.md), locally `~/OfficeAssistant/docs/ai-interface.md`.
* [docs/design.md](docs/design.md): this program's design, building for each system, releases, signing, updates, and what comes next.

## Where this fits

* OfficeAssistant, `~/OfficeAssistant`, builds the container image with the web interface and browser, containing OfficeBuild's MCP server and command line tools.
* Each AI provider, `~/OfficeAI_Claude`, `~/OfficeAI_Gemini`, `~/OfficeAI_Antigravity` and `~/OfficeAI_Copilot`, builds an image that implements the agent interface.
* `~/OfficeAI_Mock` builds a deterministic test AI, used by the end to end tests here.
* OfficeBootstrap starts both, from the image versions its configuration names.
* OfficeBootstrap depends on OfficeAssistant's documented way of starting its image. OfficeAssistant never depends on OfficeBootstrap.
* People see the name OfficeAssistant, never OfficeBootstrap.

## The configuration

Published at `https://bootstrap.officefloor.net/configuration.json` from `site/configuration.json`, by `.github/workflows/site.yml`.
Publishing it needs no release of the program.

| Part | Holds |
| --- | --- |
| `version`, `minimumBootstrap` | The format, and the oldest program able to follow it |
| `user`, `dev` | The folders for OfficeAssistant's settings and for the applications, `{home}/.officefloor/user` and `{home}/.officefloor/dev` |
| `folders` | Further folders to create, such as the Maven repository, `{home}/.officefloor/m2`, and the AI's home, `{home}/.officefloor/ai/<provider>/home` |
| `network` | The Docker network joining the containers, so they reach each other by name |
| `tools` | Groups where one tool is needed, such as the container engine and xpra. Each option says how to detect, install and start it, for each system and architecture |
| `containers` | The images to run, in order. Each names its pinned image, ports, volumes, and the address answering when ready. `required` false lets an image not yet published be skipped. A `choice` group makes the person choose one, such as the AI, and only the chosen one starts |
| `display` | The xpra command showing the application's window, one for every system or one for each, and the address and xpra command that answer once its xpra server is ready. On Linux the client runs through XWayland, with `--env=GDK_BACKEND=x11`, as only then is it told where the desktop put a window, so OfficeAssistant can open the application's window again in place |
| `aiDisplay` | The same for the AI's own browser, naming the container it belongs to. It is skipped when that container is not running |
| `handover` | The address opened in the person's browser |
| `terms` | The terms the person agrees to before anything is done, with the address of the full terms. Agreeing is remembered, and asked again only when the terms change |

OfficeAssistant's container is also given how its release is tuned: the lines from which a change is warned of as large, in `OFFICEASSISTANT_RELEASE_WARN_LINES`, the least severity of a security finding that must be fixed, in `OFFICEASSISTANT_RELEASE_FOLLOW_UP`, and the most lines the fixes of final review may change, in `OFFICEASSISTANT_REVIEW_FIX_LINES`. Changing any reaches people when the configuration is published, with no release of either program. `ConfigurationTest` checks each configuration gives valid values.

Image tags are pinned, so every person gets the same versions. Moving to a new version is a change to the configuration, which reaches people when `site.yml` publishes it.

**Steps are data, never scripts.** Installing and starting use only the steps the program knows:

| Step | Does |
| --- | --- |
| `tell` | Tells the person something |
| `download` | Downloads over HTTPS, only from the component's `allowedHosts`, including after redirects, checking a SHA 256 when given. The file is `{download}` |
| `run` | Runs a command, in a folder if given. `interactive` lets it use the window. `detached` leaves it running |
| `wait` | Waits until a command succeeds or an address answers |
| `mergeJson` | Merges an entry into a JSON settings file, keeping all else in it |

Values such as `{home}`, `{user}`, `{dev}`, `{arch}`, `{program}` and `{engine}` are filled in, and a list is spliced into a command with `{name...}`.
`{userName}` is the person's login, and `{userFullName}` their full name as the system gives it, or their login. OfficeAssistant's container gets both, so each change is made under the person who asked for it. Both are removed from any message for the person's AI.
`{configurationFolder}` is the folder of a configuration read from a file, so it can name files beside it, as the local configuration names `site/questions.json`.
`{configuration}` is where the configuration was read, `{configurationKey}` the key it is signed with, and `{image}` a container's own image. OfficeAssistant's container gets all three, in `OFFICEASSISTANT_CONFIGURATION`, `OFFICEASSISTANT_CONFIGURATION_KEY` and `OFFICEASSISTANT_IMAGE`, so should it go wrong itself, it reads the configuration again to say whether a newer one is out. A configuration read from a file is given to the container with its signature. Starting again replaces a container whose pinned image changed.

### The questions

`site/questions.json` holds the questions the AI works through before a change is built: a new project's set, and a lighter one for each change after. Each set has its guidance for the AI, as the two are changed together. It is published beside the configuration, at `https://bootstrap.officefloor.net/questions.json`, which the configuration gives OfficeAssistant. Locally, OfficeAssistant reads the file in this repository, so a change to the questions is tried unpublished. OfficeAssistant reads them, OfficeBootstrap only publishes them. `QuestionsTest` checks them. See Requirements gathering in OfficeAssistant's `docs/lifecycle.md`.

## The people it serves

Often non technical. So:

* Every step is plain and fixed.
* Messages are plain words, saying what happened and what to do next.
* Every wait shows a plain message and a progress bar that keeps moving, so the person never thinks it has hung. This is a key part of the page, not decoration.
* Nothing costs money without the person approving it first.
* The person agrees to terms themselves, and gives administrator rights in the system's own box, never to this program.

## Rules

The rules of OfficeCloud apply here too: see `~/OfficeCloud/CLAUDE.md`. In particular:

* **Keep it small.** Every change means signing and notarising on three systems, so put anything that can live in an image there.
* **No dependencies at run time.** The JDK alone. Tests may use JUnit.
* **No telemetry.** Update checks send nothing that identifies the person or the computer. Command output is kept only in memory, and shown only in the message for the person's AI when a step fails.
* **Secrets never appear** in logs, error messages, `toString` output, code or repositories. Signing keys live only in GitHub Actions secrets.
* **All dependencies must be Apache 2.0 compatible.**
* **What is installed belongs in the configuration,** `site/configuration.json`, not in code. Code adds only new kinds of step, which need a new release.
* **Steps are data, never scripts.** Downloads only over HTTPS from each component's allowed hosts. Nothing is installed without the person approving it, with its cost shown.
* **When a step fails,** show the message for the person's AI, with personal details removed. Never send it anywhere.
* Java, with tabs. Match the surrounding style.
* The same writing style for documents and replies: short sentences, no dashes in prose, plain words.

## Building

* `./build-all.sh` builds every repository of OfficeAssistant on this computer, with nothing published, and `--test` then tests every one, ending with the end to end tests. It only coordinates, in order: each repository has its own `build-local.sh`, which builds it and puts what it makes where local development takes it from, and `test-local.sh`, which runs its tests. Every part is built before any is tested. The repositories sit beside this one, and a missing one is named with the `git clone` to get it. `--from <part>` carries on from a part, and `--list` lists them. This repository's own two scripts build the native program, and test it with the setup and end to end tests.
* GraalVM Community Edition 25, pinned in `.sdkmanrc`. Run `sdk env` first.
* Java 25 is the compile level, as the program is only ever built by GraalVM 25. This differs from OfficeFloor's Java 17 on purpose.
* `mvn package` builds and tests on the JVM. `mvn -Pnative package` also builds the native program, `target/officebootstrap`.
* `./try.sh` builds natively with the pinned GraalVM and runs the program, following `site/configuration.json` signed with the build's own key, for trying it by hand on Linux. `./try.sh --jvm` runs on the JVM instead, skipping the tests so the setup page opens in seconds. `--local` follows `local/configuration.json`, which starts the image built by `~/OfficeAssistant/build-image.sh` without pulling, mounts `~/.m2/repository`, offers Claude and Gemini from their locally built images, and starts the registry of packages built on this computer, Verdaccio in `officeassistant-registry` on `127.0.0.1:4873`, which OfficeCloud's `frontend/vite-plugin/install-local.sh` publishes to, and which OfficeAssistant's container reaches by name through `pnpm_config_` variables. With the local image, `./e2e/run.sh` also mounts `~/.m2/repository` and uses the local registry, so everything is proven together before anything is published. `--config <file>` follows any configuration. `--setup` shows every choice again, marking what is installed.
* The end to end tests are Playwright, in `e2e`. `pnpm exec playwright test --project=setup` runs the native program with stand ins for Docker and xpra, and drives its setup page. It runs on every system in CI. `./e2e/run.sh` starts OfficeAssistant and the mock AI with the native program, then builds an application through OfficeAssistant's page with OfficeBuild's MCP server. It needs Docker, so runs on Linux. A whole run is about seven hours, one test at a time on this computer. GitHub stops a job at six, so CI runs it as the parts of `e2e/parts.json`, at the same time. Each uses its own folders and ports. See `e2e/README.md`.
* `./e2e/verify.sh <image>` verifies an AI image meets OfficeAssistant's AI interface, calling it directly with a stand in OfficeBuild. A person signs in, in the AI's own window, so it is run by hand, never in CI. `./e2e/verify_ai_release.sh` verifies every AI image the configuration offers, before it is published.
* `local/configuration.json` must differ from `site/configuration.json` only in its `container`. `ConfigurationTest` checks this.
* How OfficeAssistant's container is started, in the configuration's `containers`, must match OfficeAssistant's `README.md` and `run-image.sh`: both folders, the Maven repository `{home}/.officefloor/m2` at `/home/assistant/.m2`, ports 7878 and 14500 on `127.0.0.1` only, the person in `OFFICEASSISTANT_PERSON_LOGIN` and `OFFICEASSISTANT_PERSON_NAME`, the questions' address in `OFFICEASSISTANT_QUESTIONS`, the release's tuning in `OFFICEASSISTANT_RELEASE_WARN_LINES`, `OFFICEASSISTANT_RELEASE_FOLLOW_UP` and `OFFICEASSISTANT_REVIEW_FIX_LINES`, its own image and configuration in `OFFICEASSISTANT_IMAGE`, `OFFICEASSISTANT_CONFIGURATION` and `OFFICEASSISTANT_CONFIGURATION_KEY`, and for local development the `:local` image with this computer's `~/.m2/repository` instead, so locally built components are used without publishing them.
* `./reset-docker.sh` removes OfficeAssistant's containers, the AWS Emulator and PostgreSQL containers the tests and local runs leave, and the network, so the next `./try.sh --local` starts afresh. Images, the registry's packages and `~/.officefloor` are kept. `--registry` removes the packages too. It asks first.
* Trying the program for real changes the person's settings. Give it another home with `-Duser.home=<folder>`, and stand ins on the `PATH`, so a real setup is left alone.
* `.github/workflows/site.yml`, run by hand on `main`, publishes `site/` to `https://bootstrap.officefloor.net` after the tests pass against it and every image it pins is released, to upgrade the configuration without a new program. Release publishes it too.
* Publishing `site/configuration.json` upgrades every person on their next start. Upgrades are planned, monthly or quarterly, so merging only moves `main` forward: see Upgrading people in [docs/design.md](docs/design.md).
* While developing, the configuration may pin an image's next version before it is released. CI's end to end test then loads it from the artifact its repository's build of `main` keeps, with `e2e/fetch-image.sh`, which needs the secret `IMAGE_ARTIFACTS_TOKEN`. The mock's version is pinned in `e2e/build/mock-image`.
* Resources the native program reads must be listed in `src/main/resources/META-INF/native-image/net.officefloor.bootstrap/officebootstrap/reachability-metadata.json`.
* CI is `.github/workflows/build.yml`. `.github/workflows/release.yml`, run by hand on `main`, releases to GitHub Releases, then publishes the site from the released commit, as `main` is the source of truth. `.github/workflows/new-key.yml`, run by hand, makes a new key for the configuration, before the first release or if a key may have leaked. The Mac program is signed on every push but not for pull requests, and notarised only for a release, or when `build.yml` is run by hand. Windows signing is written there, commented out until its certificate is registered.
* The configuration is signed with Ed25519. A program reads only its own key generation's configuration, `bootstrap.officefloor.net/<generation>/configuration.json` with `configuration.json.sig`, and follows it only if signed by the key built in. Many versions share a generation, which only New key moves on, making its key pair as a secret and deleting the old one. Nothing changes for people until Release, which then asks every older generation to upgrade. A configuration of only the word `upgrade` asks the person to download the newest, from `https://bootstrap.officefloor.net/download/`, trusting nothing else. New key makes each key, so nobody sees a private key, with `ROTATE_TOKEN`. A release is built and every test run with the current key pair, so the program tested is the one released. A `--config` file is checked too, with `<file>.sig` beside it. Every build other than a release makes its own key, generation 0, in `target/configuration-key`, and signs `site/` and `local/` configuration with it, so signing is proven locally. `try.sh` and the end to end tests sign with it too. See The configuration's key in [docs/design.md](docs/design.md).

## Status

Follows the configuration: Docker, installed and started if needed, then xpra, installed if needed, then the Docker network, then the OfficeAssistant container from its pinned image with both folders and its Maven repository mounted, then the xpra client showing the application's window, then OfficeAssistant's page in the person's browser.
The local configuration starts `OfficeAI_Claude` and `OfficeAI_Gemini`, each with its own home folder and the shared xpra display. The first start asks the person which to use, then remembers it, so a normal start does not ask again. Pressing Set up again asks all the choices again, with the current AI marked. The published configuration adds them when the images are published.
The Playwright setup test runs the native program on Linux, Windows and both Macs in CI, following a configuration of stand ins, so every kind of step, the setup page, the AI choice, Set up again, declining and failing are proven on each system.
The Playwright build test in `e2e` starts OfficeAssistant and `OfficeAI_Mock` with the native program, checks the first project is seeded from the template as a Git repository with its first change, that the first question is asked without the person saying anything, and that the application's window says the application will be shown in it, works through the new project's questions until the requirements are written and the project renamed from the answer, then changes the template's own application through OfficeAssistant's page, built without its tests while prototyping, even when the mock asks for them: built, a change its tests do not yet match still tried, a question, then fixed after the AI looks at the window, with no test run. It then adds sign in from OfficeCloud's catalogue, with a seeded user, and the key value store with its seed data, which the person chooses from the list of seed users in the window, as a password manager offers them, and the mock signs that user in through the window's tools, the application left running as nothing changed. After each turn it checks the application runs in its own window and answers inside the container, and that the mock's `usage` call finds the usage line of the prompt being tried. Each prompt is checked to be committed with only what it changed, and its history file in `changes`. It then presses Release, which first opens the AWS window by itself, and the person signs in against a stand in for AWS's sign in, first as the account's root user, so the page asks for their own administrator, which is made, AWS's sign in is forgotten in the web window, and they sign in again as it, then press Release again: the large change is warned of, the mock writes a test, is signed out as the change is made again so the release pauses and carries on, makes the change again from the prototype's diff, and the run reaches final review, before any attack. The test checks both branches, the tests as written, and the release's files. In final review the page shows the release's summary and the tests added, and a small fix of the heading is checked without the AI. The person then presses Looks good, release, so the mock attacks every endpoint with `request` and the window, once. The account is on AWS's Free account plan, so going live stops, asking the person to upgrade it, the AI guiding them by itself and answering their Get Advice with the release unchanged, and Continue release, once I've upgraded, pressed too soon, says so again, `main` unchanged until then, then once upgraded the person is asked once for their running budget, and the release pipeline is set up in AWS Emulator, with nothing asked, `main` and the `release` branch pushed to its CodeCommit, and a stand in for CodePipeline, in the release pipeline's build image, deploys the release branch's commit, in a run OfficeAssistant starts, to AWS Emulator, without the hosting the emulator lacks. Only once live is the release branch merged into `main`. The page then asks for the first administrator, who is added. It checks sending a prompt starts the next change, with the lighter questions, in a new conversation. A second test releases that change: another computer holds the release branch for another change, so the person is asked, and releases theirs in its place, a busy AI is waited for, tests that pass without the change go back after three tries, letting go of the release branch, a paused release is cancelled, a release renaming a field of the key value store that is live goes back as `store_shape_changed`, the field the change added kept, and a change of words only releases with `tests.json` saying `looks_only`. A fix in final review renaming the field that is live, within the limit, goes back as `store_shape_changed`, the fix kept, and once put back it is in final review again. Its fixes in final review then pass the limit, so it goes back to prototyping with them kept, then is released again. The person deletes the code's repository in AWS, so going live makes it again from this computer. Its first deploy fails, as the stand in for CodePipeline is asked to fail it, so the AI looks into it, finds it is in AWS, and going live pauses. OfficeAssistant starts again while paused, and the release is still paused there until Try again, which puts it live with nothing asked, as AWS is still connected. A database test then adds the database, with a migration and seed data, the mock's `live_migrations` saying none is live, and goes live, migrating a PostgreSQL standing in for the live database without its seed data. In the next change the person gives a spreadsheet and a PDF, picked and dropped, and the mock reads each whole through OfficeAssistant's tools, checked to be the same bytes, and gives back its summary, committed in `requirements.json` and found on `main` by the change after, then builds the price list in the spreadsheet's columns, with the shop's own prices, read in the application's window, while the files stay in `.examples`, never committed or pushed. A later change, told by `live_migrations` from `live.json` on `main` that the first migration is live, then while releasing from the live database read as the release starts, goes back as `migration_changed` when its first migration is changed, and as `schema_cleaned_too_soon` when it removes a column the live code still maps, then goes live keeping it. The next removes it, and its deploy fails on a later migration, so only the migration applied goes onto `main` as the release branch is let go. That migration edited goes back as `migration_changed`, as the live database applied it, though no code that went live has it. Released again, another computer's migration applied first is found under the release branch lock as `migration_missing`, and made again after it, it goes live. The next change's deploy migrates the live database, then the stand in for CodePipeline stops it before any stack changes, so going live pauses with `main` as it was, and Try again puts it live, migrating nothing again. The next adds Google's and Facebook's plug ins, tried through the stand in for each provider's sign in, and the person resets a forgotten password with the code read on the page standing in for email. Signing in by password is taken away, so going live pauses for each provider's secrets, which the person types, and a first administrator is asked for again, added by signing in with Google on the live application, which the stand in for CodePipeline serves once deployed, and the person signs in there with each provider. Taking Facebook away removes its provider and secrets from AWS. Taking signing in away whole keeps the user pool with its people, so Add an administrator says there is no way of signing in, and adding the password plug in again finds them as they were, and a second administrator is added by password. Another reads the person's own site in the web window, a stand in served on the test's network: the mock saves its logo, is refused an SVG, follows a link to another site, and is refused pressing a key or a button, as it only looks, so the person presses Browse the web, which the AI then only sees, signs in and presses Done, and is still signed in after OfficeAssistant starts again. Linux runs it in CI, with the template, OfficeBuild, OfficeCloud and OfficeFloor built from their repositories, and the Vite plugin in a local registry, until they are published.
Remembers tool and AI choices in `~/.officeassistant/`.
Shows plain messages and a progress bar that keeps moving, and offers Set up again from the moment the page opens until OfficeAssistant opens.
The page is shown for at least 3 seconds, so a quick setup still leaves time to see it and to press Set up again.
On failure, shows a message for the person's AI.
Proven natively on Linux with the local image, and with a stand in for xpra.
Builds natively on Linux, Windows and Mac in GitHub Actions, and releases when Release is run by hand.
Follows only a configuration signed by its generation's key, and a new key on release moves everyone to that release.
`bootstrap.officefloor.net` serves a placeholder page, over HTTPS, until the Site workflow first publishes `site/`.
Next: publishing the configuration to `bootstrap.officefloor.net`, and the AI container entry in the published configuration. The order of the wider work is Building it, in OfficeAssistant's `docs/lifecycle.md`.

Commit directly to `main`, only when asked.
