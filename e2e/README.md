# End to end tests

Playwright drives the whole solution, as a person would, in two parts.

| Project | Proves | Needs | Runs in CI on |
| --- | --- | --- | --- |
| `setup` | The native program follows a configuration on this system, and its setup page works | Node and pnpm | Linux, Windows, Mac on Apple silicon and Intel, and the universal Mac program |
| `windows/setup.ps1` | The whole setup on a real Windows computer, from each scenario a person may start from | A throwaway Windows computer | Windows |
| `mac/setup.py` | The whole setup on a real Mac without Docker, from the app in Applications | A throwaway Mac | Mac on Intel |
| `build` | An application is built through OfficeAssistant's page, with the mock AI and OfficeBuild | Docker, Node and pnpm | Linux |
| `verify` | An AI image meets [OfficeAssistant's AI interface](https://github.com/officefloor/OfficeAssistant/blob/main/docs/ai-interface.md) | Docker, Node, pnpm, xpra, and a person to sign in | Never. Run by hand |

GitHub's Apple silicon runners can not run Linux containers, and its Windows ones only once Docker Desktop is installed. So the `setup` test uses stand ins for Docker and xpra, proving the parts of OfficeBootstrap that differ on each system. OfficeAssistant and the mock run as Linux containers everywhere, so the `build` test runs once, on Linux.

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

## Mac setup

`mac/setup.py` opens the app from Applications on a real Intel Mac without Docker, and answers its page, with the real Docker and xpra, following `site/configuration.json`. It checks both containers run, OfficeAssistant answers, xpra shows its window, and that nothing of Docker's own asks the person anything. Its pictures of the screen are kept with the run. It installs into Applications, so runs only in CI. Not tried: Apple silicon, as GitHub's can not run Docker's Linux.

## Windows setup

`windows/setup.ps1` uses the real Docker, WSL and xpra, following `site/configuration.json`, as the stand ins never run Windows' own commands. It removes Docker and WSL, so runs only in CI, each scenario on a computer of its own, in `.github/workflows/windows-setup.yml`:

| Scenario | Proves |
| --- | --- |
| `no-docker` | A restart is asked for, and Windows is told to open Office Assistant again. It then carries on without asking to install Docker again, until Office Assistant runs |
| `no-wsl` | WSL is added, then Office Assistant runs |
| `docker-for-everyone` | Docker installed for everyone is used, and Office Assistant runs. Once damaged, it is left as it was, nothing is installed beside it, and the message for the AI is given |
| `not-administrator` | A person whose account is not an administrator gets Docker for themselves, then Office Assistant runs. xpra is there already, as nobody can type an administrator's password |
| `stops` | Virtualisation being off shows how to turn it on, before anything is downloaded. Windows not adding WSL gives its reason in the message for the AI. Permission not given installs nothing, and gives the message for the AI |

A restart being needed, and virtualisation being off, are given to the check in the configuration in place of what Windows says, as GitHub's computers have neither. Not tried: a real restart, restarting into the computer's own settings, Windows' own permission box, and a computer on which Windows' part of WSL was never turned on.

## Build

```bash
./e2e/run.sh
```

The script:

1. Builds the local OfficeAssistant and mock AI images, unless published images are named.
2. Runs `pnpm exec playwright test --project=build`, stopping at the first failure. Each stage starts OfficeAssistant and the mock through the native program, with `build/environment.sh`, as it is reached. See [The build test in stages](#the-build-test-in-stages).
3. Clears everything it created, showing the containers' logs if it failed.

When the page opens, OfficeAssistant seeds the first project, `my-application`, from OfficeBuild's template, showing a progress bar. The test checks the template's files are there, with OfficeBuild's version and the project's name written in.

What follows is the whole story the stages tell, as one person's work would go. Each part is a test of the stage it starts from.

The test tells the mock what to answer, which files to write and which of OfficeBuild's MCP tools to call. The mock changes the template's own application with the files in `build/application`, its greeting and the tests' data, and OfficeBuild builds it with its black box tests inside OfficeAssistant's container. The mock puts OfficeBuild's answer in its reply, so the page shows what really happened:

1. Once the questions are answered, the application runs for the person to try: on AWS Emulator in the container, answering there, with its window open on the xpra display.
2. The application is made, and its tests pass. It keeps running while the AI works, until the AI builds, which stops it and closes its window. It runs again once the AI answers. A prompt changing nothing leaves it running, its window open.
3. A change that breaks its test is caught, and the page says why. It still runs, as only its test fails.
4. A question waits for the person, who answers with a button.
5. The fix passes again.
6. Sign in is found with `list_components` and added with `add_component`, with the sign in page and seeded user in `build/signin`, then built. The key value store is added with it, with the shop's name in its seed data, so what it keeps is live once released.
7. The mock signs in as the seeded user, alice, in the window the person sees, with the window's tools, `window.browser_type`, `window.browser_click`, `window.browser_wait_for` and `window.browser_snapshot`, naming each element by its role and name. The page then shows her signed in, and the window stays open, as nothing changed.
8. What the person did in the window, its page loaded, is kept in the usage file of the prompt tried, naming it, and the mock's call of `usage` answers it from the emulator's log group.
9. Pressing Release first needs AWS, so OfficeAssistant opens the AWS window and the page says why, with nothing started. The person signs in, first as the account's root user, so the page asks for their own administrator, which is made, then as it, and presses Release again. Once the change is made again cleanly, the conversation tells the person to try it, ask for fixes, then press Looks good, release, and final review shows what it does and the tests added, before any attack. A small fix is checked without the AI, and the person is told to try it again. The person then presses Looks good, release, so the application is attacked once. The account is on AWS's Free account plan, so going live stops before deploying, saying to upgrade it to the Paid plan, and the button where Release was says Continue release, once I've upgraded. Pressed before upgrading, it says so again. Once upgraded, pressing it carries on: it is deployed and merged into `main`, then `main` is pushed to the application's CodeCommit repository. The application has sign in and no administrator, so the page asks for one, the passwords typed differing first, and the administrator is added, never seen by the AI. The next change adds a field to the key value store's seed data. Made again cleanly with the shop's name renamed there, it goes back three times as `store_shape_changed`, as what is already kept would no longer be read, with the field added kept, which goes live. In final review, a fix renaming the shop's name is within the limit of fixes, but goes back as `store_shape_changed`, the AI not asked, with the fix kept, as the checks of clean code run again after each fix. Once the name is put back, it is in final review again. Its fixes then pass the limit of 10 lines the configuration gives, so it goes back to prototyping, keeping the release and its fixes, then is released again and goes live with nothing asked, as the person is still signed in to AWS. Going live then pauses once for the running budget, as the account has none: the person gives an amount and where AWS emails, checked to be the Budget made, its two emails and the watch for unusual spending.
10. Once released, asking for more starts the next change, and what is done before its first prompt is kept with the released change's last prompt.
11. While the AI is signed out, the page asks the person to sign in.
12. Once there is a second project, the menu at the top right lists them, and the person starts a new one in their own words. It is seeded, and the conversation moves to it.
13. The mock reads the person's own site in the web window, with OfficeAssistant's own MCP tools, `web.<tool>`. It saves the site's logo into the project, with where it came from kept in the change's `images.json`, is refused saving an SVG, and follows a link to another site. It goes to the sign in of the site's account, but is refused pressing a key or a button, answering `only_looking`. So it asks the person, who presses Browse the web, signs in and answers with its Done button, and the mock, which only saw the window until then, takes it back with `web.take_back` and carries on. The person then presses Browse the web again and closes the window, which gives it back too. OfficeAssistant then starts again, and the person is still signed in to their site.

14. The person disconnects from AWS, then connects again from the menu as the person of an account from AWS's new sign up, `AccountFullAccessRole`. The menu then offers See your costs, which opens AWS's Billing page in the web window, and the mock's call of `costs` answers `billing_page`. Disconnecting forgets the costs. Once live, in the stage `released`, the costs card of any other account shows what is billed against its budget, the month before and the free allowances, one close to its limit. The person lowers the budget, so it is expected to be passed, and presses Ask the AI about this, where the mock's call of `costs` answers `read`, and no change is started.
15. Once the database's last change is live, the person removes it all from AWS from the menu, opening Advanced, where Remove from AWS is kept so it is never pressed by accident. What would be removed is listed first, under a warning that it is for good and best effort, and nothing is removed until they type the application's name. Its code goes too, in AWS and on this computer. Once removed, the project's folder is gone, with the AWS profile taking its narrow role, and the person starts again with a new project, asked its first question.
16. The next change adds the database, with the shop's products in an entity, its first migration and its seed data, found in the catalogue and added with `add_component`, the mock's `live_migrations` answering `no_database`. It goes live through the release pipeline already there, migrating the live database without its seed data, and the migrations applied are kept with Flyway's checksums. The shop then keeps a product of its own there. The next change adds a price in a second migration and stops mapping the note, `live_migrations` answering from `live.json` on `main` that the first is live. The person then gives the shop's price list, a spreadsheet picked with Give a file, and its order form, a PDF dropped onto the page. Each asks the AI to look at it, and the mock lists the files, is given each whole through `examples.read`, checked by its size and SHA 256, and gives back its summary through `examples.summary`. From the spreadsheet's shape the mock builds the shop's price list, in its Product and Price columns, with the shop's own products and prices, never the sheet's, and the test reads the table in the application's window with `window-prices.cjs`. Each summary is committed with its prompt in the change's `requirements.json`, and the files stay in `.examples`, never committed, nor in what is pushed to CodeCommit. Made again cleanly with the first migration changed, though `live_migrations` answered from the live database, read as the release started, that it is live, it goes back three times as `migration_changed`, the AI told which, and with the note removed in the same release, as `schema_cleaned_too_soon`, as the code that is live still maps it. As prototyped it goes live, the note kept, with the summaries, which the next change finds on `main`. The next change removes the note and adds a gift card in a migration of data only, by an id the shop already keeps. Its deploy applies the note's migration, then fails on the gift card's, so the AI finds it is in the change, and it goes back, the live code still running on what applied. Letting go of the release branch puts only the note's migration on `main`, and `live.json` there names it. Given its own id, the release checks through the note's migration, then another computer releases a migration first, while it is in final review, so going live finds it under the release branch lock and goes back as `migration_missing`. Made again with that migration and the gift card's after it, it goes live.
17. The next change adds Google's and Facebook's plug ins, with `add_component`, giving the domain they share with `provide`, and the pages in `build/google`. The person tries each in the application's window, through the page standing in for the provider, which offers the seed users, with `window-account.cjs`. They then reset a forgotten password, ticking reCAPTCHA's box, served by its stand in, and reading the code by pressing Show messages on Office Assistant's page, and sign in with the new one. In a change of its own, not carried on, the mock adds the email component and a welcome email, `build/welcome-email`, to an address SES would refuse. It is shown there with its layout and nothing in it run, those from before are gone, and the mock reads it with `messages`. The mock takes away signing in by password with `remove_component`. Released, going live pauses for the four secrets, the AI guiding the person, who types each on the page, and none is seen by the AI or kept in the code. The administrator signed in by password, which is gone, so a first administrator is asked for, offered only Google and Facebook. The person signs in with Google in the web window and presses Add me, then signs in with each provider on the live application, each person made as Cognito names them, such as `google_alice`. A later change takes Facebook away, which goes live asking nothing, with Facebook's provider gone from the user pool and its secrets from Parameter Store, both read from the stand in for CodePipeline.
18. The next change takes signing in away whole, Google's plug in then the base, `cognito`, with the pages in `build/no-sign-in`. It goes live asking nothing, and the user pool is kept with its people, the same pool with the same people, read from the stand in for CodePipeline, as the deployer carries it forward. Add an administrator, under Advanced, says the application has no way of signing in. The change after adds the password plug in again, with the pages in `build/password-again`, which goes live finding the people as they were, the first administrator among them, so none is asked for. The person adds a second administrator by password through Add an administrator, which the AI never sees.

The sites on the internet are stood in for by `build/site`, served on the test's network as `bloom.test` and `reviews.test`, with the Node of OfficeAssistant's image.

There is no AWS account. AWS's sign in is stood in for by `build/aws`, served on the test's network as `signin.aws.test`, which OfficeAssistant is given in `OFFICEASSISTANT_AWS_SIGNIN`. It also answers the account plan, given in `OFFICEASSISTANT_AWS_ACCOUNT`, starting on AWS's Free account plan until the test upgrades it. Under `/costs` there, it answers for the account's Budget, its watch for unusual spending and its free allowances. Its page in the AWS window waits until the test says the person signed in, on its published port 17880. AWS itself is stood in for by AWS Emulator in OfficeAssistant's container, on the port given in `OFFICEASSISTANT_AWS_EMULATOR_PORT`, 9397, apart from the one the application is tried on. The emulator has no hosting, so OfficeBuild deploys without it. The hosting is proven only in a real account. So the stand in for CodePipeline serves each release once deployed, with `officebuild:run -Dofficebuild.served`, which deploys nothing more, on `https://127.0.0.1:18443`, and a proxy gives it at `http://localhost:18080`, as the web window trusts no certificate of its own but treats `localhost` as secure. OfficeAssistant is given that address in `OFFICEASSISTANT_LIVE_ADDRESS`, so the application's address is it, and the person adds an administrator and signs in there.

AWS Emulator's DSQL can not run the migrations, so the live database is stood in for by PostgreSQL, `postgres:16` in `officeassistant-database-e2e`, sharing the network of OfficeAssistant's container on `127.0.0.1:5690`. OfficeCloud is told where it is with `OFFICECLOUD_DATABASE_LOCAL`, given to the stand in for CodePipeline, so its deploy migrates it, and to OfficeAssistant's container, so reading the migrations applied reads it. OfficeBuild's local run sets its own database, so the application tried never reaches it. The test reads and changes it with `psql`, as the person's application in AWS would keep it.

AWS Emulator makes the release pipeline, but its CodeBuild runs no image, so CodePipeline is stood in for by `build/pipeline`. `run.sh` runs it in a container of the release pipeline's build image, `public.ecr.aws/u7x5u0t4/officebuild`, which OfficeBuild's `build-local.sh` builds, sharing the network of OfficeAssistant's container, with only AWS Emulator's folder, read only. OfficeAssistant reaches it on `127.0.0.1:17881`, given in `OFFICEASSISTANT_PIPELINE_ENDPOINT`. As the pipeline has no trigger, it starts a run only when OfficeAssistant asks, naming the commit of the `release` branch, and runs the deploy project's own commands against the emulator. The test asks it to fail the next deploy, to hold the `release` branch for another change, as another computer releasing it would, to delete the code's repository, as the person may in AWS, for the branches kept, and for the sign in live: each user pool's providers and the names of the secrets kept, never their values. It answers in CBOR, as AWS's Java SDK asks, and in JSON, as AWS's command line does.

The first build downloads what Maven needs into the test's own user folder, so it takes a minute or two.

It uses its own network, container names, folders and ports, so it does not touch a running OfficeAssistant.

Other arguments are given to Playwright, so `./e2e/run.sh --grep "web window"` runs only the tests named, each reaching its stage first.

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

The build test is a tree of **stages**. Each stage is a starting point, such as the first change in final review, or the database live. Its tests start there, each on its own, so any one can be run alone, and fixed alone.

### How it runs

The **steps** that reach each stage are functions, not tests, written once as a tree in `build/stages.ts`:

```ts
export const STAGES = {
	fresh:          { from: null,           steps: [opened] },
	prototyped:     { from: 'fresh',        steps: [firstChange] },
	'final-review': { from: 'prototyped',   steps: [connected, firstReview] },
	released:       { from: 'final-review', steps: [firstLive] },
	...
};
```

Each stage's tests are in one file, numbered in the order of the tree, such as `build/08-database-live.spec.ts`:

```ts
stage('database-live', () => {
	test('migrates the live database without its seed data, keeping its administrator', ...);
});
```

* Before each test, the environment is captured and compared with the capture taken when the stage was reached in this run. Unchanged, the test starts at once. Otherwise the environment is wiped, and the steps from the root of the tree run again. A test that only looks leaves the state as it was, so the next test starts at once.
* A stage on the way to the next is carried on from, when it is unchanged, running only the steps after it. So running the files in order reuses each parent's state where it can.
* The steps are the happy day path, kept lean, as every test of a stage pays for them: one prompt for each change, AWS connected directly as the person's administrator, and nothing found or fixed in a release. What else happens on the way, such as signing in to AWS as its root user or the Free plan, is an exception, tested in the stage it starts from.
* A failure stops the run, with `--max-failures=1`. A step failing names itself, such as `Reaching stage priced, the step "database added and live" of stage database-live failed`, so the earlier stage is fixed first.
* In each stage's file, the tests that leave the stage as it was come first, and those that change it last, as each test after a change reaches the stage again. The report before each test names what the test before it changed.
* Each step prints where its time went, as the release's stage and what it is doing change, so a slow step is seen.
* A test's own time starts once its stage is reached. Give it more with `allow()`, not `test.setTimeout`, which would count the stage's setup too.

The agent works one stage at a time, until all its tests pass, then the next:

| Command | Runs |
| --- | --- |
| `./e2e/run.sh --stage database-live` | That stage's tests, each reaching the stage first |
| `./e2e/run.sh --from database-live` | That stage, then every stage after it in the order of the tree |
| `./e2e/run.sh --stage priced --grep "first migration"` | That stage, and only the test named |
| `./e2e/run.sh --list` | The stages in the order of the tree, with their tests |

A resume still runs the steps of the path to the stage, never the earlier stages' tests. So once the last stage passes, a final run runs every stage on one version of the code, stopping at the first failure. That test is fixed alone, with `--grep`, and the final run starts again, as the fix changed the code. It is done once a final run passes with nothing changed.

### What is kept between runs

Each stage reached is saved in `saves`, beside the runs' folders, and kept for the next run. So working on a later stage, a run restores it in place of every step reaching it, and a fix is tried in minutes. The capture, in `stage.json`, goes with the run.

`--fresh` removes every save first, so each stage is reached by its steps again. A run with no stage, the full run, always starts fresh, as it proves every step on one version of the code. Start fresh too once a stage's steps change, as the saves of it and of every stage after it were made by the old steps. A database kept in a save was running when saved, so its lock is left in it, as when a computer goes down. OfficeCloud's `LocalDatabase` finds the lock stale and starts it. Each restore says when its save was made, and whether OfficeAssistant's or the mock's image has changed since, as a save is only data, made with what was built then.

The runs' folder is `~/.cache/officeassistant-e2e`, or `E2E_RUNS`, never in `/tmp`, which may be held in memory, as each save holds a copy of the projects, about half a gigabyte. A run stopped part way leaves its folder, so the next run removes it. The program is given a home of its own, so the person's own choices are left alone, and they can use Office Assistant while the tests run. A save stopped part way is never taken, as it is marked made only once it is whole.

### Saving and restoring a stage

Once a stage is reached, it is saved. When a test later needs a stage again, in this run or a later one, the furthest stage on its way saved is restored, and only the steps after it run. So a test changing a stage costs a restore, not every step from the root. `E2E_SAVES=false` replays every step instead.

AWS Emulator's own state is never saved. Each part saves what it owns, so as a feature is added to an OfficeCloud module, its save and restore are built with it:

* The user and projects folders, by `build/environment.sh save` and `restore`, leaving out what a wipe keeps, and AWS Emulator's folder.
* What is in AWS, by OfficeBuild's `save` and `restore` goals, run in OfficeAssistant's container on a clone of `main`. The save takes the code's repository, with every branch, then each module's data as seed data: the users, the key value store, the files, and the live database's rows with the migrations applied. The restore makes the code's repository again, then the release pipeline, then runs it on `main`, so the stacks are made again from the code, then puts each module's data back. The stand in for CodePipeline does not run a pipeline made again by itself while restoring.
* Secrets and passwords are never saved. `build/saves.ts` gives them again, as the person typed them, as the restore asks for them.
* The mock's record of turns, and the stand in for AWS's sign in, through their controls.

OfficeAssistant keeps how the latest release ended, live, cancelled or gone back with why, in the project's Git folder, so it still says so once started again, as it would for the person.

### Wiping

`build/environment.sh wipe` stops every container and the network, clears the user folder and the projects folder, then starts it all again with the native program, as a person's computer would. The stand ins and the live PostgreSQL start empty with their containers, so nothing is left armed.

What is only downloaded stays, as it is the same each time:

* The Maven repository, except the application's own artifacts. The template's `groupId` is `app`, so a wipe removes `app/` and keeps the rest. Locally this is `~/.m2/repository`, shared with the person's own applications, which use `app` too: a wipe removes their build output, which their next build makes again.
* pnpm's store, which is keyed by each package's content, so nothing in it needs removing.

Locally built content, such as the `net/officefloor` SNAPSHOTs and the Vite plugin in the local registry, is kept current by the builds, not the tests, so it stays too.

### The capture

The capture decides whether a test changed the state, so it covers what the tests depend on:

* OfficeAssistant's projects, change, release, AWS connection and what is live, leaving out a release's times.
* Each project's branches by commit, which branch it is on, what is not committed, and its changes, leaving out the usage of trying it, which grows by itself.
* The stand in for AWS's sign in, leaving out its sessions, which may be refreshed by themselves.
* The stand in for CodePipeline: the branches kept in CodeCommit, who signed in, and what is armed, such as `fail-next`.
* The live database, whole, by a hash of its dump.
* The mock's failures.
* Whether anything is still running: a release or a build. Anything running is never the same as a stage, which is always reached once all is quiet.

When the capture differs, the report names each value that changed, such as `projects.body.active: "my-application" is now "cake-orders"`.

### The coverage of the statuses

Every status that reaches the person must be shown by at least one test, so a person never meets a state no test has seen. OfficeAssistant's page gives each such status its words, in `WORDS` in `web/src/failures.ts`: why a turn failed, why the application could not be tried, why a release went back or paused, and the rest. That is the list, so it is never written out by hand, and a new status is found at once.

* Each page the tests and the steps open reports the words it shows, as it shows them, with `build/coverage.ts`. `run.sh` lists the statuses each run showed, even for one stage.
* After every stage, `99-coverage.spec.ts` fails for each status no test showed, naming its words. Run only with no stage named, as only then has every stage run.
* A status not yet tested is listed in `build/coverage-pending.json`, with why. The check also fails for a pending status that was shown, or that is no longer a status, so the list of what is left stays true and only shrinks.
* Words some statuses share, such as another change released in place of this one at each stage, are counted for each status that has them.
* A test reads a status's words from the page's own, with `wordsOf` in `build/coverage.ts`, so the test and the page never drift apart.
* A status is brought about as it comes about for a person, by the AI's doing through the mock's rules, or by the stand ins doing what AWS or another computer would. The mock AI can write or delete files and say nothing for longer than a release waits. The stand in for AWS's sign in can end a session, give sessions of any length, and hold CloudFront Free plans. The stand in for CodePipeline can hold the release branch for another computer, show it deploying, move `main` on, and set the version of the release pipeline. Each control is described at the top of its stand in.
* OfficeAssistant's own fault is brought about by an image with one, built from `build/broken` on the image tested, in which Git can not make the code from before the change. The test pins it in the signed configuration and starts OfficeAssistant again through the native program, then pins the good image, as a fix published would.
* A status the page stops from ever happening, as Release waits until it can start, is under `guarded` in `build/coverage-pending.json`, with the unit test proving it. The check fails if one is ever shown.
* A status no person nor AI could bring about, such as one only a race shows, is pending with that reason, rather than given a test that pretends.

A test proving a status checks three things: the page says in plain words what happened and what to do, it recovers once the person does that, and the person is asked only when nothing else could solve it.

### The stages

| File | Stage | Starts from | Its tests |
| --- | --- | --- | --- |
| `01-fresh` | A fresh project, its first question asked | | The questions and the first build, signing in while the AI is signed out, a new project from the menu, answering in the person's own words, reading aloud, the AI session ending, the web window, the Billing page |
| `02-prototyped` | The first change built, with sign in | fresh | A change its tests do not yet match, a question, the fix after the AI looks at the window, signing in from the list of seed users, AWS's root sign in and the administrator made, then released to final review |
| `03-final-review` | The first change in final review, the account on the Free plan | prototyped | A small fix of the heading, the Free plan pausing going live, then live once upgraded, going live at a domain the person has once its name servers are set, and taking one bought through AWS |
| `04-released` | The first change live | final-review | The next change with the lighter questions, removing the application from AWS |
| `05-changing` | The next change being tried | released | Another computer holding the release branch, which is a lock naming who started the release, a busy AI, tests not testing the change, a paused release cancelled, a field of the store renamed, OfficeAssistant itself going wrong, then carrying on once a newer one is started |
| `06-change-review` | The next change in final review | changing | Its review, a fix renaming a field of the store, fixes beyond the limit |
| `07-deploy-paused` | Going live paused, the code's repository deleted and its deploy failed | change-review | OfficeAssistant starting again while paused, then Try again, the AWS sign in ending part way and on every try, another computer taking the release branch, a newer OfficeAssistant having set up the release pipeline |
| `08-database-live` | The database live | released | Migrated without its seed data |
| `09-priced` | The prices being tried | database-live | Told what is live, a migration changed, the schema cleaned too soon, the live database not answering as the change goes live, the spreadsheet and PDF given |
| `10-priced-live` | The prices live | priced | The live database migrated, keeping the note |
| `11-gift-card-back` | The gift card's deploy failed, after a migration applied | priced-live | Only that migration on main, it edited, another computer's migration |
| `12-gift-card-live` | The gift card live | gift-card-back | A deploy stopped after migrating, then Try again |
| `13-providers-added` | Google and Facebook added beside the password | released | Each provider's stand in in the window, a forgotten password with reCAPTCHA's |
| `14-providers-only` | Signing in by password taken away | providers-added | Each provider's secrets typed, attacked as a seed user through a provider, the administrator added by Google |
| `15-providers-live` | Only Google and Facebook, live | providers-only | Taking Facebook away, changing where the application is found and giving Google the new address, taking signing in away and adding the password again |

### On GitHub, in parts

A whole run takes about seven hours, and GitHub stops any job at six. So `build.yml` splits it into the eight parts of `parts.json`, each a job of its own, run at the same time. Each part reaches its own stages, so none waits for another. A stage too long for one part is split by its tests' names, with `only` in one part and `without` in another. A job is stopped at five hours, so a part that has grown says so.

The job End to end then passes only once every part has. It checks every test is in one part and only one, with `node e2e/parts.cjs check`, and every status was shown, by the parts together. Run that check after adding a stage, or renaming a test a part is split by.

On this computer a whole run stays one, a test at a time, as its containers' names are fixed and it needs the memory. `./e2e/run.sh --part 3` runs one part, to try what failed there.

### Things to watch

* **The mock must answer the same way each time.** A step that depends on timing could go differently on one run, and every test after it would inherit that. The capture shows it as a change.
* **The mock's rules match OfficeAssistant's own words,** such as `'the security stage'`. If OfficeAssistant rewords a prompt, a rule stops matching, and the mock gives its default answer.
* **A new stand in or store needs adding to the capture,** or a test changing it is not seen, and the next test starts from the wrong state.

## Verifying an AI

Each AI is its own image, such as `OfficeAI_Claude` or `OfficeAI_OpenAI`. Verifying one proves it does what the AI interface says, before people are given it. A real AI needs a person to sign in, so this is run by hand, never in CI.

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
