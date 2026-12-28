// What the stages of the build test share: the addresses, the mock's rules,
// the application's files the mock writes, and the helpers that drive
// OfficeAssistant's page and read what it did. The stages, and how each is
// reached, are in stages.ts.
//
// run.sh builds the images, and each stage's setup starts OfficeAssistant and
// the mock AI with the native program, through environment.sh. The mock is
// told what to answer, which files to write and which of OfficeBuild's MCP
// tools to call. OfficeBuild really builds and tests the application, inside
// OfficeAssistant's container, which runs it on AWS Emulator, in a window of
// its own.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { userInfo } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ASSISTANT = process.env.OFFICEASSISTANT_URL ?? 'http://127.0.0.1:17878';
export const CONTROL = process.env.OFFICEAI_MOCK_CONTROL_URL ?? 'http://127.0.0.1:14502';
export const AWS_CONTROL = process.env.OFFICEASSISTANT_AWS_CONTROL_URL ?? 'http://127.0.0.1:17880';
export const DEV = process.env.OFFICEASSISTANT_DEV;

/** The first project, seeded from the template with its default name. */
export const PROJECT = 'my-application';

/** The name the person gives the first project, when asked. */
export const NAMED = 'welcome-shop';

/** The questions OfficeAssistant is given, as run.sh mounts them. */
export const QUESTIONS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'questions.json'), 'utf8'));

/** The container OfficeAssistant runs in, as the configuration names it. */
export const CONTAINER = 'officeassistant-e2e';
export const PIPELINE = 'officeassistant-pipeline-e2e';

/** A change's identifier: when it started. */
export const CHANGE_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/;

/** The person's login, as OfficeBootstrap gives it, made safe for an email. */
export const LOGIN = userInfo().username.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '');

/** Runs Git in a project, ignoring this computer's own Git settings, giving its lines. */
export function git(folder: string, ...args: string[]): string[] {
	const output = execFileSync('git', ['-c', 'safe.directory=*', ...args], {
		cwd: folder,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
	});
	return output.split('\n').filter((line) => line.length > 0);
}

export const here = dirname(fileURLToPath(import.meta.url));
export const applicationFolder = join(here, 'application');

/** Every file of the application, as the mock writes them. */
export function applicationFiles(): { path: string; content: string }[] {
	return filesOf(applicationFolder);
}

/** Every file in a folder, as the mock writes them, by their path in it. */
export function filesOf(applicationFolder: string): { path: string; content: string }[] {
	const files: { path: string; content: string }[] = [];
	const walk = (folder: string) => {
		for (const name of readdirSync(folder)) {
			const path = join(folder, name);
			if (statSync(path).isDirectory()) {
				walk(path);
			} else {
				files.push({ path: relative(applicationFolder, path).replaceAll('\\', '/'), content: readFileSync(path, 'utf8') });
			}
		}
	};
	walk(applicationFolder);
	return files;
}

export const GREETING = 'app/src/main/java/app/GreetingApi.java';
export const GREETING_DATA = 'tests/data/greeting.json';

export function fileOf(path: string): string {
	return readFileSync(join(applicationFolder, path), 'utf8');
}

export const WELCOME = 'Welcome to the shop';
export const GOOD_MORNING = 'Good morning, welcome to the shop';
export const GOOD_MORNING_GREETING = fileOf(GREETING).replace(`"${WELCOME}"`, `"${GOOD_MORNING}"`);
export const GOOD_MORNING_DATA = fileOf(GREETING_DATA).replace(WELCOME, GOOD_MORNING);

/** What the person tried, by kind and prompt, as the AI asks OfficeBuild's usage tool. */
export const USAGE_QUERY = 'filter ispresent(usage) | stats count(*) by usage, prompt';

/** Asked to build with the tests, which never run while prototyping, so each change is quick to try. */
export const BUILD_WITH_TESTS = [{ name: 'build', arguments: { tests: true } }];

/** The seeded user the AI signs in as, to show the person, with a password only for trying it. */
export const SEEDED = { username: 'alice', password: 'try-it-locally' };

/**
 * The window's tools, through OfficeBuild's MCP server, naming each element by its role and name.
 * It first waits for the form, as the page shows it only once the application says no one is
 * signed in, and the window's tools act at once, never waiting for an element.
 */
export const SIGN_IN_IN_THE_WINDOW = [
	{ name: 'window.browser_wait_for', arguments: { text: 'User name' } },
	{ name: 'window.browser_type', arguments: { element: 'User name', target: 'role=textbox[name="User name"]', text: SEEDED.username } },
	{ name: 'window.browser_type', arguments: { element: 'Password', target: 'role=textbox[name="Password"]', text: SEEDED.password } },
	{ name: 'window.browser_click', arguments: { element: 'Sign in', target: 'role=button[name="Sign in"]' } },
	{ name: 'window.browser_wait_for', arguments: { text: `Signed in as ${SEEDED.username}` } },
	{ name: 'window.browser_snapshot', arguments: {} }
];

/** The first question, which the AI asks as OfficeAssistant opens the conversation. */
export const FIRST_QUESTION = 'What does your business do?';

/** The AI guiding the person at the Free plan's pause, by itself. */
export const GUIDE = 'Your AWS account needs moving to the Paid plan. Sign in to the AWS window with the email address you made it with.';

/** The AI's advice, when the person asks where to upgrade. */
export const ADVICE = 'Press Upgrade plan, at the top of Billing and Cost Management.';

/** The AI's look into a failed deploy, finding something in AWS for the person to change. */
export const LOOKED_INTO = 'Your account stopped the deploy. In the web window, allow it, then press Try again.';

/** What the AI says, guiding the person to choose where their application is found. */
export const DOMAIN_GUIDE = 'The address AWS gives costs nothing, and you can change it later. Press Keep the address AWS gives.';

export const RULES = [
	{
		// Going live paused for the Free plan, so the AI guides the person by itself
		name: 'guide',
		match: "on AWS's Free plan, so the application can not go live yet",
		reply: GUIDE
	},
	{
		// The person asks with Get Advice, in the same conversation
		name: 'advice',
		match: 'They ask:\nWhere is the upgrade button?',
		reply: ADVICE
	},
	{
		// A deploy failed, so the AI looks into it, and finds it is in AWS
		name: 'look into',
		match: "The release pipeline's run in the person's AWS account failed",
		reply: LOOKED_INTO,
		writeFiles: [{ path: '.release/going-live.json', content: JSON.stringify({ reason: 'in_aws' }) }]
	},
	{
		// A push failed, such as AWS Emulator refusing the first push just after
		// the release pipeline was made, so tried again
		name: 'push looked into',
		match: 'Keeping the code in the person\'s AWS account, in CodeCommit, failed',
		reply: 'That looks like a hiccup, so trying again.',
		writeFiles: [{ path: '.release/going-live.json', content: JSON.stringify({ reason: 'hiccup' }) }]
	},
	{
		// OfficeAssistant opens the conversation while the questions are worked through
		name: 'domain',
		match: 'for them to choose where their application is found',
		reply: DOMAIN_GUIDE
	},
	{
		name: 'opening',
		match: 'Ask me your first question.',
		mode: 'exact',
		reply: FIRST_QUESTION
	},
	{
		// OfficeAssistant starts the first build once the requirements are written,
		// long enough after that the template is tried first
		name: 'make',
		match: 'Build what the requirements ask for.',
		mode: 'exact',
		delaySeconds: 90,
		reply: 'I made your welcome page, then built it. {mcp}',
		writeFiles: applicationFiles(),
		mcp: BUILD_WITH_TESTS
	},
	{
		name: 'change',
		match: 'say good morning',
		// The AI changes the greeting but not the tests' data, which no test finds
		// while prototyping, as the tests run only at the release
		reply: 'I changed the welcome. {mcp}',
		writeFiles: [{ path: GREETING, content: GOOD_MORNING_GREETING }],
		mcp: [{ name: 'build', arguments: {} }]
	},
	{
		name: 'colour',
		match: 'what colour',
		question: { text: 'Which colour would you like for the page?', options: ['Blue', 'Green'] },
		reply: 'I will make the page {answer}.'
	},
	{
		// The person says something is wrong, so the AI looks at the window first
		name: 'fix',
		match: 'fix it',
		reply: 'I looked at your page and fixed it. {mcp}',
		writeFiles: [{ path: GREETING_DATA, content: GOOD_MORNING_DATA }],
		// Then runs it, and looks at it again, its window opening as it runs
		mcp: [{ name: 'window.browser_snapshot', arguments: {} }, ...BUILD_WITH_TESTS, { name: 'run', arguments: {} },
			{ name: 'window.browser_wait_for', arguments: { text: GOOD_MORNING } },
			{ name: 'window.browser_snapshot', arguments: {} }]
	},
	{
		// Sign in from the catalogue: the base, and the password as its way of
		// signing in, with a sign in page and a seeded user
		name: 'signin',
		match: 'let people sign in',
		reply: 'I added sign in. {mcp}',
		writeFiles: filesOf(join(here, 'signin')),
		mcp: [{ name: 'list_components', arguments: {} }, { name: 'add_component', arguments: { name: 'cognito' } },
			{ name: 'add_component', arguments: { name: 'password' } },
			{ name: 'add_component', arguments: { name: 'key-value-store' } }, { name: 'build', arguments: {} }]
	},
	{
		// In the window the person sees, so nothing is changed or built
		name: 'show',
		match: 'show me signed in',
		reply: 'I signed you in as alice. {mcp}',
		mcp: SIGN_IN_IN_THE_WINDOW
	},
	{
		name: 'usage',
		match: 'what did i try',
		reply: '{mcp}',
		mcp: [{ name: 'usage', arguments: { query: USAGE_QUERY } }]
	}
];

