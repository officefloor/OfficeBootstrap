# End to end tests

Playwright drives the whole solution, as a person would, in two parts.

| Project | Proves | Needs | Runs in CI on |
| --- | --- | --- | --- |
| `setup` | The native program follows a configuration on this system, and its setup page works | Node | Linux, Windows, Mac on Apple silicon and Intel, and the universal Mac program |
| `build` | An application is built through OfficeAssistant's page, with the mock AI and OfficeBuild | Docker and Node | Linux |

GitHub's Windows and Mac runners can not run Linux containers. So the `setup` test uses stand ins for Docker and xpra, proving the parts of OfficeBootstrap that differ on each system. OfficeAssistant and the mock run as Linux containers everywhere, so the `build` test runs once, on Linux.

Both use the native program, `target/officebootstrap`, or the one named by `OFFICEBOOTSTRAP`.

```bash
mvn -Pnative package
cd e2e
npm ci
npx playwright install chromium
```

## Setup

```bash
npx playwright test --project=setup
```

Each test gives the program a home folder of its own, with `-Duser.home`, so a real setup is left alone.
`setup/configuration.template.json` installs and starts a stand in container engine, from `setup/standins`, using every kind of step:

* `tell`.
* `download` over HTTPS, from an allowed host, checked by its SHA 256.
* `run`, kept, detached and interactive.
* `wait` until a command succeeds.
* `mergeJson`, keeping what the file already held.

The stand ins are small Node programs, with a launcher for Linux and Mac and a `.cmd` for Windows. They record what they are asked in the home folder's `standin` folder, which the tests read. A stand in container answers on its published ports, so readiness, xpra's port and the handover are real.

The tests:

1. The first start asks which AI, asks to install the engine, then hands over to OfficeAssistant after at least 3 seconds. The download, the merged settings, the folders, the network, the containers and both xpra windows are checked.
2. The next start, in the console, asks nothing and uses the AI chosen.
3. Set up again, pressed on the page, shows the choices with the current AI marked, and starts the new choice.
4. Declining the install changes nothing.
5. A download that is not the file expected gives the message for the AI, without the home folder in it.

On Linux a stand in `xdg-open` lets Playwright's browser show the setup page, as the runner has no desktop. On Windows and Mac the system's own way of opening the browser is used, so it is tested too.

## Build

```bash
./e2e/run.sh
```

The script:

1. Builds the local OfficeAssistant and mock AI images, unless published images are named.
2. Starts both through the native program.
3. Runs `npx playwright test --project=build` against OfficeAssistant's page.
4. Clears everything it created, showing the containers' logs if it failed.

The test tells the mock what to answer, which files to write and which of OfficeBuild's MCP tools to call. The mock writes `build/application`, a small Maven application, and OfficeBuild builds it with its tests inside OfficeAssistant's container. The mock puts OfficeBuild's answer in its reply, so the page shows what really happened:

1. The application is made, and its tests pass.
2. A change that breaks its test is caught, and the page says why.
3. A question waits for the person, who answers with a button.
4. The fix passes again.
5. While the AI is signed out, the page asks the person to sign in.

The first build downloads what Maven needs into the test's own user folder, so it takes a minute or two.

It uses its own network, container names, folders and ports, so it does not touch a running OfficeAssistant.

It builds both images locally first, from `~/OfficeAssistant` and `~/OfficeAI_Mock`. Set `OFFICEASSISTANT_REPO` or `OFFICEAI_MOCK_REPO` to use other folders.

CI uses the images pinned instead: OfficeAssistant's in `site/configuration.json`, and the mock's in `build/mock-image`. `fetch-image.sh` puts each in the container cache. A released image is pulled. One not yet released, as while developing its next version, is loaded from the artifact its repository's build of `main` keeps, which needs the secret `IMAGE_ARTIFACTS_TOKEN`. With neither, it fails, saying which repository's Image workflow to run by hand on `main`. The same works locally, with `GH_TOKEN` set, such as from `gh auth token`:

```bash
GH_TOKEN=$(gh auth token) ./e2e/fetch-image.sh ghcr.io/officefloor/officeassistant:0.1.1 officefloor/OfficeAssistant
```

To test other images, already in the container cache or else pulled:

```bash
OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:0.1.0 \
OFFICEAI_MOCK_IMAGE=ghcr.io/officefloor/officeai-mock:0.1.0 \
./e2e/run.sh
```

## When a test fails

Playwright keeps a trace, a screenshot and a video of each failed test in `test-results`, and a report in `playwright-report`. CI keeps the report as an artifact. Open a trace with `npx playwright show-trace <trace.zip>`.
