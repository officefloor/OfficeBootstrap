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
18. The next change takes signing in away whole, Google's plug in then the base, `cognito`, with the pages in `build/no-sign-in`. It goes live asking nothing, and the user pool is kept with its people, the same pool with the same people, read from the stand in for CodePipeline, as the deployer carries it forward. Add an administrator, under Advanced, says the application has no way of signing in. The change after adds the password plug in again, with the pages in `build/password-again`, which goes live finding the people as they were, the first administrator among them, so none is asked for. The person adds a second administrator by password through Add an administrator, which the AI never sees.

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

## The build test in stages

Planned, not yet built. Today `build/build.spec.ts` is one chain of tests in serial mode, each starting where the one before ended, with time limits adding up to about 6 hours. A failure late in the chain can only be tried again by running everything before it. This is the design that replaces it, so an AI agent fixing the system gets quick feedback on each fix.

### How it runs

The tests are split into the **happy day path**, the shortest way through the system working as it should, and the **exceptions** that branch off it. Each starting point is a **stage**.

The steps that reach a stage are functions, not tests, as one Playwright test can not run another. The happy day tests call them, and so does each stage's setup. Every stage is written once, as a tree, in `build/stages.ts`:

```ts
export const STAGES = {
	released:      { from: null,           steps: [firstChange, firstRelease] },
	databaseLive:  { from: 'released',     steps: [databaseChange, release] },
	deployPaused:  { from: 'released',     steps: [failNextDeploy, release] },
	pausedRestart: { from: 'deployPaused', steps: [restartOfficeAssistant] }
};
```

Each stage's tests sit together, such as in `build/database.spec.ts`:

```ts
stage('databaseLive', () => {
	test('migration changed', ...);
	test('schema cleaned too soon', ...);
});
```

* The stage's `beforeAll` wipes the environment, runs the steps from the root of the tree to the stage, then captures the state, in memory only.
* Its `beforeEach` captures the state again. If anything changed since the stage was reached, it wipes and runs the steps again. A test that failed without changing anything leaves the state as it was, so the next test starts at once.
* A failure stops the run, with `--max-failures=1`. A step failing in a stage's setup is reported as itself, such as `stage databaseLive: first release failed`, so the earlier stage is fixed first.
* `--grep "migration changed"` runs only that test, and Playwright still runs its stage's `beforeAll` first. So any test can be run alone.

The agent works stage by stage. The happy day path first, until it passes. Then each stage's tests, one at a time, until they pass, then the next stage. A fix that breaks a step of the path shows as that stage's setup failing.

The agent resumes at the stage it is fixing, skipping the earlier stages' tests, which the final run picks up:

| Command | Runs |
| --- | --- |
| `./e2e/run.sh --stage databaseLive` | That stage's setup, then its tests |
| `./e2e/run.sh --from databaseLive` | That stage, then every stage after it in the order of the tree |
| `./e2e/run.sh --stage databaseLive --grep "migration changed"` | That stage's setup, then only the test named |
| `./e2e/run.sh --list` | The stages in the order of the tree, with their tests |

A resume still runs the steps of the path to the stage, as its state can only be made again, never restored. Those are only the lean steps, and a fix breaking one shows at once.

The setup reruns only the steps of the path, never the earlier stages' other tests. So once the last stage passes, a final run runs every stage on one version of the code, stopping at the first failure. That test is fixed alone, with `--grep`, and the final run then starts again, as the fix changed the code. It is done once a final run passes with nothing changed.

The final run takes the stages in the order of the tree, so a stage's setup carries on from its parent's state. After a stage's tests, if its state is unchanged, a child stage's setup runs only its own steps. Only after a test that changed the state is the environment wiped and the steps run from the root.

### Nothing is stored between runs

AWS Emulator keeps its state only in memory, and it lives in OfficeAssistant's container. So a stage can not be saved and restored: it is always reached by running its steps again. That also means every earlier step runs against the current code, so nothing can go out of date, and there are no records to keep.

### Keeping the setup quick

Every test of a stage pays for its setup, so the steps on a path must be lean:

* One prompt for each change: the mock writes every file and adds every component in one turn, then builds. The questions are answered by one rule, with no delays.
* AWS is connected directly as the person's administrator.
* Nothing is found or fixed in a release, and no large change is warned of.

So these move off the happy day path, to become exceptions of their own: the AWS root sign in, the Free account plan, Continue release pressed too soon, the first build's 90 second wait (`delaySeconds: 90`), and fixes in final review.

The time then goes where it should:

| Kind of test | Its cost |
| --- | --- |
| A step on a path | One change and one release, paid by every test after it |
| A test that only looks, such as the files on each branch or the people in the user pool | Almost nothing, as the state is unchanged after it |
| An exception that changes the state | A wipe and the stage's setup again, before the next test |

An exception that other tests start from gets two forms. Its lean steps go in `stages.ts`, as the setup of the stages that build on it. Its full test, with every check, is in its parent stage. So "deploy fails and pauses" is a test of `released`, and `failNextDeploy, release` is the setup of `deployPaused`. A stage may hold a single test, which costs some structure but no time.

### Times measured

From the commits of a full run on 21 December 2026, with the images already built:

