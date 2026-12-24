// The stages of the build test, and how each is reached. See "The build test
// in stages" in e2e/README.md.
//
// Each stage is a starting point. Its tests sit in one file, 01-fresh.spec.ts
// and on, numbered in the order of the tree below, and call stage() with its
// name. Before each test, the environment is checked against what was captured
// when the stage was reached in this run. Unchanged, the test starts at once.
// Otherwise the environment is wiped, and the steps from the root of the tree
// to the stage are run again. AWS Emulator keeps its state only in memory, so
// a stage is always reached by running its steps, never restored.
//
// The steps are the happy day path, kept lean, as every test of a stage pays
// for them: one prompt for each change, nothing found or fixed in a release,
// and AWS connected directly. What else happens on the way is an exception,
// tested in the stage it starts from.

import { expect, test, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runningTest, watchStatuses } from './coverage';
import { isSaved, restore, save } from './saves';
import {
	keepAwsAddress, ACCOUNTS, LIVE_ADDRESS, PROVIDERS, PROVIDERS_TEST, PROVIDER_SECRETS, WEB_BROWSER, sendWhileTrying, windowAccount,
	ADMINISTRATOR, ASSISTANT, AWS_CONTROL, CONTROL, DATABASE, DATABASE_FILES, DEV, FIRST_QUESTION, GIFT_CARD_ID,
	GOOD_MORNING, GOOD_MORNING_DATA, GOOD_MORNING_GREETING, GREETING, GREETING_DATA, KINDER, LOOKED_INTO, NAMED,
	PRICES_TEST, PRODUCT_PRICED, RULES, SEED_FIRST, SEED_NO_NOTE, SEED_PRICED, SIGN_IN_PAGE, STORE, STORE_ADDED,
	TAKEN_ID, UNREACHED, V2, V3, WELCOME_TEST, answered, applicationFiles, attackRule, changePrototype, control,
	filesOf, giftCard, here, inContainer, liveDatabase, looksGood, madeAgain, nextRunEnded, noMockFailures,
	pipelineControl, pressReleaseOf, productsTest, projects, releaseRules, releaseState, releaseSummary, requirements,
	send, startChange, testsProducts, tried
} from './support';

/**
 * Whether each stage reached is saved, so it is restored in place of its
 * steps when next needed, in this run or a later one. E2E_SAVES=false replays
 * every step.
 */
const SAVES = process.env.E2E_SAVES !== 'false';

/** The tests of the gift card's change, the note no longer kept. */
export const GIFT_CARD_TESTS = [productsTest(['Bread', 'Cake', 'Gift card']), testsProducts(SEED_NO_NOTE.content)];

/** What a step is given: a page of its own, and requests to the page's server and the stand ins. */
export type Context = { page: Page; request: APIRequestContext };

type Step = { name: string; run: (context: Context) => Promise<void> };

type Stage = {
	/** The stage it starts from, or null for the root. */
	from: string | null;
	/** What is done, after its parent is reached, to reach it. */
	steps: Step[];
};

/** Sign in, the password with it, and the key value store, as the first change adds them. */
const SIGN_IN_COMPONENTS = ['cognito', 'password', 'key-value-store'];

/** The first change: the application, saying good morning, with sign in, built in one prompt. */
const FIRST_FILES = [
	...applicationFiles().filter((file) => file.path !== GREETING && file.path !== GREETING_DATA),
	{ path: GREETING, content: GOOD_MORNING_GREETING },
	{ path: GREETING_DATA, content: GOOD_MORNING_DATA },
	...filesOf(join(here, 'signin'))
];

/** Opens OfficeAssistant's page, as the first project is set up, for its first question. */
async function opened({ page }: Context) {
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible({ timeout: 180_000 });
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled();
}