/** The requirements the AI writes once every question of a set is answered: a new project's, or a change's. */
export function requirements(set = 'project'): string {
	const answers = QUESTIONS.sets[set].questions.map((question: { id: string; text: string }) => ({
		id: question.id,
		question: question.text,
		answer: question.id === 'name' ? 'Welcome Shop' : `The person's answer to ${question.id}.`
	}));
	const summary = set === 'project' ? 'A page that welcomes the shop\'s customers.' : 'Kinder words when the shop can not be reached.';
	return JSON.stringify({ version: 1, set, summary, answers }, null, 2);
}

/** A test the AI writes for the change, failing without it, as the tests stage needs. */
export const WELCOME_TEST = {
	path: 'tests/api/welcome.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('the shop greets its customers good morning', async ({ request }) => {
  const response = await request.get('/api/greeting');
  expect(response.status()).toBe(200);
  expect((await response.json()).message).toBe('${GOOD_MORNING}');
});
`
};

/** A test repeating an attack, so what the security stage fixed stays fixed. */
export const SECURITY_TEST = {
	path: 'tests/api/signed-out.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('no one is said to be signed in to a person signed out', async ({ request }) => {
  const response = await request.get('/api/auth/me');
  expect(response.status()).toBe(401);
});
`
};

/** A test that passes without the change, so tests nothing of it. */
export const UNCHANGED_TEST = {
	path: 'tests/web/missing.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('a missing page still says so', async ({ page }) => {
  await page.goto('/missing');
  await expect(page.getByText('This page does not exist.')).toBeVisible();
});
`
};

/** The page saying the shop can not be reached, in kinder words, changing only how it looks. */
export const SIGN_IN_PAGE = 'web/src/routes/index.tsx';
export const UNREACHED = 'The application could not be reached. Please try again.';
export const KINDER = 'Sorry, the shop can not be reached just now. Please try again soon.';

/** The key value store's seed data, live with sign in, so the shape of what is kept there is released. */
export const STORE = 'seed/store/data.json';
export const STORE_LIVE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'signin', STORE), 'utf8');
/** A field added by a later change, which keeps what is live. */
export const STORE_ADDED = JSON.stringify({ shop: { name: 'Welcome Shop', unreached: KINDER } }, null, 2) + '\n';
/** The shop's name renamed, so what is already kept would no longer be read. */
export const STORE_RENAMED = JSON.stringify({ shop: { title: 'Welcome Shop', unreached: KINDER } }, null, 2) + '\n';


/** The heading of the shop's page, fixed in final review: one line, so within the limit of fixes. */
export const HEADING = '<h1>Your application</h1>';
export const SHOP_HEADING = '<h1>Welcome to the shop</h1>';
export const HOME_TEST = 'tests/web/home.spec.ts';
export const HEADING_TESTED = "{ name: 'Your application' }";
export const SHOP_HEADING_TESTED = "{ name: 'Welcome to the shop' }";

/** Opening hours added in final review: more lines than the end to end configuration's limit of 10. */
export const OPENING_HOURS = {
	path: 'web/src/opening-hours.ts',
	content: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Holidays', 'Easter',
		'Christmas', 'New Year', 'Boxing Day']
		.map((day, index) => `export const HOURS_${index} = '${day}: 9am to 5pm';`).join('\n') + '\n'
};

/** What final review says, as the release is ready. */
export const READY = 'Final review: try your change, ask for a fix, or press Looks good, release.';

/** What the person is told to do in final review, in the conversation as any answer is. */
export const FINAL_REVIEW = 'Your change is made again cleanly, and is open in its window. Try it a last time. '
	+ 'If something is not right, say what to change, and it is fixed and checked. '
	+ 'When it looks good, press Looks good, release. It then has its security check, and goes live.';
export const FIX_CHECKED = 'Your fix passed its checks, and is open in its window. Try it again. '
	+ 'Ask for another fix, or press Looks good, release when it looks good.';

/** The endpoints of the application, from its officefloor/rest files, each attacked signed out and as alice. */
export const ENDPOINTS = [
	{ endpoint: 'GET /api/greeting', method: 'GET', path: '/api/greeting' },
	{ endpoint: 'POST /api/alive', method: 'POST', path: '/api/alive', body: '{"events":[]}' }
];

/**
 * The security stage's attack: each endpoint signed out and as the seed user,
 * the sign in itself with a wrong password, and the pages through the window.
 */
export function attackRule(id: string, findings: unknown[], files: Written[], endpoints = ENDPOINTS,
	as = ['signed_out', SEEDED.username]) {
	const json = { 'Content-Type': 'application/json' };
	const mcp = [
		{ name: 'window.browser_snapshot', arguments: {} },
		...endpoints.flatMap((attacked) => as.map((who) => ({
			name: 'request',
			arguments: { method: attacked.method, path: attacked.path, as: who, ...(attacked.body ? { headers: json, body: attacked.body } : {}) }
		}))),
		{ name: 'request', arguments: { method: 'POST', path: '/api/auth/login', as: 'signed_out', headers: json,
			body: JSON.stringify({ username: SEEDED.username, password: 'not-the-password' }) } }
	];
	const attacks = endpoints.flatMap((attacked) => as.map((who) => ({
		endpoint: attacked.endpoint, as: who, tried: `Sent ${attacked.endpoint} as ${who}`, outcome: 'allowed'
	})));
	return {
		name: 'security',
		match: 'the security stage',
		reply: 'I attacked your application. {mcp}',
		writeFiles: [...files, { path: `changes/${id}/security.json`, content: JSON.stringify({ version: 1, attacks, findings }, null, 2) }],
		mcp
	};
}

/**
 * The change made again cleanly, from what the prototype changed since it left
 * main: each file as the prototype left it, but its tests, seed data and history,
 * which the release keeps as they are.
 */
export function madeAgain(project: string, id: string): { path: string; content: string }[] {
	const folder = join(DEV as string, project);
	const base = git(folder, 'merge-base', 'main', `change/${id}`)[0];
	return git(folder, 'diff', '--name-only', '--no-renames', '--diff-filter=AM', base, `change/${id}`, '--', '.', ':!changes', ':!tests', ':!seed')
		.map((path) => ({ path, content: execFileSync('git', ['-c', 'safe.directory=*', 'show', `change/${id}:${path}`],
			{ cwd: folder, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }) }));
}

/** The release's summary, written as the change is made again cleanly. */
export function releaseSummary(id: string, summary: string) {
	return { path: `changes/${id}/release.json`, content: JSON.stringify({ version: 1, summary }, null, 2) };
}

/** The release's state, as the page is told it. */
export async function releaseState(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/release`)).json();
}

