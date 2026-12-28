// The stage final-review: the first change released as far as final review,
// AWS connected as the person's administrator, the account still on AWS's Free
// plan. Nothing is attacked yet.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ADMINISTRATOR,
	ADVICE,
	ASSISTANT,
	AWS_CONTROL,
	CONTROL,
	DEV,
	FIX_CHECKED,
	GOOD_MORNING,
	GUIDE,
	HEADING,
	HEADING_TESTED,
	HOSTING_SETTINGS,
	HOME_TEST,
	LIVE,
	LIVE_ADDRESS,
	NAMED,
	READY,
	RULES,
	SECURITY_TEST,
	SHOP_HEADING,
	SHOP_HEADING_TESTED,
	SIGN_IN_PAGE,
	answeredThenChecked,
	application,
	attackRule,
	awsSignIn,
	control,
	domainAsked,
	git,
	inContainer,
	keepAwsAddress,
	nextRunEnded,
	noMockFailures,
	opened,
	pipelineControl,
	projects,
	releaseState,
	reviewOf,
	send,
	tried,
	BUDGET_EMAIL,
	RECAPTCHA_KEYS,
	setBudget,
	signInLive,
	typeSecrets
} from './support';

stage('final-review', () => {
	test('shows the release in final review, and checks a small fix without the AI or an attack', async ({ page, request }) => {
		allow(900_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(READY)).toBeVisible({ timeout: 60_000 });
		const named = join(DEV as string, NAMED);
		const id = (await projects(request)).change.id;

		// The release's figures, then a small fix asked for, which is checked, not attacked
		await tried(page, request, GOOD_MORNING);
		expect(await reviewOf(request)).toMatchObject({ fixLines: 0, fixLimit: 10 });
		expect((await reviewOf(request)).testsAdded).toBeGreaterThan(0);
		await expect(page.locator('.review-summary')).toHaveText('Customers are greeted good morning, and can sign in.');
		await expect(page.locator('.review-figures')).toHaveText(/^\d+ tests? (was|were) added\./);
		// From the page as the release left it, as the prototype's prompts changed it
		const released = inContainer('cat', `/work/${NAMED}/${SIGN_IN_PAGE}`);
		expect(released).toContain(HEADING);
		// With the test of the heading, which is not counted in the fix's lines
		const homeTest = inContainer('cat', `/work/${NAMED}/${HOME_TEST}`);
		expect(homeTest).toContain(HEADING_TESTED);
		await control(request, '/rules', {
			rules: [{
				name: 'heading',
				match: 'welcome on the page',
				reply: 'I changed the heading. {mcp}',
				writeFiles: [{ path: SIGN_IN_PAGE, content: released.replace(HEADING, SHOP_HEADING) },
					{ path: HOME_TEST, content: homeTest.replace(HEADING_TESTED, SHOP_HEADING_TESTED) }],
				mcp: [{ name: 'build', arguments: {} }]
			}, attackRule(id, [], []), ...RULES]
		});
		const readyRun = (await releaseState(request)).run;
		const candidate = git(named, 'rev-parse', 'HEAD')[0];
		await send(page, 'Please say welcome on the page');
		await answeredThenChecked(page, request, /^I changed the heading\./);
		{
			const ended = await nextRunEnded(request, readyRun);
			// What the fix changed, named should it not pass
			const fixed = git(named, 'diff', '--numstat', candidate, 'HEAD', '--', '.', ':!changes').join('\n');
			expect(ended, fixed).toMatchObject({ outcome: 'ready', stage: 'review' });
		}
		await expect(page.getByText(READY)).toBeVisible();
		await expect(page.locator('.ai-answer', { hasText: FIX_CHECKED })).toHaveCount(1);
		expect(await reviewOf(request)).toMatchObject({ fixLines: 2, fixLimit: 10 });
		await tried(page, request, GOOD_MORNING);
		{
			const turns: { rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
			// Checked without asking the AI, and not attacked
			expect(turns.filter((turn) => turn.rule === 'security')).toHaveLength(0);
		}
		expect(git(named, 'log', '--format=%s|%(trailers:key=Release-Stage,valueonly)', '-2', 'release')).toEqual([
			`Check the fixes of the change ${id} in final review|review`,
			expect.stringMatching(new RegExp(`^Prompt \\d{4} of the change ${id}\\|$`))
		]);
		expect(readFileSync(join(named, SIGN_IN_PAGE), 'utf8')).toContain(SHOP_HEADING);
	});

	test('says a fix is still being made, as the person changed the code themselves', async ({ page, request }) => {
		allow(600_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(READY)).toBeVisible({ timeout: 60_000 });
		// Changed in their own editor, so not yet checked
		const note = `/work/${NAMED}/web/src/note.txt`;
		inContainer('sh', '-c', `echo 'A note' > '${note}'`);
		try {
			await page.getByRole('button', { name: 'Looks good, release' }).click();
			await expect(page.getByText('Your fix is still being made or checked. Press Looks good, release once it is ready.'))
				.toBeVisible({ timeout: 60_000 });
			expect(await releaseState(request)).toMatchObject({ outcome: 'ready', stage: 'review' });
		} finally {
			inContainer('rm', '-f', note);
		}
	});

	test('stops going live on AWS\'s Free plan, the AI guiding the person, then goes live once upgraded, attacked once', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(READY)).toBeVisible({ timeout: 60_000 });
		const named = join(DEV as string, NAMED);
		const id = (await projects(request)).change.id;
		// The attack finds a hole and fixes it, naming the test that repeats it
		await control(request, '/rules', {
			rules: [attackRule(id, [{
				issue: 'Who is signed in might be told to a person signed out', where: 'GET /api/auth/me',
				severity: 'medium', fixed: true, test: SECURITY_TEST.path
			}], [SECURITY_TEST]), ...RULES]
		});
		const asked = (await awsSignIn(request)).planAsked;

		// Looks good, so it is attacked once, then goes live
		const reviewedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		const progress = page.getByRole('region', { name: 'Release progress' });
		await expect(progress.locator('.release-progress-stage')).toHaveText('Stage 3 of 4: Checking your change is safe from attack',
			{ timeout: 30_000 });
		expect(Number(await progress.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeGreaterThanOrEqual(50);

		// Secured, and signed in to AWS as the release started. The account is
		// still on AWS's Free account plan, so going live stops before anything is
		// deployed.
		await expect(page.locator('.ai-answer', { hasText: 'I attacked your application.' })).toHaveCount(1, { timeout: 1_200_000 });
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 1_200_000, intervals: [1_000] })
			.toBe('paused');
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', status: 'free_account_plan', attempt: 1 });
		// main changes only once live
		expect(git(named, 'log', '--format=%s', 'main')).not.toContain(`Go live with the change ${id}`);
		expect(git(named, 'branch', '--show-current')).toEqual(['release']);
		await expect(page.getByText("Your release is paused, with everything done so far kept. Your AWS account is on AWS's Free plan, "
			+ "so your application can not go live yet. In the AWS window that has opened, sign in with your account's root user, "
			+ 'the email address you made it with, then in Billing and Cost Management press Upgrade plan '
			+ 'to move to the Paid plan. Upgrading costs nothing by itself, and any credits you have are kept. '
			+ "Your application still uses CloudFront's free price plan. Once upgraded, press Continue release."))
			.toBeVisible({ timeout: 30_000 });
		const continueRelease = page.getByRole('button', { name: "Continue release, once I've upgraded" });
		await expect(continueRelease).toBeVisible();

		// The AI guided the person by itself, and they ask it more with Get Advice
		await expect(page.locator('.ai-answer', { hasText: GUIDE })).toHaveCount(1, { timeout: 60_000 });
		await page.getByRole('textbox', { name: 'Your prompt' }).fill('Where is the upgrade button?');
		await page.getByRole('button', { name: 'Get Advice' }).click();
		await expect(page.locator('.person-said').last()).toHaveText('Where is the upgrade button?');
		await expect(page.locator('.ai-answer').last()).toHaveText(ADVICE, { timeout: 60_000 });
		await noMockFailures(request);
		expect(await releaseState(request), 'Advice changes nothing').toMatchObject({ outcome: 'paused', status: 'free_account_plan' });
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toHaveCount(0);
		expect(await awsSignIn(request)).toMatchObject({ accountPlan: 'FREE', planAsked: asked + 1 });

		// Never asked again by itself, only when the person says it is upgraded
		await page.waitForTimeout(5_000);
		expect((await awsSignIn(request)).planAsked, 'No polling').toBe(asked + 1);

		// Continued before upgrading, so told again
		await continueRelease.click();
		await expect.poll(async () => (await awsSignIn(request)).planAsked, { timeout: 60_000 }).toBe(asked + 2);
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 60_000 }).toBe('paused');
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', status: 'free_account_plan' });
		await expect(continueRelease).toBeVisible();
		await expect(page.locator('.ai-answer', { hasText: GUIDE }), 'Guided again').toHaveCount(2, { timeout: 60_000 });

		// Upgraded in AWS, so going live carries on, setting up the release pipeline,
		// not yet in the account, with nothing asked
		await request.post(`${AWS_CONTROL}/control/upgrade`);
		// The account already has the most applications on CloudFront's Free plan,
		// so the person removes one first
		await request.post(`${AWS_CONTROL}/control/state`, { data: { freePlans: 3 } });
		await continueRelease.click();
		await expect(page.getByText("Your AWS account already has 3 applications on CloudFront's free price plan, the most AWS allows. "
			+ 'Remove one you no longer need, in the web window that has opened, then press Continue release.'))
			.toBeVisible({ timeout: 120_000 });
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', status: 'no_free_plan_left' });
		await request.post(`${AWS_CONTROL}/control/state`, { data: { freePlans: 2 } });
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();
		// Then for their running budget, as their account has none, with nothing yet
		// set up. AWS can not say where to email, so the person gives it.
		await expect.poll(async () => (await releaseState(request)).status, { timeout: 120_000 }).toBe('budget_needed');
		expect(await awsSignIn(request)).toMatchObject({ budget: null });
		const budget = page.locator('.budget-choice');
		await budget.getByLabel('US dollars a month').fill('ten');
		await budget.getByLabel('Your email address').fill(BUDGET_EMAIL);
		await budget.getByRole('button', { name: 'Set budget' }).click();
		await expect(budget.getByText('Give an amount in dollars, such as 10 or 25.50.')).toBeVisible({ timeout: 30_000 });
		await budget.getByLabel('US dollars a month').fill('10');
		await setBudget(page);
		const emailed = [{ SubscriptionType: 'EMAIL', Address: BUDGET_EMAIL }];
		expect(await awsSignIn(request)).toMatchObject({
			budget: { BudgetName: 'OfficeAssistant', BudgetLimit: { Amount: '10', Unit: 'USD' }, TimeUnit: 'MONTHLY' },
			emails: [
				{ Notification: { NotificationType: 'ACTUAL', Threshold: 80 }, Subscribers: emailed },
				{ Notification: { NotificationType: 'FORECASTED', Threshold: 100 }, Subscribers: emailed }
			],
			watched: [{ SubscriptionName: 'OfficeAssistant', Frequency: 'DAILY' }]
		});
		// Then it pauses for the person to choose where it is found, as it is the first release
		await keepAwsAddress(page, request);
		// And for reCAPTCHA's keys, as signing in with a password sends emails to
		// people not signed in, typed by the person, never seen by the AI
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		// Going live's steps counted as one, the pipeline's parts set up and the deploy's steps together
		await expect(progress.locator('.parts-made')).toHaveText(/^\d+ of \d+ steps done$/, { timeout: 120_000 });

		// Set up, then its code is kept in AWS, which puts it live, in the stand in
		// for CodePipeline, deploying with the release pipeline's build image
		expect(await nextRunEnded(request, reviewedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		// Asked as it reached going live, again as continued too soon, then as
		// continued once upgraded, then with a Free plan left, then as continued
		// once the budget is set, once the domain is chosen, and once more with
		// reCAPTCHA's keys typed
		expect(await awsSignIn(request)).toMatchObject({ accountPlan: 'PAID', planAsked: asked + 7 });
		await expect(page.getByRole('button', { name: "Open AWS's sign in again" })).toHaveCount(0);
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		const live = (await (await request.get(`${ASSISTANT}/api/release/live`)).json()) as { address: string; administratorNeeded: boolean };
		expect(live, 'Sign in was added, with no administrator yet, served as deployed, as AWS Emulator has no hosting')
			.toMatchObject({ address: LIVE_ADDRESS, administratorNeeded: true });

		// Deployed with reCAPTCHA's keys as the person typed them, in their AWS account
		expect(signInLive().secrets).toEqual(expect.arrayContaining(['recaptcha.secret_key', 'recaptcha.site_key']));

		// It has sign in, so the person chooses its first administrator, which only they see
		const administrator = page.locator('.first-administrator');
		await expect(administrator).toBeVisible();
		await administrator.getByLabel('User name').fill(ADMINISTRATOR.username);
		await administrator.getByLabel('Password, at least 12 characters').fill(ADMINISTRATOR.password);
		await administrator.getByLabel('Password again').fill('not-the-same-password');
		await administrator.getByRole('button', { name: 'Add' }).click();
		await expect(administrator.getByText('The passwords differ. Type them again.')).toBeVisible();
		await administrator.getByLabel('Password again').fill(ADMINISTRATOR.password);
		await administrator.getByRole('button', { name: 'Add' }).click();
		await expect(administrator).toHaveCount(0, { timeout: 600_000 });
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json())
			.toMatchObject({ address: live.address, administratorNeeded: false });
		{
			// Never given the AI
			const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
			expect(said).not.toContain(ADMINISTRATOR.password);
			for (const [, key] of RECAPTCHA_KEYS) {
				expect(said).not.toContain(key);
			}
		}
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });
		// Both buttons stay, so the person sees they come back: Release greyed,
		// saying to ask for the next change, and files may be given for it
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeDisabled();
		await expect(page.locator('.release-next')).toHaveText('Your change is live. Ask for your next change to release again.');
		await expect(page.getByRole('button', { name: 'Give a file' })).toBeEnabled();
		await expect(page.getByRole('button', { name: 'Looks good, release' })).toHaveCount(0);
		// Its progress gives way to saying it is live, with all four stages done.
		// AWS Emulator has no hosting, so the address the stand in serves it at is
		// http, which the page never offers to open, as a live site is https.
		const liveShown = page.getByRole('region', { name: 'Your change is live' });
		await expect(liveShown.locator('.release-progress-stage')).toHaveText('Your change is live');
		await expect(liveShown.locator('.release-stage-done')).toHaveText(['✓ Tests', '✓ Made cleanly', '✓ Safe from attack', '✓ Live']);
		await expect(liveShown.getByRole('link')).toHaveCount(0);
		await expect(page.getByRole('region', { name: 'Release progress' })).toHaveCount(0);
		{
			const turns: { rule: string; mcp: { name: string; isError: boolean }[] }[] =
				(await (await request.get(`${CONTROL}/record`)).json()).turns;
			// The application attacked through the window and request, each answered
			const attacked = turns.filter((turn) => turn.rule === 'security');
			expect(attacked).toHaveLength(1);
			expect(attacked[0].mcp.map((call) => [call.name, call.isError]), JSON.stringify(attacked[0])).toEqual([
				['window.browser_snapshot', false], ...Array.from({ length: 5 }, () => ['request', false])
			]);
		}
		expect(git(named, 'branch', '--show-current')).toEqual(['main']);
		// Merged into main only once live, then where it is live kept in
		// live.json, the address the stand in for CodePipeline serves it at
		expect(git(named, 'log', '-2', '--format=%s')).toEqual([`Live at ${LIVE_ADDRESS}`, `Go live with the change ${id}`]);
		expect(JSON.parse(readFileSync(join(named, 'live.json'), 'utf8')).address).toBe(LIVE_ADDRESS);
		// The change made again, the security stage's fix, then where it runs,
		// set from the person's time zone, then where it is found, as the person chose
		const released = git(named, 'log', '--format=%s', '-4', 'HEAD^^2');
		expect(released[0]).toBe('Publish at the address AWS gives');
		expect(released[1]).toMatch(/^Run the application in [a-z]{2}(-[a-z]+)+-[0-9]+$/);
		expect(released.slice(2)).toEqual([
			`Fix what the security check of the change ${id} found`,
			`Make the change ${id} again cleanly`
		]);
		expect(git(named, 'branch', '--list', 'release')).toEqual([]);
		// The tests as written, with the security stage's
		expect(git(named, 'diff', '--name-status', `change/${id}`, 'HEAD', '--', 'tests')).toEqual([`A\t${SECURITY_TEST.path}`]);
		expect(JSON.parse(readFileSync(join(named, 'changes', id, 'security.json'), 'utf8')).findings).toHaveLength(1);
		// Started again for the person as it went live
		await tried(page, request, GOOD_MORNING);
	});

	/** The account upgraded, and the release looking good, as far as choosing where it is found. */
	async function toDomain(page: Page, request: APIRequestContext) {
		await request.post(`${AWS_CONTROL}/control/upgrade`);
		await page.goto(ASSISTANT);
		await expect(page.getByText(READY)).toBeVisible({ timeout: 60_000 });
		const id = (await projects(request)).change.id;
		await control(request, '/rules', { rules: [attackRule(id, [], []), ...RULES] });
		const before = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		await domainAsked(page, request);
		return before;
	}

	/** The hosting's settings, as committed on a branch. */
	function hosting(branch: string) {
		return git(join(DEV as string, NAMED), 'show', `${branch}:${HOSTING_SETTINGS}`);
	}

	test('goes live at a domain the person has, once its name servers are set where they bought it', async ({ page, request }) => {
		allow(1_800_000);
		const before = await toDomain(page, request);
		const named = join(DEV as string, NAMED);
		const choice = page.locator('.domain-choice');
		await expect(choice.locator('.domain-costs')).toContainText('costs up to 50 US cents a month');
		await choice.getByRole('button', { name: 'Use a domain I have' }).click();

		// An address is not a domain
		await choice.getByLabel('Domain name').fill('https://bloom-shop.com/');
		await choice.getByRole('button', { name: 'Use it' }).click();
		await expect(choice.getByText('Give a domain name such as bloom-shop.com, without https:// or anything after it.'))
			.toBeVisible({ timeout: 120_000 });

		// Told the name servers to set, with a bar that keeps moving, nothing yet kept
		await choice.getByLabel('Domain name').fill('Bloom-Shop.com');
		await choice.getByRole('button', { name: 'Use it' }).click();
		await expect(choice.getByText('Where you bought bloom-shop.com, set its name servers to these four.'))
			.toBeVisible({ timeout: 120_000 });
		await expect(choice.getByRole('progressbar', { name: 'Waiting for the name servers' })).toBeVisible();
		const servers = await choice.locator('.name-servers li').allTextContents();
		expect(servers).toHaveLength(4);
		expect(git(named, 'status', '--porcelain', '--', 'app')).toEqual([]);

		// Continued before it is chosen, so asked again
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 30_000, intervals: [200] }).not.toBe('paused');
		await expect.poll(async () => (await releaseState(request)).status, { timeout: 120_000 }).toBe('domain_needed');
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 120_000 }).toBe('paused');

		// The same name servers, as its zone is made once
		await choice.getByRole('button', { name: 'Use a domain I have' }).click();
		await choice.getByLabel('Domain name').fill('bloom-shop.com');
		await choice.getByRole('button', { name: 'Use it' }).click();
		await expect(choice.locator('.name-servers li')).toHaveText(servers, { timeout: 120_000 });

		// Set where they bought it, which the page finds by itself
		pipelineControl('name-servers', { domain: 'bloom-shop.com', servers });
		await expect(choice.locator('.domain-chosen'))
			.toHaveText('Your application will be found at https://bloom-shop.com. Press Continue release.', { timeout: 180_000 });
		expect(git(named, 'log', '-1', '--format=%s', 'release')).toEqual(['Publish at https://bloom-shop.com']);

		// Live, its domain on main, so every computer of the team releases to it
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		expect(await nextRunEnded(request, before)).toMatchObject({ outcome: 'live', stage: 'ready' });
		expect(hosting('main')).toEqual([expect.stringMatching(/^domain\.zone=[A-Z0-9]+$/), 'domain=bloom-shop.com']);
	});

	test('takes a domain bought through AWS, once the person bought it', async ({ page, request }) => {
		allow(1_800_000);
		await toDomain(page, request);
		const named = join(DEV as string, NAMED);
		const choice = page.locator('.domain-choice');
		await choice.getByRole('button', { name: 'Buy a domain through AWS' }).click();
		await choice.getByLabel('Domain name').fill('petal-shop.com');
		await choice.getByRole('button', { name: 'Use it' }).click();
		const notBought = choice.getByText('petal-shop.com is not bought yet.');
		await expect(notBought).toBeVisible({ timeout: 120_000 });
		expect(git(named, 'status', '--porcelain', '--', 'app')).toEqual([]);

		// Bought in the AWS window, which makes its hosted zone
		pipelineControl('buy-domain', { domain: 'petal-shop.com' });
		await choice.getByRole('button', { name: 'Check again' }).click();
		await expect(choice.locator('.domain-chosen'))
			.toHaveText('Your application will be found at https://petal-shop.com. Press Continue release.', { timeout: 120_000 });
		expect(git(named, 'log', '-1', '--format=%s', 'release')).toEqual(['Publish at https://petal-shop.com']);
		expect(hosting('release')).toEqual([expect.stringMatching(/^domain\.zone=[A-Z0-9]+$/), 'domain=petal-shop.com']);
		expect(await releaseState(request), 'Carried on only when they press Continue release')
			.toMatchObject({ outcome: 'paused', status: 'domain_needed' });
	});
});