/** The questions answered, and the first change made from them in one prompt, built and tried. */
async function firstChange({ page, request }: Context) {
	const id = (await projects(request)).change.id;
	await control(request, '/rules', {
		rules: [
			{ name: 'business', match: 'we run a shop', reply: 'What would you like to call your application?' },
			{
				name: 'requirements',
				match: 'call it welcome shop',
				reply: 'Thank you. I have what I need to start building.',
				writeFiles: [{ path: `changes/${id}/requirements.json`, content: requirements() }]
			},
			{
				name: 'make',
				match: 'Build what the requirements ask for.',
				mode: 'exact',
				reply: 'I made your welcome page, with sign in, then built it. {mcp}',
				writeFiles: FIRST_FILES,
				mcp: [...SIGN_IN_COMPONENTS.map((name) => ({ name: 'add_component', arguments: { name } })),
					{ name: 'build', arguments: {} }]
			},
			...RULES
		]
	});
	await send(page, 'We run a shop, and want to welcome our customers');
	await answered(page, request, 'What would you like to call your application?');
	await send(page, 'Call it Welcome Shop');
	await expect(page.getByRole('button', { name: NAMED, exact: true })).toBeVisible({ timeout: 120_000 });
	await answered(page, request, new RegExp(`^I made your welcome page, with sign in, then built it\\.[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
	expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
}

/** Connected to AWS from the menu, as the person's administrator, the account still on the Free plan. */
async function connected({ page, request }: Context) {
	await page.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await settings.getByRole('button', { name: 'Connect to AWS' }).click();
	await request.post(`${AWS_CONTROL}/control/sign-in`);
	await expect(settings.getByRole('heading', { name: 'AWS connected' })).toBeVisible({ timeout: 60_000 });
	await page.getByRole('button', { name: 'Settings' }).click();
	await expect(settings).toBeHidden();
}

/** Released as far as final review: its test written, made again cleanly, nothing yet attacked. */
async function firstReview({ page, request }: Context) {
	const id = (await projects(request)).change.id;
	await control(request, '/rules', {
		rules: [
			{ name: 'tests', match: 'the tests stage', reply: 'I wrote a test of the greeting.', writeFiles: [WELCOME_TEST] },
			{
				name: 'clean',
				match: 'the clean code stage',
				reply: 'I made the change again cleanly.',
				writeFiles: [...madeAgain(NAMED, id), releaseSummary(id, 'Customers are greeted good morning, and can sign in.')]
			},
			attackRule(id, [], []),
			...RULES
		]
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
}

/** Live: the account upgraded, attacked once, deployed, and its first administrator added. */
async function firstLive({ page, request }: Context) {
	// Its own rules, as those of the step before are gone once its stage is restored
	const id = (await projects(request)).change.id;
	await control(request, '/rules', { rules: [attackRule(id, [], []), ...RULES] });
	await request.post(`${AWS_CONTROL}/control/upgrade`);
	await page.goto(ASSISTANT);
	const before = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await keepAwsAddress(page, request);
	expect(await nextRunEnded(request, before)).toMatchObject({ outcome: 'live', stage: 'ready' });
	const administrator = page.locator('.first-administrator');
	await administrator.getByLabel('User name').fill(ADMINISTRATOR.username);
	await administrator.getByLabel('Password, at least 12 characters').fill(ADMINISTRATOR.password);
	await administrator.getByLabel('Password again').fill(ADMINISTRATOR.password);
	await administrator.getByRole('button', { name: 'Add' }).click();
	await expect(administrator).toHaveCount(0, { timeout: 600_000 });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
}

/** The next change asked for: the opening hours' questions, then kinder words, and a field added to the store. */
async function secondChange({ page, request }: Context) {
	await control(request, '/rules', {
		rules: [{ name: 'more', match: 'opening hours', reply: 'Which days should the opening hours show?' }, ...RULES]
	});
	await send(page, 'Please show our opening hours');
	await answered(page, request, 'Which days should the opening hours show?');
	const id = (await projects(request)).change.id;
	await control(request, '/rules', {
		rules: [
			{
				name: 'requirements',
				match: 'monday to friday',
				reply: 'Thank you. I have what I need to change it.',
				writeFiles: [{ path: `changes/${id}/requirements.json`, content: requirements('change') }]
			},
			{
				name: 'kinder',
				match: 'Build what the requirements ask for.',
				mode: 'exact',
				reply: 'I changed the words. {mcp}',
				writeFiles: [{ path: SIGN_IN_PAGE, content: inContainer('cat', `/work/${NAMED}/${SIGN_IN_PAGE}`).replace(UNREACHED, KINDER) },
					{ path: STORE, content: STORE_ADDED }],
				mcp: [{ name: 'build', arguments: {} }]
			},
			...RULES
		]
	});
	await send(page, 'Monday to Friday');
	await expect(page.locator('.ai-answer', { hasText: 'Thank you. I have what I need to change it.' })).toHaveCount(1,
		{ timeout: 120_000 });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id, building: true, joining: false });
	await answered(page, request, `I changed the words. Built ${NAMED}`);
	await tried(page, request, GOOD_MORNING);
}

/** The second change released as far as final review, only how it looks changed, so with no test. */
async function secondReview({ page, request }: Context) {
	const id = (await projects(request)).change.id;
	await control(request, '/rules', {
		rules: [
			{
				name: 'looks only',
				match: 'the tests stage',
				reply: 'Only the words changed, so no test is needed.',
				writeFiles: [{ path: `changes/${id}/tests.json`, content: JSON.stringify({ version: 1, reason: 'looks_only' }) }]
			},
			{
				name: 'clean',
				match: 'the clean code stage',
				reply: 'I made the change again cleanly.',
				writeFiles: [...madeAgain(NAMED, id), releaseSummary(id, 'Kinder words when the shop can not be reached.')]
			},
			attackRule(id, [], []),
			...RULES
		]
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
}

/**
 * Going live paused: the person deleted the code's repository in AWS, then the
 * first deploy fails there, so the AI looks into it, finding something in the
 * account for the person to change.
 */
async function deployPaused({ page, request }: Context) {
	// Its own rules, as those of the step before are gone once its stage is restored
	const id = (await projects(request)).change.id;
	await control(request, '/rules', { rules: [attackRule(id, [], []), ...RULES] });
	await page.goto(ASSISTANT);
	pipelineControl('delete-repository');
	pipelineControl('fail-next');
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('in_aws');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', attempt: 1 });
	await expect(page.locator('.ai-answer', { hasText: LOOKED_INTO })).toHaveCount(1, { timeout: 30_000 });
}

/** A change started, made, released to final review, then put live, with nothing found on the way. */
async function changeLive(page: Page, request: APIRequestContext, id: string, tests: { path: string; content: string }[],
	summary: string) {
	await control(request, '/rules', { rules: releaseRules(id, tests, madeAgain(NAMED, id), summary) });
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
}

/** The database added, with the shop's products, its first migration and its seed data, live, and a product of the shop's own. */
async function databaseLive({ page, request }: Context) {
	await page.goto(ASSISTANT);
	const id = await startChange(page, request, 'Please keep our products in a database', {
		reply: 'I keep your products in a database.',
		files: DATABASE_FILES,
		mcp: [{ name: 'live_migrations', arguments: {} }, { name: 'add_component', arguments: { name: 'database' } },
			{ name: 'build', arguments: {} }]
	});
	await changeLive(page, request, id, [productsTest(['Bread', 'Cake']), testsProducts(SEED_FIRST)], 'The shop keeps its products.');
	// People use it, so the shop keeps a product of its own, with a note
	liveDatabase("INSERT INTO product (id, name, note) VALUES ('00000000-0000-0000-0000-0000000000aa', 'Scones', 'With jam')");
}

/** The next change adds a price in a second migration, and stops mapping the note, which stays in the table. */
async function pricedPrototyped({ page, request }: Context) {
	await page.goto(ASSISTANT);
	await startChange(page, request, 'Please show what each product costs', {
		reply: 'I added the prices.',
		files: [PRODUCT_PRICED, V2, SEED_PRICED],
		mcp: [{ name: 'live_migrations', arguments: {} }, { name: 'build', arguments: {} }]
	});
}

/** The prices live, the note kept. */
async function pricedLive({ page, request }: Context) {
	await page.goto(ASSISTANT);
	await changeLive(page, request, (await projects(request)).change.id, [PRICES_TEST, testsProducts(SEED_PRICED.content)],
		'Each product says what it costs.');
}

/**
 * The next change removes the note and adds a gift card in a migration of data
 * only. The shop already keeps a product with the gift card's id, so its
 * migration fails in AWS, after the note's migration applied, and the change
 * goes back to being tried.
 */
async function giftCardBack({ page, request }: Context) {
	await page.goto(ASSISTANT);
	liveDatabase(`INSERT INTO product (id, name) VALUES ('${TAKEN_ID}', 'Gift voucher')`);
	const id = await startChange(page, request, 'Please sell gift cards, and stop keeping notes', {
		reply: 'I added the gift card.',
		files: [V3, giftCard('V4__add_gift_card.sql', TAKEN_ID), SEED_NO_NOTE],
		mcp: [{ name: 'build', arguments: {} }]
	});
	const inChange = {
		name: 'in change',
		match: "The release pipeline's run in the person's AWS account failed",
		reply: 'The gift card\'s migration adds a product by an id the shop already keeps. It needs changing.',
		writeFiles: [{ path: '.release/going-live.json', content: JSON.stringify({ reason: 'in_change' }) }]
	};
	await control(request, '/rules', {
		rules: releaseRules(id, GIFT_CARD_TESTS, madeAgain(NAMED, id), 'Gift cards are sold.', [inChange])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'deploy_failed' });
	// Said as it goes back, then on any page opened until the next release
	await expect(page.locator('.ai-error').last()).toHaveText('Your application could not be put on AWS, so it stays as it was. '
		+ 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.');
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id, building: false, joining: false });
}

/** The gift card given its own id, so it goes live. */
async function giftCardLive({ page, request }: Context) {
	await page.goto(ASSISTANT);
	await changePrototype(page, request, 'Please give the gift card its own id', [giftCard('V4__add_gift_card.sql', GIFT_CARD_ID)]);
	await changeLive(page, request, (await projects(request)).change.id, GIFT_CARD_TESTS, 'Gift cards are sold.');
}

/** Google's and Facebook's plug ins added, beside the password, sharing a domain, being tried. */
async function providersAdded({ page, request }: Context) {
	await page.goto(ASSISTANT);
	await startChange(page, request, 'Please let people sign in with Google and Facebook', {
		reply: 'I added sign in with Google and Facebook.',
		files: ACCOUNTS,
		mcp: [{ name: 'list_components', arguments: {} }, { name: 'add_component', arguments: { name: 'google' } },
			{ name: 'add_component', arguments: { name: 'facebook' } },
			{ name: 'provide', arguments: { component: 'google', need: 'domain', value: 'welcome-shop' } },
			{ name: 'build', arguments: {} }]
	});
}

/** Then signing in by password taken away, so people sign in only with Google or Facebook. */
async function providersOnly({ page, request }: Context) {
	await page.goto(ASSISTANT);
	await control(request, '/rules', {
		rules: [{ name: 'providers', match: 'take away signing in with a password', reply: 'I took away signing in with a password. {mcp}',
			writeFiles: PROVIDERS, mcp: [{ name: 'remove_component', arguments: { name: 'password' } }, { name: 'build', arguments: {} }] },
		...RULES]
	});
	await sendWhileTrying(page, request, 'Please take away signing in with a password');
	await answered(page, request, new RegExp(`^I took away signing in with a password\\.[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
}

/**
 * Put live, typing each provider's secrets as going live pauses for them, its
 * first administrator added by signing in with Google, and alice signed in
 * through each provider on the live application.
 */
async function providersLive({ page, request }: Context) {
	await page.goto(ASSISTANT);
	const id = (await projects(request)).change.id;
	await control(request, '/rules', {
		rules: releaseRules(id, [PROVIDERS_TEST], madeAgain(NAMED, id), 'People sign in with Google or Facebook.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	const reviewedRun = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('secrets_needed');
	const fields = page.locator('.secret-field');
	await expect(fields).toHaveCount(PROVIDER_SECRETS.length, { timeout: 30_000 });
	for (const [said, secret] of PROVIDER_SECRETS) {
		const field = fields.filter({ hasText: said });
		await field.locator('input').fill(secret);
		await field.getByRole('button', { name: 'Save' }).click();
		await expect(field).toHaveCount(0, { timeout: 120_000 });
	}
	await page.getByRole('button', { name: 'Continue release', exact: true }).click();
	expect(await nextRunEnded(request, reviewedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	const administrators = page.locator('.administrators');
	await administrators.getByRole('button', { name: 'Sign in with Google' }).click({ timeout: 60_000 });
	await expect(administrators.getByRole('button', { name: 'Add me' })).toBeVisible();
	expect(windowAccount('choose', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice')).toMatchObject({ at: LIVE_ADDRESS });
	await administrators.getByRole('button', { name: 'Add me' }).click();
	await expect(administrators).toHaveCount(0, { timeout: 600_000 });
	expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice', 'Google_alice'))
		.toMatchObject({ signedInAs: 'google_alice' });
	expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Facebook', 'alice', 'Facebook_alice'))
		.toMatchObject({ signedInAs: 'facebook_alice' });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
}

/**
 * Every stage, as a tree. A stage's file is numbered after its parent's, so
 * running the files in order reaches each stage from the one before it where
 * it can.
 */
export const STAGES: Record<string, Stage> = {
	fresh: { from: null, steps: [{ name: 'opened', run: opened }] },
	prototyped: { from: 'fresh', steps: [{ name: 'first change', run: firstChange }] },
	'final-review': {
		from: 'prototyped',
		steps: [{ name: 'connected to AWS', run: connected }, { name: 'first release in final review', run: firstReview }]
	},
	released: { from: 'final-review', steps: [{ name: 'first release live', run: firstLive }] },
	changing: { from: 'released', steps: [{ name: 'second change', run: secondChange }] },
	'change-review': { from: 'changing', steps: [{ name: 'second change in final review', run: secondReview }] },
	'deploy-paused': { from: 'change-review', steps: [{ name: 'deploy failed and paused', run: deployPaused }] },
	'database-live': { from: 'released', steps: [{ name: 'database added and live', run: databaseLive }] },
	'priced': { from: 'database-live', steps: [{ name: 'prices being tried', run: pricedPrototyped }] },
	'priced-live': { from: 'priced', steps: [{ name: 'prices live', run: pricedLive }] },
	'gift-card-back': { from: 'priced-live', steps: [{ name: 'gift card failed in AWS', run: giftCardBack }] },
	'gift-card-live': { from: 'gift-card-back', steps: [{ name: 'gift card live', run: giftCardLive }] },
	'providers-added': { from: 'released', steps: [{ name: 'Google and Facebook added', run: providersAdded }] },
	'providers-only': { from: 'providers-added', steps: [{ name: 'password taken away', run: providersOnly }] },
	'providers-live': { from: 'providers-only', steps: [{ name: 'Google and Facebook live', run: providersLive }] }
};

/** The stages from the root to the one named, in order. */
function pathTo(name: string): string[] {
	const path: string[] = [];
	for (let at: string | null = name; at !== null; at = STAGES[at].from) {
		expect(STAGES[at], `No stage ${at}`).toBeDefined();
		path.unshift(at);
	}
	return path;
}

/** Where the stage reached in this run is kept, with its capture, in the run's own folder. */
function stateFile(): string {
	const tmp = process.env.E2E_TMP;
	expect(tmp, 'Run with e2e/run.sh, which sets up the environment').toBeTruthy();
	return join(tmp as string, 'stage.json');
}

function reachedState(): { stage: string; capture: string } | null {
	return existsSync(stateFile()) ? JSON.parse(readFileSync(stateFile(), 'utf8')) : null;
}

/** Wipes the environment, then starts it again, with the mock given its rules. */
async function wipe(request: APIRequestContext) {
	writeFileSync(stateFile(), 'null');
	execFileSync(join(here, 'environment.sh'), ['wipe'], { stdio: 'inherit', timeout: 600_000 });
	await control(request, '/rules', { rules: RULES });
}

/** Answers what an address gives, or why it gave nothing, never failing. */
async function read(request: APIRequestContext, address: string): Promise<unknown> {
	try {
		const response = await request.get(address, { timeout: 30_000 });
		const text = await response.text();
		try {
			return { status: response.status(), body: JSON.parse(text) };
		} catch {
			return { status: response.status(), body: text };
		}
	} catch (error) {
		return { unreachable: String(error).split('\n')[0] };
	}
}

/** Runs a command, answering what it wrote, or that it failed, never failing. */
function run(command: string, args: string[], cwd?: string): string {
	try {
		return execFileSync(command, args, {
			cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024,
			env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
		});
	} catch {
		return '(failed)';
	}
}

function sha(content: string): string {
	return createHash('sha256').update(content).digest('hex');
}

/** What is said of each project in the folder of the projects: its branches, and what is not committed. */
function projectsFolder(): unknown {
	if (!DEV || !existsSync(DEV)) {
		return null;
	}
	// Leaving out the caches, such as pnpm's store, which are kept between stages
	return readdirSync(DEV).filter((name) => !name.startsWith('.')).sort().map((name) => {
		const folder = join(DEV as string, name);
		if (!existsSync(join(folder, '.git'))) {
			return { name };
		}
		const gitOf = (...args: string[]) => run('git', ['-c', 'safe.directory=*', ...args], folder);
		// Trying the application keeps adding to the usage of the prompt, by itself
		const status = gitOf('status', '--porcelain', '--untracked-files=all').split('\n')
			.filter((line) => line.length > 0 && !/\.usage\.jsonl$/.test(line) && !line.includes('.release/requests.jsonl'));
		return {
			name,
			head: gitOf('symbolic-ref', '--quiet', 'HEAD').trim(),
			refs: gitOf('for-each-ref', '--format=%(refname) %(objectname)').trim(),
			status,
			changes: sha(gitOf('diff', 'HEAD', '--', '.', ':!*.usage.jsonl'))
		};
	});
}

/**
 * What the tests depend on, from OfficeAssistant, the project's folder, the
 * live database and the stand ins, leaving out what changes by itself, such as
 * a release's times. Anything still running is never the same as a stage,
 * which is always reached once all is quiet.
 */
export async function capture(request: APIRequestContext): Promise<string> {
	const release = await read(request, `${ASSISTANT}/api/release`) as { body?: Record<string, unknown> };
	if (release.body && typeof release.body === 'object') {
		for (const moving of ['seconds', 'stageSeconds', 'runSeconds', 'parts', 'doing']) {
			delete release.body[moving];
		}
	}
	const awsSignIn = await read(request, `${AWS_CONTROL}/control`) as { body?: Record<string, unknown> };
	if (awsSignIn.body && typeof awsSignIn.body === 'object') {
		// A session may be refreshed by itself, asking nothing of the person
		delete awsSignIn.body.sessions;
	}
	const projectsNow = await read(request, `${ASSISTANT}/api/projects`) as { body?: { change?: { building?: boolean } } };
	const running = (release.body as { outcome?: string } | undefined)?.outcome === 'running'
		|| projectsNow.body?.change?.building === true;
	const pipeline = (path: string) => run('docker', ['exec', 'officeassistant-e2e', 'curl', '--silent', '--fail',
		`http://127.0.0.1:17881/control/${path}`]);
	const captured = {
		running: running ? `still running at ${Date.now()}` : false,
		projects: projectsNow,
		release,
		aws: await read(request, `${ASSISTANT}/api/aws`),
		live: await read(request, `${ASSISTANT}/api/release/live`),
		awsSignIn,
		pipeline: { branches: pipeline('branches'), signIn: pipeline('signin'), armed: pipeline('armed') },
		// Leaving out the key pg_dump makes afresh for each dump
		database: sha(run('docker', ['exec', DATABASE, 'pg_dump', '--port', '5690', '--username', 'admin', 'postgres'])
			.split('\n').filter((line) => !/^\\(un)?restrict /.test(line)).join('\n')),
		mock: await read(request, `${CONTROL}/failures`),
		folder: projectsFolder()
	};
	return JSON.stringify(captured, null, 1);
}

/** The capture once nothing is running, as a stage is always reached once all is quiet. */
async function quietCapture(request: APIRequestContext): Promise<string> {
	let captured = '';
	await expect.poll(async () => {
		captured = await capture(request);
		return JSON.parse(captured).running;
	}, { message: 'Something still running once the stage was reached', timeout: 120_000, intervals: [1_000] }).toBe(false);
	return captured;
}

/**
 * Gives a test more time for itself, on top of what reaching its stage took.
 * Used in place of test.setTimeout, which would count the stage's setup too.
 */
export function allow(milliseconds: number) {
	test.info().setTimeout(test.info().timeout + milliseconds);
}

/** Each value of a capture, by where it is, such as <code>projects.body.active</code>. */
function flattened(value: unknown, at: string, into: Map<string, string>): Map<string, string> {
	if ((value !== null) && (typeof value === 'object')) {
		for (const [key, each] of Object.entries(value as Record<string, unknown>)) {
			flattened(each, at ? `${at}.${key}` : key, into);
		}
	} else {
		into.set(at, JSON.stringify(value));
	}
	return into;
}

/** Says what differs between two captures, value by value, for the report. */
function differences(was: string, now: string): string {
	const before = flattened(JSON.parse(was), '', new Map());
	const after = flattened(JSON.parse(now), '', new Map());
	const at = [...new Set([...before.keys(), ...after.keys()])].filter((key) => before.get(key) !== after.get(key));
	return at.slice(0, 20).map((key) => `  ${key}: ${before.get(key) ?? '(none)'} is now ${after.get(key) ?? '(none)'}`)
		.join('\n');
}

/**
 * Where a step's time goes: each time the release's stage or what it is doing
 * changes, or the change starts or stops building, with the seconds since the
 * step began. Stopped, it answers them, one to a line.
 */
function timeline(request: APIRequestContext, began: number): { stop: () => Promise<string> } {
	const lines: string[] = [];
	let last = '';
	let stopped = false;
	const look = async () => {
		while (!stopped) {
			try {
				const release = await (await request.get(`${ASSISTANT}/api/release`, { timeout: 10_000 })).json() as
					{ stage?: string; outcome?: string; status?: string; doing?: string };
				const change = (await projects(request)).change as { stage?: string; building?: boolean } | null;
				const now = [`release ${release.stage ?? '-'} ${release.outcome ?? '-'}`, release.status ? `(${release.status})` : '',
					release.doing ? `doing "${release.doing}"` : '', `change ${change?.stage ?? '-'}`, change?.building ? 'building' : '']
					.filter((part) => part.length > 0).join(' ');
				if (now !== last) {
					lines.push(`    ${String(Math.round((Date.now() - began) / 1000)).padStart(4)}s ${now}`);
					last = now;
				}
			} catch {
				// Read again in a moment, as OfficeAssistant may be starting again
			}
			await new Promise((resolve) => setTimeout(resolve, 2_000));
		}
	};
	const looking = look();
	return {
		stop: async () => {
			stopped = true;
			await looking;
			return lines.length > 0 ? '\n' + lines.join('\n') : '';
		}
	};
}

/** The mock's last turns, each with the rule that answered and the start of what it was asked. */
async function lastTurns(request: APIRequestContext): Promise<string> {
	try {
		const turns: { rule: string; text: string; session: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		return turns.slice(-8).map((turn) => `  ${turn.rule} in ${turn.session}: ${turn.text.replace(/\s+/g, ' ').slice(0, 160)}`)
			.join('\n');
	} catch (error) {
		return `  (not read: ${String(error).split('\n')[0]})`;
	}
}

/**
 * Reaches a stage: carries on from the stage reached in this run when it is on
 * the way and unchanged, or else wipes the environment and starts from the root.
 */
async function reach(name: string, browser: Browser, request: APIRequestContext) {
	const path = pathTo(name);
	const reached = reachedState();
	let start = 0;
	const now = reached ? await capture(request) : null;
	if (reached && path.includes(reached.stage) && now === reached.capture) {
		start = path.indexOf(reached.stage) + 1;
		console.log(`Stage ${name}: carrying on from ${reached.stage}`);
	} else {
		if (reached && now !== null && path.includes(reached.stage)) {
			console.log(`Stage ${name}: ${reached.stage} changed, so starting again\n${differences(reached.capture, now)}`);
		}
		// The furthest stage on the way saved in this run, restored in place of
		// its steps
		const restorable = SAVES ? [...path].reverse().find((stage) => isSaved(stage)) : undefined;
		if (restorable) {
			console.log(`Stage ${name}: restoring ${restorable}`);
			writeFileSync(stateFile(), 'null');
			await restore(restorable, request);
			await control(request, '/rules', { rules: RULES });
			start = path.indexOf(restorable) + 1;
			if (start === path.length) {
				writeFileSync(stateFile(), JSON.stringify({ stage: restorable, capture: await quietCapture(request) }));
				return;
			}
		} else {
			console.log(`Stage ${name}: wiping the environment`);
			await wipe(request);
		}
	}
	const context = await browser.newContext({ permissions: ['microphone'] });
	context.setDefaultTimeout(300_000); // as the build project's actionTimeout
	const page = await context.newPage();
	await watchStatuses(page, `reaching stage ${name}`);
	try {
		// A stage restored or carried on from leaves no page open, as its steps
		// would have, so the next step finds OfficeAssistant open
		if (start > 0) {
			await page.goto(ASSISTANT);
			await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible({ timeout: 180_000 });
		}
		for (const stage of path.slice(start)) {
			for (const step of STAGES[stage].steps) {
				const began = Date.now();
				console.log(`Stage ${name}: ${stage}, ${step.name}`);
				const timings = timeline(request, began);
				try {
					await step.run({ page, request });
				} catch (error) {
					// So the step failing is named, as the earlier stage is fixed first, with
					// what the mock was last asked, and which of its rules answered
					(error as Error).message = `Reaching stage ${name}, the step "${step.name}" of stage ${stage} failed:\n`
						+ (error as Error).message + '\n\nThe mock\'s last turns:\n' + await lastTurns(request)
						+ '\n\nWhere its time went:' + await timings.stop();
					throw error;
				}
				console.log(`Stage ${name}: ${stage}, ${step.name}, took ${Math.round((Date.now() - began) / 1000)} seconds`
					+ await timings.stop());
			}
			await noMockFailures(request);
			const captured = await quietCapture(request);
			if (SAVES && !isSaved(stage)) {
				await save(stage, request);
			}
			writeFileSync(stateFile(), JSON.stringify({ stage, capture: captured }));
		}
	} finally {
		await context.close();
	}
}

/**
 * A stage's tests. Before each, the stage is reached, unless the environment
 * is just as it was when it was reached. Each test is given time for that on
 * top of its own.
 */
export function stage(name: string, tests: () => void) {
	test.describe(`stage ${name}`, () => {
		test.beforeEach(async ({ browser, page, request }, testInfo) => {
			const reached = reachedState();
			if (!reached || reached.stage !== name || (await capture(request)) !== reached.capture) {
				testInfo.setTimeout(testInfo.timeout + 4 * 3_600_000);
				const began = Date.now();
				await reach(name, browser, request);
				// The test's own time starts once the stage is reached
				testInfo.setTimeout(testInfo.timeout + (Date.now() - began) - 4 * 3_600_000);
			}
			// What the test shows the person, for the coverage of the statuses
			await watchStatuses(page, runningTest());
			// The mock's rules as every test starts, and signed in
			await control(request, '/rules', { rules: RULES });
			await control(request, '/ready', { ready: true });
		});
		test.afterEach(async ({ request }) => {
			await noMockFailures(request);
		});
		tests();
	});
}
