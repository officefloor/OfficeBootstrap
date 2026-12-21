# End to end tests

Playwright drives the whole solution, as a person would, in two parts.

| Project | Proves | Needs | Runs in CI on |
| --- | --- | --- | --- |
| `setup` | The native program follows a configuration on this system, and its setup page works | Node and pnpm | Linux, Windows, Mac on Apple silicon and Intel, and the universal Mac program |
| `build` | An application is built through OfficeAssistant's page, with the mock AI and OfficeBuild | Docker, Node and pnpm | Linux |
| `verify` | An AI image meets [OfficeAssistant's AI interface](https://github.com/officefloor/OfficeAssistant/blob/main/docs/ai-interface.md) | Docker, Node, pnpm, xpra, and a person to sign in | Never. Run by hand |

GitHub's Windows and Mac runners can not run Linux containers. So the `setup` test uses stand ins for Docker and xpra, proving the parts of OfficeBootstrap that differ on each system. OfficeAssistant and the mock run as Linux containers everywhere, so the `build` test runs once, on Linux.

Both use the native program, `target/officebootstrap`, or the one named by `OFFICEBOOTSTRAP`.

```bash
mvn -Pnative package
cd e2e
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
```

## Setup

```bash
pnpm exec playwright test --project=setup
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
3. Runs `pnpm exec playwright test --project=build` against OfficeAssistant's page.
4. Clears everything it created, showing the containers' logs if it failed.

When the page opens, OfficeAssistant seeds the first project, `my-application`, from OfficeBuild's template, showing a progress bar. The test checks the template's files are there, with OfficeBuild's version and the project's name written in.

The test tells the mock what to answer, which files to write and which of OfficeBuild's MCP tools to call. The mock changes the template's own application with the files in `build/application`, its greeting and the tests' data, and OfficeBuild builds it with its black box tests inside OfficeAssistant's container. The mock puts OfficeBuild's answer in its reply, so the page shows what really happened:

1. Once the questions are answered, the application runs for the person to try: on AWS Emulator in the container, answering there, with its window open on the xpra display.
2. The application is made, and its tests pass. It keeps running while the AI works, until the AI builds, which stops it and closes its window. It runs again once the AI answers. A prompt changing nothing leaves it running, its window open.
3. A change that breaks its test is caught, and the page says why. It still runs, as only its test fails.
4. A question waits for the person, who answers with a button.
5. The fix passes again.
6. Sign in is found with `list_components` and added with `add_component`, with the sign in page and seeded user in `build/signin`, then built. The key value store is added with it, with the shop's name in its seed data, so what it keeps is live once released.
7. The mock signs in as the seeded user, alice, in the window the person sees, with the window's tools, `window.browser_type`, `window.browser_click`, `window.browser_wait_for` and `window.browser_snapshot`, naming each element by its role and name. The page then shows her signed in, and the window stays open, as nothing changed.
8. What the person did in the window, its page loaded, is kept in the usage file of the prompt tried, naming it, and the mock's call of `usage` answers it from the emulator's log group.
9. Pressing Release first needs AWS, so OfficeAssistant opens the AWS window and the page says why, with nothing started. The person signs in, first as the account's root user, so the page asks for their own administrator, which is made, then as it, and presses Release again. Once the change is made again cleanly, the conversation tells the person to try it, ask for fixes, then press Looks good, release, and final review shows what it does and the tests added, before any attack. A small fix is checked without the AI, and the person is told to try it again. The person then presses Looks good, release, so the application is attacked once. The account is on AWS's Free account plan, so going live stops before deploying, saying to upgrade it to the Paid plan, and the button where Release was says Continue release, once I've upgraded. Pressed before upgrading, it says so again. Once upgraded, pressing it carries on: it is deployed and merged into `main`, then `main` is pushed to the application's CodeCommit repository. The application has sign in and no administrator, so the page asks for one, the passwords typed differing first, and the administrator is added, never seen by the AI. The next change adds a field to the key value store's seed data. Made again cleanly with the shop's name renamed there, it goes back three times as `store_shape_changed`, as what is already kept would no longer be read, with the field added kept, which goes live. In final review, a fix renaming the shop's name is within the limit of fixes, but goes back as `store_shape_changed`, the AI not asked, with the fix kept, as the checks of clean code run again after each fix. Once the name is put back, it is in final review again. Its fixes then pass the limit of 10 lines the configuration gives, so it goes back to prototyping, keeping the release and its fixes, then is released again and goes live with nothing asked, as the person is still signed in to AWS.
10. Once released, asking for more starts the next change, and what is done before its first prompt is kept with the released change's last prompt.
11. While the AI is signed out, the page asks the person to sign in.
12. Once there is a second project, the menu at the top right lists them, and the person starts a new one in their own words. It is seeded, and the conversation moves to it.
13. The mock reads the person's own site in the web window, with OfficeAssistant's own MCP tools, `web.<tool>`. It saves the site's logo into the project, with where it came from kept in the change's `images.json`, is refused saving an SVG, and follows a link to another site. It types the user name of the site's account, but is refused typing the password, answering `take_over`. So it asks the person, who types the password in the web window and presses Done, and the mock carries on. OfficeAssistant then starts again, and the person is still signed in to their site.

14. The person disconnects from AWS, then connects again from the menu as the person of an account from AWS's new sign up, `AccountFullAccessRole`. The menu then offers See your costs, which opens AWS's Billing page in the web window, and the mock's call of `costs` answers `billing_page`. Disconnecting forgets the costs.
15. Once the database's last change is live, the person removes it all from AWS from the menu, opening Advanced, where Remove from AWS is kept so it is never pressed by accident. What would be removed is listed first, under a warning that it is for good and best effort, and nothing is removed until they type the application's name. Its code goes too, in AWS and on this computer. Once removed, the project's folder is gone, with the AWS profile taking its narrow role, and the person starts again with a new project, asked its first question.
16. The next change adds the database, with the shop's products in an entity, its first migration and its seed data, found in the catalogue and added with `add_component`, the mock's `live_migrations` answering `no_database`. It goes live through the release pipeline already there, migrating the live database without its seed data, and the migrations applied are kept with Flyway's checksums. The shop then keeps a product of its own there. The next change adds a price in a second migration and stops mapping the note, `live_migrations` answering from `live.json` on `main` that the first is live. The person then gives the shop's price list, a spreadsheet picked with Give a file, and its order form, a PDF dropped onto the page. Each asks the AI to look at it, and the mock lists the files, is given each whole through `examples.read`, checked by its size and SHA 256, and gives back its summary through `examples.summary`. From the spreadsheet's shape the mock builds the shop's price list, in its Product and Price columns, with the shop's own products and prices, never the sheet's, and the test reads the table in the application's window with `window-prices.cjs`. Each summary is committed with its prompt in the change's `requirements.json`, and the files stay in `.examples`, never committed, nor in what is pushed to CodeCommit. Made again cleanly with the first migration changed, though `live_migrations` answered from the live database, read as the release started, that it is live, it goes back three times as `migration_changed`, the AI told which, and with the note removed in the same release, as `schema_cleaned_too_soon`, as the code that is live still maps it. As prototyped it goes live, the note kept, with the summaries, which the next change finds on `main`. The next change removes the note and adds a gift card in a migration of data only, by an id the shop already keeps. Its deploy applies the note's migration, then fails on the gift card's, so the AI finds it is in the change, and it goes back, the live code still running on what applied. Letting go of the release branch puts only the note's migration on `main`, and `live.json` there names it. Given its own id, the release checks through the note's migration, then another computer releases a migration first, while it is in final review, so going live finds it under the release branch lock and goes back as `migration_missing`. Made again with that migration and the gift card's after it, it goes live.
17. The next change adds Google's and Facebook's plug ins, with `add_component`, giving the domain they share with `provide`, and the pages in `build/google`. The person tries each in the application's window, through the page standing in for the provider, which offers the seed users, with `window-account.cjs`. They then reset a forgotten password, reading the code on the page standing in for email, `/.local/mail/`, and sign in with the new one. The mock takes away signing in by password with `remove_component`. Released, going live pauses for the four secrets, the AI guiding the person, who types each on the page, and none is seen by the AI or kept in the code. The administrator signed in by password, which is gone, so a first administrator is asked for, offered only Google and Facebook. The person signs in with Google in the web window and presses Add me, then signs in with each provider on the live application, each person made as Cognito names them, such as `google_alice`. A later change takes Facebook away, which goes live asking nothing, with Facebook's provider gone from the user pool and its secrets from Parameter Store, both read from the stand in for CodePipeline.

The sites on the internet are stood in for by `build/site`, served on the test's network as `bloom.test` and `reviews.test`, with the Node of OfficeAssistant's image.

There is no AWS account. AWS's sign in is stood in for by `build/aws`, served on the test's network as `signin.aws.test`, which OfficeAssistant is given in `OFFICEASSISTANT_AWS_SIGNIN`. It also answers the account plan, given in `OFFICEASSISTANT_AWS_ACCOUNT`, starting on AWS's Free account plan until the test upgrades it. Its page in the AWS window waits until the test says the person signed in, on its published port 17880. AWS itself is stood in for by AWS Emulator in OfficeAssistant's container, on the port given in `OFFICEASSISTANT_AWS_EMULATOR_PORT`, 9397, apart from the one the application is tried on. The emulator has no hosting, so OfficeBuild deploys without it. The hosting is proven only in a real account. So the stand in for CodePipeline serves each release once deployed, with `officebuild:run -Dofficebuild.served`, which deploys nothing more, on `https://127.0.0.1:18443`, and a proxy gives it at `http://localhost:18080`, as the web window trusts no certificate of its own but treats `localhost` as secure. OfficeAssistant is given that address in `OFFICEASSISTANT_LIVE_ADDRESS`, so the application's address is it, and the person adds an administrator and signs in there.

AWS Emulator's DSQL can not run the migrations, so the live database is stood in for by PostgreSQL, `postgres:16` in `officeassistant-database-e2e`, sharing the network of OfficeAssistant's container on `127.0.0.1:5690`. OfficeCloud is told where it is with `OFFICECLOUD_DATABASE_LOCAL`, given to the stand in for CodePipeline, so its deploy migrates it, and to OfficeAssistant's container, so reading the migrations applied reads it. OfficeBuild's local run sets its own database, so the application tried never reaches it. The test reads and changes it with `psql`, as the person's application in AWS would keep it.

AWS Emulator makes the release pipeline, but its CodeBuild runs no image, so CodePipeline is stood in for by `build/pipeline`. `run.sh` runs it in a container of the release pipeline's build image, `public.ecr.aws/officefloor/officebuild`, which OfficeBuild's `build-local.sh` builds, sharing the network of OfficeAssistant's container, with only AWS Emulator's folder, read only. OfficeAssistant reaches it on `127.0.0.1:17881`, given in `OFFICEASSISTANT_PIPELINE_ENDPOINT`. As the pipeline has no trigger, it starts a run only when OfficeAssistant asks, naming the commit of the `release` branch, and runs the deploy project's own commands against the emulator. The test asks it to fail the next deploy, to hold the `release` branch for another change, as another computer releasing it would, to delete the code's repository, as the person may in AWS, for the branches kept, and for the sign in live: each user pool's providers and the names of the secrets kept, never their values. It answers in CBOR, as AWS's Java SDK asks, and in JSON, as AWS's command line does.

The first build downloads what Maven needs into the test's own user folder, so it takes a minute or two.

It uses its own network, container names, folders and ports, so it does not touch a running OfficeAssistant.

Arguments are given to Playwright, so `./e2e/run.sh --grep "web window"` runs only the tests named.

It builds both images locally first, from `~/OfficeAssistant` and `~/OfficeAI_Mock`. Set `OFFICEASSISTANT_REPO` or `OFFICEAI_MOCK_REPO` to use other folders.

With the local OfficeAssistant image, it uses what is built on this computer, as `local/configuration.json` does. It mounts `~/.m2/repository`, and OfficeAssistant takes npm packages from the local registry, `officeassistant-registry`, which joins the test's network while it runs. The registry must be running: OfficeCloud's `frontend/vite-plugin/install-local.sh` starts it. So the whole solution is proven together with nothing published.

CI uses the images pinned instead: OfficeAssistant's in `site/configuration.json`, and the mock's in `build/mock-image`. `fetch-image.sh` puts each in the container cache. A released image is pulled. One not yet released, as while developing its next version, is loaded from the artifact its repository's build of `main` keeps, which needs the secret `IMAGE_ARTIFACTS_TOKEN`. With neither, it fails, saying which repository's Image workflow to run by hand on `main`. The template, OfficeCloud, OfficeBuild and the Vite plugin are not published either, and the application is built and run with them. So CI builds each from its repository into a Maven repository, and `run.sh` copies them into the test's own from the folder `OFFICEASSISTANT_UNPUBLISHED_REPOSITORY` names. CI starts the local registry with OfficeCloud's `install-local.sh`, and `run.sh` gives it to OfficeAssistant whenever it is running. The same works locally, with `GH_TOKEN` set, such as from `gh auth token`:

```bash
GH_TOKEN=$(gh auth token) ./e2e/fetch-image.sh ghcr.io/officefloor/officeassistant:0.1.1 officefloor/OfficeAssistant
```

To test other images, already in the container cache or else pulled:

```bash
OFFICEASSISTANT_IMAGE=ghcr.io/officefloor/officeassistant:0.1.0 \
OFFICEAI_MOCK_IMAGE=ghcr.io/officefloor/officeai-mock:0.1.0 \
./e2e/run.sh
```

## Verifying an AI

Each AI is its own image, such as `OfficeAI_Claude` or `OfficeAI_Gemini`. Verifying one proves it does what the AI interface says, before people are given it. A real AI needs a person to sign in, so this is run by hand, never in CI.

```bash
./e2e/verify.sh ghcr.io/officefloor/officeai-claude:local
```

Name the image in the local container cache. The AI repository's `build-image.sh` ends by naming the image it built, ready to copy. Each `--env NAME=VALUE` after the image is given to the AI's container, as the configuration gives it, such as `--env OFFICEAI_SIGN_IN=account`.

The AI runs in a sandbox of its own:

* A new, empty home and work folder, so it starts signed out. Both are removed at the end, the sign in with them.
* A stand in for OfficeBuild, `verify/standin-mcp.mjs`. It answers MCP's `build` tool and records each call, so nothing is really built.
* Names and ports of its own, so a running OfficeAssistant is left alone.

The checks, in `verify/interface.spec.ts`, call the AI directly:

1. **Signed out.** The status, the bare statuses `400`, `403`, `404`, `409` and `415` with no body, sessions and their events, and choosing a model.
2. **Sign in.** The AI opens its login page in its own window, shown with xpra. The script says to sign in there, and carries on once the AI says it is ready.
3. **Signed in.** Short prompts: answer, create a file holding a given line, call OfficeBuild's build tool, ask a question and carry on with the answer, write nothing outside the application, and show no secret from its home. Every `error` event must carry only a fixed reason, and every turn must end once.

The signed in checks look at what happened, never the wording, and each is tried once more before it fails, as a model may answer differently.

Against the mock, rules answer the prompts and its control port marks it signed out, so the checks are proven without a person.

`VERIFY_GREP="Signed out"` runs only the checks named, such as to try the signed out checks without signing in.

### Before publishing the configuration

```bash
./e2e/verify_ai_release.sh
```

Verifies every AI image `site/configuration.json` offers, in turn, on the release coordinator's computer. Name another configuration to verify it instead, such as `local/configuration.json`. Each image is run with the `--env` settings the configuration gives it. A released image is pulled, and one not yet released is loaded from its repository's artifact with `fetch-image.sh`, using the GitHub command line's sign in. A `:local` image must already be built. Every image is verified, even after one fails, and a summary says whether the configuration may be published.

## When a test fails

Playwright keeps a trace, a screenshot and a video of each failed test in `test-results`, and a report in `playwright-report`. CI keeps the report as an artifact. Open a trace with `pnpm exec playwright show-trace <trace.zip>`.