/** Waits for the next run, such as checking a fix in final review, to end, giving how it ended. */
export async function nextRunEnded(request: APIRequestContext, before: number) {
	await expect.poll(async () => {
		const state = await releaseState(request);
		return state.run > before && /^(ready|live|went_back|cancelled)$/.test(state.outcome);
	}, { timeout: 1_200_000, intervals: [2_000] }).toBe(true);
	return releaseState(request);
}

/**
 * Waits for the answer to a fix in final review. The box to answer in may
 * stay shut after it, while the fix is checked.
 */
export async function answeredThenChecked(page: Page, request: APIRequestContext, text: RegExp) {
	await expect(page.locator('.ai-answer').filter({ hasText: text })).toHaveCount(1, { timeout: 600_000 });
	await noMockFailures(request);
}

/** Final review's figures, as the page is told them. */
export async function reviewOf(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/release/review`)).json();
}

/** Waits for the release run to end, as the page shows, giving how it ended. */
export async function releaseEnded(request: APIRequestContext) {
	await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 1_200_000, intervals: [2_000] })
		.toMatch(/^(ready|live|went_back|cancelled)$/);
	return releaseState(request);
}

/**
 * The stand in for AWS's sign in: whether the person signed in, how often its
 * page was opened, the account plan, and how often it was asked.
 */
export async function awsSignIn(request: APIRequestContext): Promise<{
	signedIn: boolean; opened: number; sessions: number; accountPlan: string; planAsked: number;
	rootSessions: number; revoked: number; cookieSent: boolean[];
}> {
	return (await request.get(`${AWS_CONTROL}/control`)).json();
}

/** The person's administrator of their AWS account, made from a root sign in, typed by the person. */
export const AWS_ADMINISTRATOR = { username: 'shopkeeper', password: 'Keep-the-Account-Safe-1' };

/** Where the stand in pipeline serves the live application, as deployed, as AWS Emulator has no hosting. */
export const LIVE_ADDRESS = 'http://localhost:18080';

/** The first administrator of the live application, typed by the person, never seen by the AI. */
export const ADMINISTRATOR = { username: 'owner', password: 'look-after-the-shop' };

/**
 * What the page says once live. AWS Emulator, standing in for AWS, has no
 * hosting, so the application is given no address.
 */
export const LIVE = 'Your change is live, for everyone to use.';

/** The projects, as the page is told them. */
export async function projects(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/projects`)).json();
}

/** Runs a command in OfficeAssistant's container, giving what it wrote. */
export function inContainer(...command: string[]): string {
	return execFileSync('docker', ['exec', CONTAINER, ...command], { encoding: 'utf8' });
}

/** Reads a file the person gave, byte for byte, as OfficeAssistant kept it. */
function exampleKept(project: string, name: string): Buffer {
	return Buffer.from(inContainer('base64', '--wrap=0', `/work/${basename(project)}/.examples/${name}`), 'base64');
}

/**
 * Controls the stand in for CodePipeline, reached inside OfficeAssistant's
 * container, answering what it says, if anything.
 */
export function pipelineControl(path: string, body?: object): string {
	return inContainer('curl', '--silent', '--fail', ...(body ? ['--request', 'POST', '--data', JSON.stringify(body)]
		: ['branches', 'signin', 'armed', 'held', 'runs-read'].includes(path) ? [] : ['--request', 'POST']), `http://127.0.0.1:17881/control/${path}`);
}

/** The branches kept in the person's AWS account, by name, with their commit. */
export function keptBranches(): Record<string, string> {
	return JSON.parse(pipelineControl('branches'));
}

/**
 * Signs in from the list of seed users in the application's window, as the
 * person would, then signs out again. Run in OfficeAssistant's container,
 * where the window's browser is.
 */
export function signInFromList(user: string): { offered: string[]; username: string; password: string; signedIn: boolean } {
	execFileSync('docker', ['cp', join(here, 'window-signin.cjs'), `${CONTAINER}:/tmp/window-signin.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-signin.cjs', user));
}

/** Whether the application's window is shown on the display the person sees. */
export function windowShown(): boolean {
	const tree = inContainer('sh', '-c', 'DISPLAY=:100 xwininfo -root -tree');
	return [...tree.matchAll(/"OfficeAssistantApplication"\)\s+(\d+)x(\d+)/g)]
		.some((shown) => Number(shown[1]) > 50 && Number(shown[2]) > 50);
}

/**
 * Whether the window's browser has the application's page open, as the AI
 * works the window through it. The window shows before its page loads.
 */
export function pageOpen(): boolean {
	try {
		const pages: { type: string; url: string; title: string }[] =
			JSON.parse(inContainer('curl', '--silent', 'http://127.0.0.1:9222/json/list'));
		return pages.some((open) => open.type === 'page' && open.url.startsWith('https://localhost:8443')
			&& open.title === 'Application');
	} catch {
		return false;
	}
}

/** The title of the page the window shows, or null when none is. */
export function windowPage(): string | null {
	try {
		const pages: { type: string; title: string }[] =
			JSON.parse(inContainer('curl', '--silent', 'http://127.0.0.1:9222/json/list'));
		return pages.find((open) => open.type === 'page')?.title ?? null;
	} catch {
		return null;
	}
}

/** The application's state, as the page is told it. */
export async function application(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/application`)).json();
}

/**
 * Waits for the application to run once the AI has answered, then checks it
 * answers inside the container with the greeting, and its window is open.
 */
export async function tried(page: Page, request: APIRequestContext, greeting: string) {
	await expect(page.getByText('Your application is open in its own window.')).toBeVisible({ timeout: 600_000 });
	// Waited for, as the page may still show it open from before it started again
	await expect.poll(() => application(request), { timeout: 120_000 }).toEqual({ state: 'running', reason: null });
	expect(JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/greeting')))
		.toEqual({ message: greeting });
	await expect.poll(windowShown, { timeout: 30_000 }).toBe(true);
	await expect.poll(pageOpen, { timeout: 30_000 }).toBe(true);
}

/** The usage lines kept of a prompt, in the project's history. */
export function usageLines(project: string, change: string, prompt: string): { usage: string; change: string; prompt: string }[] {
	const file = join(DEV as string, project, 'changes', change, `${prompt}.usage.jsonl`);
	return existsSync(file)
		? readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0).map((line) => JSON.parse(line))
		: [];
}

/**
 * Sends a prompt while trying the application, which the AI builds, so it is
 * stopped and its window closed. Until then it keeps running, as the person
 * left it.
 */
export async function sendWhileTrying(page: Page, request: APIRequestContext, text: string) {
	await send(page, text);
	await expect.poll(async () => (await application(request)).state, { timeout: 60_000 }).not.toBe('running');
	await expect.poll(windowShown, { timeout: 10_000 }).toBe(false);
}

/**
 * Sends a prompt changing nothing, so the application keeps running, and its
 * window stays open, through the AI's turn and after it.
 */
export async function sendLeavingRunning(page: Page, request: APIRequestContext, text: string, said = text) {
	await send(page, text, said);
	expect(await application(request)).toEqual({ state: 'running', reason: null });
	expect(windowShown()).toBe(true);
}

export async function control(request: APIRequestContext, path: string, data?: unknown) {
	const response = await request.post(`${CONTROL}${path}`, { data });
	expect(response.ok(), `${path} answered ${response.status()}`).toBe(true);
}

/**
 * Notes from now on whether the page shows OfficeAssistant is working, and
 * whether the prompt can not be used, however briefly. The mock can answer
 * between two looks at the page, so looking for them after could miss them.
 */
async function noteWorking(page: Page) {
	await page.evaluate(() => {
		const noted = { working: false, disabled: false };
		const look = () => {
			noted.working ||= !!document.querySelector('[role="progressbar"][aria-label="Office Assistant is working"]')
				?.checkVisibility();
			noted.disabled ||= !!document.querySelector('.prompt-input:disabled')?.checkVisibility();
		};
		new MutationObserver(look).observe(document.body, { subtree: true, childList: true, attributes: true });
		(window as unknown as { noted: typeof noted }).noted = noted;
	});
}