| Step | Took |
| --- | --- |
| Starting the environment | about 1 minute |
| A plain change, from asking to built | about 3 minutes |
| A plain release, from Release to live | about 9 minutes: its tests about 2, made again cleanly about 1.5, final review and security about 2.5, going live about 3 to 4 |
| The first release's repository and pipeline in AWS | about 3 minutes more |

So a stage's setup would take about:

| Stage | Setup |
| --- | --- |
| A fresh project | 1 to 2 minutes |
| The first change built | 3 to 4 minutes |
| Released with sign in | 14 to 16 minutes |
| The database live | 25 to 28 minutes |
| Google and Facebook live | 36 to 40 minutes |
| Signing in taken away | 47 to 52 minutes |
| An exception stage | its parent's, and about 9 minutes more if it releases |

These come from one run. The database's releases may take longer, as each migrates the live database. Time the lean setup of `released` first, before anything else is made quicker.

### Wiping

A wipe clears all the state the tests make, so a stage reached again is the same:

* The user folder and the projects folder.
* Every container. OfficeAssistant's must be restarted, as AWS Emulator inside it only empties then. The stand in for CodePipeline and the live PostgreSQL share its network, so they are restarted after it, as `startedAgain` does today.
* The live database's data.
* The stand ins' state. Each gets `POST /control/reset`, clearing what it holds and what is armed, such as `fail-next`, `fail-after-migrating-next` and a held release branch. The stand in for CodePipeline has none yet.
* The mock's rules and `/ready`.

What is only downloaded stays, as it is the same each time:

* The Maven repository, except the application's own artifacts. The template's `groupId` is `app`, so a wipe removes `app/` and keeps the rest. Locally this is `~/.m2/repository`, shared with the person's own applications, which use `app` too: a wipe removes their build output, which their next build makes again.
* pnpm's store, which is keyed by each package's content, so nothing in it needs removing.

Outside local mode both caches are in the user folder, which a wipe clears, so they need mounts of their own outside it. Locally built content, such as the `net/officefloor` SNAPSHOTs and the Vite plugin in the local registry, is kept current by the builds, not the tests, so it stays too.

The stand ins and the mock are also reset before every test, whatever happened, as a counter left armed is not seen in the product's state but breaks the next test. An `afterEach` fails a test that left one armed and unused.

### The capture

The capture decides whether a test changed the state, so it covers everything the tests depend on:

* Every file on `main` and in the working tree, outside `changes/`, with `live.json` apart from its times.
* The components in `pom.xml`, and the settings `provide` wrote.
* The live database: each table's columns, Flyway's history by script and checksum, and every row.
* The key value store's items, apart from sessions.
* The user pools, their providers, and each person's name and groups. The names of the secrets, never their values.
* The stacks in AWS Emulator, with their status and the types of their resources.
* The branches in CodeCommit, by the files of each commit, and the release branch lock.
* OfficeAssistant's project, change, stage and release state, the AWS connection and the account plan.
* Whether anything is still running: a release run, an AI turn or a build. If this can not be told, the state counts as changed.

Ids, times, commit hashes and passwords differ on every run, so they are left out.

### The stages

| Stage | Its tests |
| --- | --- |
| A fresh project | Signing in while the AI is signed out, a new project from the menu, answering in the person's own words, reading aloud, the AI session ending, the web window, the Billing page |
| The first change prototyped | A change its tests do not yet match, a question asked, the fix after the AI looks at the window |
| In final review | A small fix of the heading, fixes beyond the limit going back, a field of the store renamed |
| Connecting to AWS | The root sign in and its administrator, the Free account plan, Continue release pressed too soon |
| Released with sign in | Another computer holding the release branch, a busy AI, tests passing without the change, a paused release cancelled, the code's repository deleted, a deploy failing and pausing |
| Going live paused | OfficeAssistant starting again while paused, then Try again |
| The database live | A migration changed, the schema cleaned too soon, a later migration failing its deploy, another computer's migration, a deploy stopped after migrating, the spreadsheet and PDF given |
| Google and Facebook live | Taking Facebook away, a forgotten password |
| Signing in taken away | Adding the password again, finding the people as they were |
| Anything live | Removing the application from AWS |

### Things to watch

* **The mock must answer the same way each time.** A step that depends on timing, such as a delay before the first build, could go differently on one run, and every test after it would inherit that. The capture shows it as a change.
* **The mock's rules match OfficeAssistant's own words,** such as `'the security stage'`. If OfficeAssistant rewords a prompt, a rule stops matching. The mock should fail at once when no rule matches, not leave a wait to time out.
* **Waits stop at any end of a release.** A helper waiting for one status should stop when the release ends otherwise, giving its outcome, not wait 20 minutes.
* **Helpers take what they act on from the stage,** such as who to attack as and which endpoints, not fixed lists, so a new way of signing in needs no change to them.

### The order of the work

1. Give each stand in `POST /control/reset`, and reset them and the mock before every test.
2. Give the caches mounts of their own, and write the wipe.
3. Write the capture.
4. Move the steps into functions, and write `stages.ts` and `stage()`.
5. Move the fresh project's tests into their own file, as the first stage.
6. Split the first test into the lean happy day steps, and the exceptions of connecting to AWS and of final review.
7. Split the release, database and sign in tests the same way, one stage at a time, each passing before the next.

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