/** Sends a prompt, confirming the page showed it was working until the answer came. */
export async function send(page: Page, text: string, said = text) {
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	await prompt.fill(text);
	await noteWorking(page);
	await page.getByRole('button', { name: 'Send' }).click();

	// Shown as said, on the person's side, and the box empties, as a message
	// does. It can not be used while OfficeAssistant works.
	await expect(page.locator('.person-said').last()).toHaveText(said);
	await expect(prompt).toHaveValue('');
	await expect.poll(() => page.evaluate(() => (window as unknown as { noted: unknown }).noted),
		{ message: 'The page shows it is working, and the prompt can not be used' })
		.toEqual({ working: true, disabled: true });
}

/** Fails at once with what the mock AI could not do, such as call OfficeBuild. */
export async function noMockFailures(request: APIRequestContext) {
	const response = await request.get(`${CONTROL}/failures`);
	expect(response.ok(), `/failures answered ${response.status()}`).toBe(true);
	const { failures } = await response.json();
	expect(failures, 'The mock AI failed').toEqual([]);
}

/**
 * Waits for the answer, after which the box is cleared for the next prompt.
 * It waits for any answer, then checks it, so a wrong answer fails at once.
 */
export async function answered(page: Page, request: APIRequestContext, text: string | RegExp) {
	// Building downloads what the application needs the first time
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	const end = Date.now() + 600_000;
	while (!(await prompt.isEnabled())) {
		await noMockFailures(request);
		expect(Date.now() < end, 'Office Assistant did not answer').toBe(true);
		await page.waitForTimeout(1_000);
	}
	await noMockFailures(request);
	await expect(page.locator('.ai-answer').last()).toHaveText(text);
	await expect(prompt).toHaveValue('');
	await expect(page.getByRole('progressbar', { name: 'Office Assistant is working' })).toBeHidden();
}

/** The live database, standing in for the application's DSQL cluster in AWS, as run.sh starts it. */
export const DATABASE = 'officeassistant-database-e2e';

/** Runs SQL on the live database, giving each row, its columns split by |. */
export function liveDatabase(sql: string): string[] {
	return execFileSync('docker', ['exec', DATABASE, 'psql', '--port', '5690', '--username', 'admin', '--dbname', 'postgres',
		'--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', '--command', sql], { encoding: 'utf8' })
		.split('\n').filter((line) => line.length > 0);
}

/** The migrations applied to the live database, in order, leaving out any that failed. */
export function liveMigrations(): string[] {
	return liveDatabase('SELECT script FROM flyway_schema_history WHERE success AND version IS NOT NULL ORDER BY installed_rank');
}

/** The columns of the live database's products. */
export function liveColumns(): string[] {
	return liveDatabase("SELECT column_name FROM information_schema.columns WHERE table_name = 'product' ORDER BY column_name");
}

/** Flyway's checksum of a migration: a CRC32 of its lines, without their line breaks. */
export function flywayChecksum(content: string): number {
	const table = Array.from({ length: 256 }, (_, n) => {
		let c = n;
		for (let k = 0; k < 8; k++) {
			c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
		}
		return c >>> 0;
	});
	let crc = 0xffffffff;
	for (const byte of Buffer.from(content.replace(/^﻿/, '').split(/\r\n|\n|\r/).join(''), 'utf8')) {
		crc = (table[(crc ^ byte) & 0xff] ^ (crc >>> 8)) >>> 0;
	}
	return (crc ^ 0xffffffff) | 0;
}

/** The migrations applied to the live database, as live.json on main keeps them for prototyping. */
export function keptLive(): { version: string; script: string; checksum: number }[] {
	return JSON.parse(onMain('live.json') ?? '{}').applied;
}

/** The database, an entity of the shop's products, its first migration, and its seed data. */
export const DATABASE_FILES = filesOf(join(here, 'database'));
export const MIGRATIONS = 'app/src/main/resources/db/migration';
export const PRODUCT = 'app/src/main/java/app/Product.java';
export const PRODUCT_SEED = 'seed/database/1-products.sql';
export const V1 = `${MIGRATIONS}/V1__create_product.sql`;
export const V1_CONTENT = readFileSync(join(here, 'database', V1), 'utf8');

/** A price added in a migration of its own, read as none for a product kept before. */
export const V2 = {
	path: `${MIGRATIONS}/V2__add_product_price.sql`,
	content: '-- What each product costs, added after the first release, allowing nulls and with no default\n'
		+ 'ALTER TABLE product ADD COLUMN price NUMERIC(10, 2);\n'
};
/** The product with its price, no longer mapping its note, which is kept in the table for the code that is live. */
export const PRODUCT_PRICED = {
	path: PRODUCT,
	content: readFileSync(join(here, 'database', PRODUCT), 'utf8')
		.replace('import java.util.UUID;', 'import java.math.BigDecimal;\nimport java.util.UUID;')
		.replace('\tprivate String note;\n', '\t// Added after the first release, so a product kept before has none\n\tprivate BigDecimal price;\n')
		.replace('\tpublic String getNote() {\n\t\treturn this.note;\n\t}\n', '\tpublic BigDecimal getPrice() {\n\t\treturn this.price;\n\t}\n')
};
/** The seed data with a price, keeping a product without one, so its default is tried. */
export const SEED_PRICED = {
	path: PRODUCT_SEED,
	content: readFileSync(join(here, 'database', PRODUCT_SEED), 'utf8')
		.replace("(id, name) VALUES ('00000000-0000-0000-0000-000000000002', 'Bread')",
			"(id, name, price) VALUES ('00000000-0000-0000-0000-000000000002', 'Bread', 4.50)")
};
/** The first migration, changed once live, which the database can never follow. */
export const V1_CHANGED = { path: V1, content: V1_CONTENT.replace('note VARCHAR(255)', 'note VARCHAR(255),\n\tprice NUMERIC(10, 2)') };
/** The note removed, which waits for a release whose code no longer maps it. */
export const V3 = {
	path: `${MIGRATIONS}/V3__remove_product_note.sql`,
	content: '-- The note is no longer kept, as the code that is live no longer maps it\nALTER TABLE product DROP COLUMN note;\n'
};
/** The note's migration edited, once the live database has applied it, which it can never follow. */
export const V3_EDITED = { path: V3.path, content: V3.content.replace('DROP COLUMN note;', 'DROP COLUMN IF EXISTS note;') };
/** The seed data once the note is gone. */
export const SEED_NO_NOTE = {
	path: PRODUCT_SEED,
	content: SEED_PRICED.content.replace("(id, name, note) VALUES ('00000000-0000-0000-0000-000000000001', 'Cake', 'Baked each morning')",
		"(id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'Cake')")
};
/** The id of a product the shop already keeps in its live database, which a migration adding it again can not use. */
export const TAKEN_ID = '00000000-0000-0000-0000-000000000003';
export const GIFT_CARD_ID = '00000000-0000-0000-0000-000000000004';
/** A gift card added by a migration of data only. */
export function giftCard(file: string, id: string) {
	return {
		path: `${MIGRATIONS}/${file}`,
		content: `-- A gift card, sold from the new year\nINSERT INTO product (id, name, price) VALUES ('${id}', 'Gift card', 20.00);\n`
	};
}
/** A gift hamper, added by a migration of data only, whose deploy stops before the stacks. */
export const HAMPER = {
	path: `${MIGRATIONS}/V7__add_gift_hamper.sql`,
	script: 'V7__add_gift_hamper.sql',
	content: "-- A gift hamper, sold for the holidays\nINSERT INTO product (id, name, price) VALUES ('00000000-0000-0000-0000-000000000005', 'Gift hamper', 45.00);\n"
};
/** A migration another computer released first, applied to the live database. */
export const COLOUR = {
	path: `${MIGRATIONS}/V5__add_product_colour.sql`,
	script: 'V5__add_product_colour.sql',
	description: 'add product colour',
	content: '-- The colour of each product\nALTER TABLE product ADD COLUMN colour VARCHAR(255);\n'
};

/** The tests of each change, failing without it, as the tests stage needs. */
export function productsTest(names: string[]) {
	return {
		path: 'tests/api/products.spec.ts',
		content: `import { expect, test } from '../fixtures';

test('the shop lists its products', async ({ request }) => {
  const response = await request.get('/api/products');
  expect(response.status()).toBe(200);
  expect((await response.json()).map((product: { name: string }) => product.name)).toEqual(${JSON.stringify(names)});
});
`
	};
}
export const PRICES_TEST = {
	path: 'tests/api/prices.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('the shop says what bread costs', async ({ request }) => {
  const response = await request.get('/api/products');
  expect(response.status()).toBe(200);
  const bread = (await response.json()).find((product: { name: string }) => product.name === 'Bread');
  expect(bread.price).toBe(4.5);
});
`
};

/** The tests' own products, in the same folder as the seed data's, so a change to the seed data never breaks a test. */
export function testsProducts(seed: string) {
	return { path: 'tests/data/database/1-products.sql', content: seed };
}
export const SEED_FIRST = readFileSync(join(here, 'database', PRODUCT_SEED), 'utf8');

/** The endpoints once the shop lists its products, each attacked. */
export const PRODUCT_ENDPOINTS = [...ENDPOINTS, { endpoint: 'GET /api/products', method: 'GET', path: '/api/products' }];

/** The products' names, as the application run locally answers them. */
export function localProducts(): { name: string; price?: number }[] {
	return JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/products'));
}

/** The change made again cleanly, with files changed from the prototype's, and others left out. */
/** The files the person gives while prototyping, which they already use for their shop. */
export const PRICE_LIST = 'Price list.xlsx';
export const ORDER_FORM = 'Order form.pdf';
export const EXAMPLES = join(here, 'examples');
export const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** What the AI says each file holds, and how it changes the requirements, describing its shape only. */
export const SUMMARIES: Record<string, { holds: string; changes: string }> = {
	[PRICE_LIST]: { holds: 'A sheet named Prices, with a Product and a Price column, one row for each product.',
		changes: 'Each product shows its price, in the order of the sheet.' },
	[ORDER_FORM]: { holds: 'A one page form asking for a name, a product, how many, and the day to collect.',
		changes: 'An order asks for the same, in the same order.' }
};

/** A call of one of the example file tools, on OfficeAssistant's own MCP server. */
export function examples(name: string, args: Record<string, unknown> = {}) {
	return { name: `examples.${name}`, arguments: args, server: 'officeassistant' };
}

/** The AI looks at a file the person gave, as OfficeAssistant asks, then gives back its summary. */
export function lookedAt(name: string, reply: string, built: { path: string; content: string }[] = []) {
	return {
		name: `looked at ${name}`,
		match: `I gave you the file \`${name}\` for this change.`,
		reply,
		writeFiles: built,
		mcp: [examples('list'), examples('read', { name }), examples('summary', { name, ...SUMMARIES[name] }),
			...(built.length > 0 ? [{ name: 'build', arguments: {} }] : [])]
	};
}

/** What the AI says once it has built the price list from the person's sheet. */
export const PRICES_BUILT = `I looked at ${PRICE_LIST}. Your page now lists each product with its price, in the columns of your sheet.`;
/** What the AI says of the order form, which shows nothing to build yet. */
export const FORM_MATCHED = `I looked at ${ORDER_FORM}. Your shop takes no orders yet, so I kept it for when it does.`;

/** The price list, in the columns of the person's sheet, its prices from the shop's own products, never copied from it. */
export const PRICE_LIST_PAGE = {
	path: 'web/src/price-list.tsx',
	content: `import { useQuery } from '@tanstack/react-query';

// Each product with its price, in the columns of the shop's own price list
type Priced = { name: string; price?: number | null };

const productsQuery = {
  queryKey: ['products'],
  queryFn: async (): Promise<Priced[]> => {
    const response = await fetch('/api/products', { headers: { Accept: 'application/json' } });
    if (!response.ok) {
      throw new Error(\`/api/products answered \${response.status}\`);
    }
    return (await response.json()) as Priced[];
  }
};

export function PriceList() {
  const products = useQuery(productsQuery);
  if (!products.isSuccess) {
    return null;
  }
  return (
    <table aria-label="Prices">
      <thead>
        <tr>
          <th>Product</th>
          <th>Price</th>
        </tr>
      </thead>
      <tbody>
        {products.data.map((product) => (
          <tr key={product.name}>
            <td>{product.name}</td>
            <td>{typeof product.price === 'number' ? product.price.toFixed(2) : ''}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
`
};

/** The page as it is, showing the price list under its heading. */
export function withPriceList(): { path: string; content: string } {
	const page = inContainer('cat', `/work/${NAMED}/${SIGN_IN_PAGE}`);
	const listed = page.replace(/(import [^\n]* from '\.\.\/api';\n)/, "$1import { PriceList } from '../price-list';\n")
		// Under its heading, whatever it says, as only a branch of final review renames it
		.replace(/(<h1>[^<]*<\/h1>)/, '$1\n      <PriceList />');
	expect(listed, 'The page imports from the API, and has a heading').toContain('<PriceList />');
	expect(listed).toContain("import { PriceList } from '../price-list';");
	return { path: SIGN_IN_PAGE, content: listed };
}

/** Each row of the price list, as the application's window shows it. */
export function windowPrices(): string[][] {
	execFileSync('docker', ['cp', join(here, 'window-prices.cjs'), `${CONTAINER}:/tmp/window-prices.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-prices.cjs'));
}

/** The SHA 256 of a file's bytes. */
export function sha256(content: Buffer): string {
	return createHash('sha256').update(content).digest('hex');
}

/** What each call of the last turn of a rule gave as files, by their digest. */
export async function givenFiles(request: APIRequestContext, rule: string): Promise<unknown[][]> {
	const turns: { rule: string; mcp: { files?: unknown[] }[] }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((each) => each.rule === rule).at(-1)!.mcp.map((call) => call.files ?? []);
}

/** Commits holding a path, on any branch. */
export function commitsOf(folder: string, path: string): string[] {
	return git(folder, 'log', '--all', '--format=%H', '--', path);
}

/**
 * Gives the person's files to OfficeAssistant: the price list picked with Give
 * a file, then the order form dropped onto the page. Each asks the AI to look
 * at it, and its summary is kept in the change's requirements.
 */
export async function giveExamples(page: Page, request: APIRequestContext, id: string) {
	const named = join(DEV as string, NAMED);
	const priceList = readFileSync(join(EXAMPLES, PRICE_LIST));
	const orderForm = readFileSync(join(EXAMPLES, ORDER_FORM));
	const built = [PRICE_LIST_PAGE, withPriceList()];
	await control(request, '/rules', {
		rules: [lookedAt(PRICE_LIST, PRICES_BUILT, built), lookedAt(ORDER_FORM, FORM_MATCHED), ...RULES]
	});

	// Picked, then looked at by the AI, as a prompt of the change
	await expect(page.getByRole('button', { name: 'Give a file' })).toBeEnabled();
	await page.locator('input[type="file"]').setInputFiles(join(EXAMPLES, PRICE_LIST));
	await expect(page.locator('.person-said').last()).toHaveText(`I gave you the file ${PRICE_LIST}.`, { timeout: 30_000 });
	await answered(page, request, PRICES_BUILT);
	expect((await calls(request, `looked at ${PRICE_LIST}`)).map(([name, status, failed]) =>
		name === 'build' ? [name, failed] : [name, status, failed])).toEqual([
		['examples.list', 'listed', false], ['examples.read', 'given', false], ['examples.summary', 'summarised', false],
		['build', false]
	]);
	// Given whole, the same bytes as the person's file
	expect((await givenFiles(request, `looked at ${PRICE_LIST}`))[1]).toEqual([{
		type: 'resource', mimeType: XLSX, size: priceList.length, sha256: sha256(priceList),
		uri: 'officeassistant://examples/Price+list.xlsx'
	}]);
	await expect(page.locator('.example-file', { hasText: PRICE_LIST })).toBeVisible();
	await tried(page, request, GOOD_MORNING);
	// Built from the sheet's shape: its columns, with the shop's own products
	// and prices, never the sheet's, so Cake still has none
	expect(windowPrices()).toEqual([['Product', 'Price'], ['Bread', '4.50'], ['Cake', '']]);

	// Dropped onto the page
	const dropped = await page.evaluateHandle(({ name, data }) => {
		const transfer = new DataTransfer();
		transfer.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], name, { type: 'application/pdf' }));
		return transfer;
	}, { name: ORDER_FORM, data: orderForm.toString('base64') });
	const workspace = page.locator('section.workspace');
	await workspace.dispatchEvent('dragover', { dataTransfer: dropped });
	await expect(page.getByText('Drop your files to give them to Office Assistant.')).toBeVisible();
	await workspace.dispatchEvent('drop', { dataTransfer: dropped });
	await expect(page.locator('.person-said').last()).toHaveText(`I gave you the file ${ORDER_FORM}.`, { timeout: 30_000 });
	await answered(page, request, FORM_MATCHED);
	expect(await calls(request, `looked at ${ORDER_FORM}`)).toEqual([
		['examples.list', 'listed', false], ['examples.read', 'given', false], ['examples.summary', 'summarised', false]
	]);
	expect((await givenFiles(request, `looked at ${ORDER_FORM}`))[1]).toEqual([{
		type: 'resource', mimeType: 'application/pdf', size: orderForm.length, sha256: sha256(orderForm),
		uri: 'officeassistant://examples/Order+form.pdf'
	}]);
	await expect(page.locator('.example-file')).toHaveText([/^Order form\.pdf/, /^Price list\.xlsx/]);
	await tried(page, request, GOOD_MORNING);

	// Each summary committed with its prompt, in the change's requirements, and
	// the files kept only on this computer, never committed nor pushed
	const requirementsFile = `changes/${id}/requirements.json`;
	for (const [at, built] of [['HEAD', []], ['HEAD~1', [SIGN_IN_PAGE, PRICE_LIST_PAGE.path]]] as const) {
		const changed = git(named, 'show', '--name-only', '--format=', at);
		expect(changed).toContain(requirementsFile);
		expect(changed.filter((path) => !path.startsWith(`changes/${id}/`)).sort(),
			'Only the summary, the prompt, and what was built from the file').toEqual([...built].sort());
	}
	const by = { name: expect.any(String), login: LOGIN };
	expect(JSON.parse(readFileSync(join(named, requirementsFile), 'utf8')).files).toEqual([
		{ name: PRICE_LIST, kind: XLSX, size: priceList.length, by, summarised: expect.any(String), ...SUMMARIES[PRICE_LIST] },
		{ name: ORDER_FORM, kind: 'application/pdf', size: orderForm.length, by, summarised: expect.any(String),
			...SUMMARIES[ORDER_FORM] }
	]);
	// Read in the container, as only OfficeAssistant's own user may read them
	expect(exampleKept(named, PRICE_LIST)).toEqual(priceList);
	expect(exampleKept(named, ORDER_FORM)).toEqual(orderForm);
	expect(commitsOf(named, '.examples'), 'Never committed').toEqual([]);
	// Ignored, so nothing is left to commit but the usage of trying the change,
	// which is committed with the next prompt
	expect(git(named, 'status', '--porcelain').filter((line) => !/^\?\? changes\/[^/]+\/\d{4}\.usage\.jsonl$/.test(line)),
		'Ignored, so nothing is left to commit').toEqual([]);
	const head = git(named, 'rev-parse', 'HEAD')[0];
	await expect.poll(() => keptBranches()[`change/${id}`], { timeout: 60_000 }).toBe(head);
	expect(git(named, 'ls-tree', '-r', '--name-only', head).filter((path) => path.startsWith('.examples')),
		'Never pushed').toEqual([]);
}

/** A file the AI writes, or deletes. */
export type Written = { path: string; content: string } | { path: string; delete: true };

export function madeAgainWith(id: string, changed: Written[], left: string[] = []): Written[] {
	return [...madeAgain(NAMED, id).filter((file) => !left.includes(file.path) && !changed.some((each) => each.path === file.path)),
		...changed];
}

/** The rules of a release: its tests, the change made again cleanly, and the attack. */
export function releaseRules(id: string, tests: { path: string; content: string }[], cleaned: Written[],
	summary: string, more: object[] = [], cleanMcp: object[] = [], attackAs?: string[]) {
	return [
		{ name: 'tests', match: 'the tests stage', reply: 'I wrote a test of the change.', writeFiles: tests },
		{ name: 'clean', match: 'the clean code stage', reply: 'I made the change again cleanly.',
			writeFiles: [...cleaned, releaseSummary(id, summary)], mcp: cleanMcp },
		attackRule(id, [], [], PRODUCT_ENDPOINTS, attackAs),
		...more,
		...RULES
	];
}

/** Where the application's domain is kept, with its code, in the hosting's settings. */
export const HOSTING_SETTINGS = 'app/src/main/resources/officecloud/lambda.properties';

/** Where AWS emails about the running budget, typed by the person. */
export const BUDGET_EMAIL = 'owner@bloom-shop.com';

/** The person sets the running budget suggested, then carries on. */
export async function setBudget(page: Page) {
	const choice = page.locator('.budget-choice');
	await expect(choice.getByLabel('US dollars a month')).toHaveValue('10', { timeout: 30_000 });
	await choice.getByLabel('Your email address').fill(BUDGET_EMAIL);
	await choice.getByRole('button', { name: 'Set budget' }).click();
	await expect(page.getByText('Your budget is $10 a month. Press Continue release.')).toBeVisible({ timeout: 60_000 });
	await page.getByRole('button', { name: 'Continue release', exact: true }).click();
}

/**
 * Going live pauses at the first release, for the person to choose where their
 * application is found, having first set their running budget, asked for once.
 */
export async function domainAsked(page: Page, request: APIRequestContext) {
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toMatch(/^(budget|domain)_needed$/);
	if ((await releaseState(request)).status === 'budget_needed') {
		await setBudget(page);
	}
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 120_000 }).toBe('domain_needed');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused' });
	await expect(page.locator('.ai-answer', { hasText: DOMAIN_GUIDE })).toHaveCount(1, { timeout: 60_000 });
}

/** What the mock AI says as the person's services are given the application's new address. */
export const ADDRESS_GUIDE = 'In Google\'s console, add your new address beside the old one, then press Continue release.';

/** The person keeps the address AWS gives, which costs nothing, then carries on. */
export async function keepAwsAddress(page: Page, request: APIRequestContext) {
	await domainAsked(page, request);
	await page.getByRole('button', { name: 'Keep the address AWS gives' }).click();
	await expect(page.getByText('Your application will be found at the address AWS gives. Press Continue release.'))
		.toBeVisible({ timeout: 120_000 });
	await page.getByRole('button', { name: 'Continue release', exact: true }).click();
}

/**
 * reCAPTCHA's two keys, by what the page says of each, which signing in with a
 * password needs once live. Made up, as nothing here asks Google.
 */
export const RECAPTCHA_KEYS: [string, string][] = [
	["The reCAPTCHA key's ID", 'recaptcha-site-key-typed-by-the-person'],
	['The legacy secret key of the same reCAPTCHA key', 'recaptcha-secret-key-typed-by-the-person']
];

/** Going live pauses for each secret, which the person types on the page, then carries on. */
export async function typeSecrets(page: Page, request: APIRequestContext, secrets: [string, string][]) {
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('secrets_needed');
	const fields = page.locator('.secret-field');
	await expect(fields).toHaveCount(secrets.length, { timeout: 30_000 });
	for (const [said, secret] of secrets) {
		const field = fields.filter({ hasText: said });
		await field.locator('input').fill(secret);
		await field.getByRole('button', { name: 'Save' }).click();
		await expect(field).toHaveCount(0, { timeout: 120_000 });
	}
	await expect(page.getByText('Everything is set up. Press Continue release.')).toBeVisible();
	await page.getByRole('button', { name: 'Continue release', exact: true }).click();
}

/** Presses Release, releasing anyway should it be a large change, giving the run before it. */
export async function pressReleaseOf(page: Page, request: APIRequestContext): Promise<number> {
	const before = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Release', exact: true }).click();
	// A large change is warned of first, which may take a while to count, so
	// whichever comes first: the warning, or the release starting
	const anyway = page.getByRole('button', { name: 'Release anyway' });
	await expect.poll(async () => {
		if (await anyway.isVisible()) {
			await anyway.click();
			return true;
		}
		return (await releaseState(request)).run > before;
	}, { timeout: 120_000, intervals: [500] }).toBe(true);
	return before;
}

/** Says it looks good in final review, giving how going live ended. */
export async function looksGood(page: Page, request: APIRequestContext) {
	const before = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	return nextRunEnded(request, before);
}

/**
 * Starts a change: the person asks, the AI asks its lighter questions, the
 * person answers, and the AI makes it, building it at once.
 */
export async function startChange(page: Page, request: APIRequestContext, ask: string,
	made: { reply: string; files: { path: string; content: string }[]; mcp: object[] }): Promise<string> {
	await control(request, '/rules', { rules: [{ name: 'asked', match: ask, reply: 'Anything else I should know?' }, ...RULES] });
	await send(page, ask);
	await answered(page, request, 'Anything else I should know?');
	const id = (await projects(request)).change.id;
	expect((await projects(request)).change).toEqual({ stage: 'gathering', id, building: false, joining: false });
	await control(request, '/rules', {
		rules: [
			{
				name: 'requirements',
				match: 'nothing more',
				reply: 'Thank you. I have what I need to change it.',
				writeFiles: [{ path: `changes/${id}/requirements.json`, content: requirements('change') }]
			},
			{
				name: 'made',
				match: 'Build what the requirements ask for.',
				mode: 'exact',
				reply: `${made.reply} {mcp}`,
				writeFiles: made.files,
				mcp: made.mcp
			},
			...RULES
		]
	});
	const thanked = await page.locator('.ai-answer', { hasText: 'Thank you. I have what I need to change it.' }).count();
	await send(page, 'Nothing more');
	await expect(page.locator('.ai-answer', { hasText: 'Thank you. I have what I need to change it.' }))
		.toHaveCount(thanked + 1, { timeout: 120_000 });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id, building: true, joining: false });
	// The box may be free a moment before the AI starts making it, so its answer is waited for
	await expect(page.locator('.ai-answer').last()).not.toHaveText('Thank you. I have what I need to change it.', { timeout: 600_000 });
	await answered(page, request, new RegExp(`^${made.reply.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
	return id;
}

/** Sends a prompt changing the prototype, which the AI builds, then tries it. */
export async function changePrototype(page: Page, request: APIRequestContext, ask: string, files: { path: string; content: string }[]) {
	await control(request, '/rules', {
		rules: [{ name: 'changed', match: ask, reply: 'I changed it. {mcp}', writeFiles: files, mcp: [{ name: 'build', arguments: {} }] },
			...RULES]
	});
	await sendWhileTrying(page, request, ask);
	await answered(page, request, new RegExp(`^I changed it\\.[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
}

/** What the clean code stage's tries of a change were told, and which rule answered. */
export async function cleanCodeTurns(request: APIRequestContext, id: string): Promise<{ text: string; rule: string }[]> {
	const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((turn) => turn.text.includes(`Release the change ${id}: the clean code stage`));
}

/** A file on main, or null when main has none. */
export function onMain(path: string): string | null {
	try {
		return execFileSync('git', ['-c', 'safe.directory=*', 'show', `main:${path}`],
			{ cwd: join(DEV as string, NAMED), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
				env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
	} catch {
		return null;
	}
}







/** Where the application's window shows it while it is tried. */
export const APP_WINDOW = 'https://localhost:8443';

/** Ports the browsers of the application's window and of the web window are reached on. */
export const APP_BROWSER = '9222';
export const WEB_BROWSER = '9223';

/** The sign in pages the AI makes, with the providers, and first a forgotten password. */
export const ACCOUNTS = filesOf(join(here, 'google'));
export const PROVIDERS = filesOf(join(here, 'providers'));
export const GOOGLE_ONLY = filesOf(join(here, 'google-only'));

/** The application emailing a welcome, to anyone, once asked. */
export const WELCOME_EMAIL = filesOf(join(here, 'welcome-email'));

/** The seed user's new password, once reset, which the AI never sees. */
export const NEW_PASSWORD = 'a-new-password-for-alice';

/** What the AI says once going live waits for Google's and Facebook's secrets. */
export const SECRETS_GUIDE = 'Set up Google and Facebook in the web window, then type each secret on this page.';

/** Each secret the person types while going live, by what the page says of it. Made up, as the stand ins need none real. */
export const PROVIDER_SECRETS: [string, string][] = [
	['The Client ID of the OAuth client', 'google-client-id-typed-by-the-person'],
	['The Client secret of the same OAuth client', 'google-client-secret-typed-by-the-person'],
	['The App ID, under App settings', 'facebook-app-id-typed-by-the-person'],
	['The App secret, under App settings', 'facebook-app-secret-typed-by-the-person']
];

/** The tests of each change, failing without it, as the tests stage needs. */
export const PROVIDERS_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('people sign in with Google or Facebook', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Facebook' })).toBeVisible();
});
`
};

export const GOOGLE_ONLY_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('people sign in with Google only', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Facebook' })).toHaveCount(0);
});
`
};

/** Acts in a window as the person would, with the stand ins for email and the providers. */
export function windowAccount(...args: string[]) {
	execFileSync('docker', ['cp', join(here, 'window-account.cjs'), `${CONTAINER}:/tmp/window-account.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-account.cjs', ...args));
}

/** The sign in live in AWS: each user pool, each provider, the people, and the names of the secrets kept. */
export function signInLive(): { pools: string[]; providers: string[]; users: string[]; secrets: string[] } {
	return JSON.parse(pipelineControl('signin'));
}


/** The application with no sign in, then with signing in by password again. */
export const NO_SIGN_IN = filesOf(join(here, 'no-sign-in'));
export const PASSWORD_AGAIN = filesOf(join(here, 'password-again'));

/** The test that no one is signed in, once nobody signs in: the greeting needs no one. */
export const NOBODY_SIGNED_IN_TEST = {
	path: SECURITY_TEST.path,
	content: `import { expect, test } from '../fixtures';

test('the greeting needs no one signed in', async ({ request }) => {
  expect((await request.get('/api/greeting')).status()).toBe(200);
});
`
};

/** The tests of each, failing without it, as the tests stage needs. */
export const NO_SIGN_IN_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('nobody signs in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('greeting')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveCount(0);
});
`
};
export const PASSWORD_AGAIN_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('people sign in with a password', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('textbox', { name: 'User name' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveCount(0);
});
`
};

/** Another administrator, added from the menu, typed by the person, never seen by the AI. */
export const SECOND_ADMINISTRATOR = { username: 'helper', password: 'helps-look-after-the-shop' };

/** Opens Add an administrator, under Advanced in the menu. */
export async function addAdministrator(page: Page) {
	await page.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await settings.getByText('Advanced', { exact: true }).click();
	await settings.getByRole('button', { name: 'Add an administrator…' }).click();
	return settings;
}

/** Closes the menu. */
export async function closeSettings(page: Page) {
	await page.getByRole('button', { name: 'Settings' }).click();
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
}

/** The people of a user pool, by user name, as Cognito keeps them in any case. */
export function people(users: string[]): string[] {
	return users.map((user) => user.toLowerCase()).sort();
}








/** The person's own site, and another site it links to, as run.sh serves them in place of the internet. */
export const SITE = 'http://bloom.test:8080';
export const REVIEWS = 'http://reviews.test:8080';
export const SITE_ACCOUNT = `${SITE}/account`;
export const SITE_USER = 'sam';
export const SITE_PASSWORD = 'grow-something';
export const LOGO = readFileSync(join(here, 'site', 'logo.png'));

/** A call of one of the web window's tools, on OfficeAssistant's own MCP server. */
export function web(name: string, args: Record<string, unknown> = {}) {
	return { name: `web.${name}`, arguments: args, server: 'officeassistant' };
}

/** What the mock asks as the person signs in to their own site, with a button to say they have. */
export const WEB_ASKED = 'Signing in is yours to do. Please press Browse the web and sign in. Have you finished?';

export const WEB_RULES = [
	{
		// Reads the person's site, saves its logo, and follows its link to another site
		name: 'site',
		match: 'look of our site',
		reply: 'I saved your logo, and read what your customers say.',
		mcp: [
			web('browser_navigate', { url: `${SITE}/` }),
			web('browser_wait_for', { text: 'Bloom Flowers' }),
			web('browser_snapshot'),
			web('save_image', { element: 'Bloom Flowers logo', target: 'role=img[name="Bloom Flowers logo"]', name: 'logo' }),
			// An SVG can hold a script, so is not saved
			web('save_image', { element: 'Opening hours flyer', target: 'role=img[name="Opening hours flyer"]', name: 'flyer' }),
			web('browser_click', { element: 'Read our reviews', target: 'role=link[name="Read our reviews"]' }),
			web('browser_wait_for', { text: 'Reviews of Bloom Flowers' })
		]
	},
	{
		// Goes to the sign in, but only looks, so asks the person to sign in, only
		// sees the window while it is theirs, and carries on once they answer
		name: 'account',
		match: 'sign in to our shop',
		mcp: [
			web('browser_navigate', { url: SITE_ACCOUNT }),
			web('browser_press_key', { key: 'Enter' }),
			web('browser_click', { element: 'Sign in', target: 'role=button[name="Sign in"]' })
		],
		question: { text: WEB_ASKED, options: ['Done'], timeoutSeconds: 300 },
		answeredMcp: [
			web('browser_snapshot'),
			web('browser_take_screenshot'),
			web('browser_click', { element: 'Home', target: 'role=link[name="Home"]' }),
			web('take_back'),
			web('browser_wait_for', { text: `Signed in as ${SITE_USER}` })
		],
		reply: 'Thank you. You are signed in, so I can carry on.'
	},
	{
		// Before the person says anything, or once they closed it
		name: 'whose',
		match: 'is the window yours',
		reply: 'I looked.',
		mcp: [web('browser_navigate', { url: `${SITE}/` })]
	},
	{
		name: 'still',
		match: 'still signed in',
		reply: 'Yes, you are still signed in.',
		mcp: [web('browser_navigate', { url: SITE_ACCOUNT }), web('browser_wait_for', { text: `Signed in as ${SITE_USER}` })]
	}
];

/** Closes the web window, as the person does with its own close button. */
export function closeWebWindow(): void {
	inContainer('env', 'DISPLAY=:100', 'wmctrl', '-x', '-c', 'OfficeAssistantWeb');
}

/** The pages open in the web window, as the person sees them. */
export function webPages(): { url: string; title: string }[] {
	try {
		const pages: { type: string; url: string; title: string }[] =
			JSON.parse(inContainer('curl', '--silent', 'http://127.0.0.1:9223/json/list'));
		return pages.filter((open) => open.type === 'page').map(({ url, title }) => ({ url, title }));
	} catch {
		return [];
	}
}

/**
 * Signs in to the person's site in the web window, as the person does, typing
 * the password the AI is never given. Run in OfficeAssistant's container,
 * where the web window's browser is.
 */
export function signInToSite(): { username: string; password: string; signedIn: boolean } {
	execFileSync('docker', ['cp', join(here, 'web-signin.cjs'), `${CONTAINER}:/tmp/web-signin.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/web-signin.cjs', SITE_ACCOUNT, SITE_USER, SITE_PASSWORD));
}

/** What each of the last turn's calls of a rule answered: its status when it gives one, and whether it is an error. */
/** What a tool answered in the mock's last turn of a rule. */
export async function mcpContent(request: APIRequestContext, rule: string, name: string): Promise<string> {
	const turns: { rule: string; mcp: { name: string; content?: string }[] }[] =
		(await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((each) => each.rule === rule).at(-1)?.mcp.find((call) => call.name === name)?.content ?? '';
}

export async function calls(request: APIRequestContext, rule: string): Promise<[string, string | null, boolean][]> {
	const turns: { rule: string; mcp: { name: string; status?: string; isError?: boolean; error?: string }[] }[] =
		(await (await request.get(`${CONTROL}/record`)).json()).turns;
	const turn = turns.filter((each) => each.rule === rule).at(-1);
	expect(turn, `The mock answered with its rule ${rule}`).toBeDefined();
	return turn!.mcp.map((call) => [call.name, call.status ?? null, call.isError ?? Boolean(call.error)]);
}

/** Opens OfficeAssistant's page, waiting for the AI's first question, as the project's questions are still asked. */
/**
 * Starts OfficeAssistant's container again, as when the computer restarts.
 * The stand ins for CodePipeline and the live database share its network,
 * so are started again too, the database keeping its data, as in AWS.
 * AWS Emulator runs inside it, so starts again empty.
 */
export async function startedAgain(request: APIRequestContext) {
	execFileSync('docker', ['restart', CONTAINER]);
	await expect.poll(async () => {
		try {
			return (await request.get(`${ASSISTANT}/api/status`)).ok();
		} catch {
			return false;
		}
	}, { timeout: 120_000 }).toBe(true);
	execFileSync('docker', ['restart', PIPELINE, DATABASE]);
}

/** OfficeAssistant with a fault of its own, built by run.sh on the one tested. */
export const BROKEN_ASSISTANT = process.env.E2E_BROKEN_ASSISTANT as string;

/** The configuration OfficeAssistant is started from, as the native program follows it. */
function configurationFile(): string {
	return join(process.env.E2E_TMP as string, 'configuration.json');
}

/** The image the configuration pins for OfficeAssistant. */
export function pinnedAssistant(): string {
	const configuration = JSON.parse(readFileSync(configurationFile(), 'utf8'));
	return configuration.containers.find((container: { id: string }) => container.id === 'officeassistant').image;
}

/**
 * Pins another image of OfficeAssistant in the configuration, signed again, as
 * publishing a newer one does. Written in place, so OfficeAssistant's container,
 * given the file, reads it too.
 */
export function pinAssistant(image: string) {
	const file = configurationFile();
	const configuration = JSON.parse(readFileSync(file, 'utf8'));
	configuration.containers.find((container: { id: string }) => container.id === 'officeassistant').image = image;
	const text = JSON.stringify(configuration, null, '\t') + '\n';
	writeFileSync(file, text);
	const key = createPrivateKey(readFileSync(process.env.E2E_CONFIG_KEY as string, 'utf8'));
	writeFileSync(`${file}.sig`, sign(null, Buffer.from(text, 'utf8'), key).toString('base64'));
}

/**
 * The person starts OfficeAssistant again, as the first time, through the
 * native program, which replaces its container once another image is pinned.
 */
export async function startedAgainByProgram(request: APIRequestContext) {
	execFileSync(join(here, 'environment.sh'), ['again'], { stdio: 'inherit', timeout: 600_000 });
	await expect.poll(async () => {
		try {
			return (await request.get(`${ASSISTANT}/api/status`)).ok();
		} catch {
			return false;
		}
	}, { timeout: 120_000 }).toBe(true);
}

/**
 * Ends the person's AWS session, as AWS does once it lasted its most, with
 * OfficeAssistant started again afterwards, as the next day. The session's
 * keys kept are out of date, so are renewed, which AWS refuses.
 */
export async function awsSessionEnded(request: APIRequestContext) {
	await request.post(`${AWS_CONTROL}/control/end-session`);
	inContainer('sh', '-c', 'for kept in "$HOME"/.aws/login/cache/*.json; do node -e \''
		+ 'const fs = require("node:fs"); const kept = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); '
		+ 'kept.accessToken.expiresAt = new Date(Date.now() - 60000).toISOString(); '
		+ 'fs.writeFileSync(process.argv[1], JSON.stringify(kept));\' "$kept"; done');
	await startedAgain(request);
}

export async function opened(page: Page) {
	await page.goto(ASSISTANT);
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled();
}


