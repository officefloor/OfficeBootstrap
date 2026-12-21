// Builds an application through OfficeAssistant's page, as a person would.
//
// run.sh starts OfficeAssistant and the mock AI with the native program first.
// The mock is told what to answer, which files to write and which of
// OfficeBuild's MCP tools to call. It changes the template's own application,
// as it runs. OfficeBuild really builds and tests it, inside OfficeAssistant's
// container, and the mock tells the person what OfficeBuild answered. After
// each turn OfficeAssistant runs the application, on AWS Emulator in its
// container, in a window of its own.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { userInfo } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ASSISTANT = process.env.OFFICEASSISTANT_URL ?? 'http://127.0.0.1:17878';
const CONTROL = process.env.OFFICEAI_MOCK_CONTROL_URL ?? 'http://127.0.0.1:14502';
const AWS_CONTROL = process.env.OFFICEASSISTANT_AWS_CONTROL_URL ?? 'http://127.0.0.1:17880';
const DEV = process.env.OFFICEASSISTANT_DEV;

/** The first project, seeded from the template with its default name. */
const PROJECT = 'my-application';

/** The name the person gives the first project, when asked. */
const NAMED = 'welcome-shop';

/** The questions OfficeAssistant is given, as run.sh mounts them. */
const QUESTIONS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'questions.json'), 'utf8'));

/** The container OfficeAssistant runs in, as the configuration names it. */
const CONTAINER = 'officeassistant-e2e';
const PIPELINE = 'officeassistant-pipeline-e2e';

/** A change's identifier: when it started. */
const CHANGE_ID = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z$/;

/** The person's login, as OfficeBootstrap gives it, made safe for an email. */
const LOGIN = userInfo().username.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+|[.-]+$/g, '');

/** Runs Git in a project, ignoring this computer's own Git settings, giving its lines. */
function git(folder: string, ...args: string[]): string[] {
	const output = execFileSync('git', ['-c', 'safe.directory=*', ...args], {
		cwd: folder,
		encoding: 'utf8',
		env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
	});
	return output.split('\n').filter((line) => line.length > 0);
}

const here = dirname(fileURLToPath(import.meta.url));
const applicationFolder = join(here, 'application');

/** Every file of the application, as the mock writes them. */
function applicationFiles(): { path: string; content: string }[] {
	return filesOf(applicationFolder);
}

/** Every file in a folder, as the mock writes them, by their path in it. */
function filesOf(applicationFolder: string): { path: string; content: string }[] {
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

const GREETING = 'app/src/main/java/app/GreetingApi.java';
const GREETING_DATA = 'tests/data/greeting.json';

function fileOf(path: string): string {
	return readFileSync(join(applicationFolder, path), 'utf8');
}

const WELCOME = 'Welcome to the shop';
const GOOD_MORNING = 'Good morning, welcome to the shop';
const GOOD_MORNING_GREETING = fileOf(GREETING).replace(`"${WELCOME}"`, `"${GOOD_MORNING}"`);
const GOOD_MORNING_DATA = fileOf(GREETING_DATA).replace(WELCOME, GOOD_MORNING);

/** What the person tried, by kind and prompt, as the AI asks OfficeBuild's usage tool. */
const USAGE_QUERY = 'filter ispresent(usage) | stats count(*) by usage, prompt';

/** Asked to build with the tests, which never run while prototyping, so each change is quick to try. */
const BUILD_WITH_TESTS = [{ name: 'build', arguments: { tests: true } }];

/** The seeded user the AI signs in as, to show the person, with a password only for trying it. */
const SEEDED = { username: 'alice', password: 'try-it-locally' };

/**
 * The window's tools, through OfficeBuild's MCP server, naming each element by its role and name.
 * It first waits for the form, as the page shows it only once the application says no one is
 * signed in, and the window's tools act at once, never waiting for an element.
 */
const SIGN_IN_IN_THE_WINDOW = [
	{ name: 'window.browser_wait_for', arguments: { text: 'User name' } },
	{ name: 'window.browser_type', arguments: { element: 'User name', target: 'role=textbox[name="User name"]', text: SEEDED.username } },
	{ name: 'window.browser_type', arguments: { element: 'Password', target: 'role=textbox[name="Password"]', text: SEEDED.password } },
	{ name: 'window.browser_click', arguments: { element: 'Sign in', target: 'role=button[name="Sign in"]' } },
	{ name: 'window.browser_wait_for', arguments: { text: `Signed in as ${SEEDED.username}` } },
	{ name: 'window.browser_snapshot', arguments: {} }
];

/** The first question, which the AI asks as OfficeAssistant opens the conversation. */
const FIRST_QUESTION = 'What does your business do?';

/** The AI guiding the person at the Free plan's pause, by itself. */
const GUIDE = 'Your AWS account needs moving to the Paid plan. Sign in to the AWS window with the email address you made it with.';

/** The AI's advice, when the person asks where to upgrade. */
const ADVICE = 'Press Upgrade plan, at the top of Billing and Cost Management.';

/** The AI's look into a failed deploy, finding something in AWS for the person to change. */
const LOOKED_INTO = 'Your account stopped the deploy. In the web window, allow it, then press Try again.';

const RULES = [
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
function requirements(set = 'project'): string {
	const answers = QUESTIONS.sets[set].questions.map((question: { id: string; text: string }) => ({
		id: question.id,
		question: question.text,
		answer: question.id === 'name' ? 'Welcome Shop' : `The person's answer to ${question.id}.`
	}));
	const summary = set === 'project' ? 'A page that welcomes the shop\'s customers.' : 'Kinder words when the shop can not be reached.';
	return JSON.stringify({ version: 1, set, summary, answers }, null, 2);
}

/** A test the AI writes for the change, failing without it, as the tests stage needs. */
const WELCOME_TEST = {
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
const SECURITY_TEST = {
	path: 'tests/api/signed-out.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('no one is said to be signed in to a person signed out', async ({ request }) => {
  const response = await request.get('/api/auth/me');
  expect(response.status()).toBe(401);
});
`
};

/** A test that passes without the change, so tests nothing of it. */
const UNCHANGED_TEST = {
	path: 'tests/web/missing.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('a missing page still says so', async ({ page }) => {
  await page.goto('/missing');
  await expect(page.getByText('This page does not exist.')).toBeVisible();
});
`
};

/** The page saying the shop can not be reached, in kinder words, changing only how it looks. */
const SIGN_IN_PAGE = 'web/src/routes/index.tsx';
const UNREACHED = 'The application could not be reached. Please try again.';
const KINDER = 'Sorry, the shop can not be reached just now. Please try again soon.';

/** The key value store's seed data, live with sign in, so the shape of what is kept there is released. */
const STORE = 'seed/store/data.json';
const STORE_LIVE = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'signin', STORE), 'utf8');
/** A field added by a later change, which keeps what is live. */
const STORE_ADDED = JSON.stringify({ shop: { name: 'Welcome Shop', unreached: KINDER } }, null, 2) + '\n';
/** The shop's name renamed, so what is already kept would no longer be read. */
const STORE_RENAMED = JSON.stringify({ shop: { title: 'Welcome Shop', unreached: KINDER } }, null, 2) + '\n';


/** The heading of the shop's page, fixed in final review: one line, so within the limit of fixes. */
const HEADING = '<h1>Your application</h1>';
const SHOP_HEADING = '<h1>Welcome to the shop</h1>';
const HOME_TEST = 'tests/web/home.spec.ts';
const HEADING_TESTED = "{ name: 'Your application' }";
const SHOP_HEADING_TESTED = "{ name: 'Welcome to the shop' }";

/** Opening hours added in final review: more lines than the end to end configuration's limit of 10. */
const OPENING_HOURS = {
	path: 'web/src/opening-hours.ts',
	content: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Holidays', 'Easter',
		'Christmas', 'New Year', 'Boxing Day']
		.map((day, index) => `export const HOURS_${index} = '${day}: 9am to 5pm';`).join('\n') + '\n'
};

/** What final review says, as the release is ready. */
const READY = 'Final review: try your change, ask for a fix, or press Looks good, release.';

/** What the person is told to do in final review, in the conversation as any answer is. */
const FINAL_REVIEW = 'Your change is made again cleanly, and is open in its window. Try it a last time. '
	+ 'If something is not right, say what to change, and it is fixed and checked. '
	+ 'When it looks good, press Looks good, release. It then has its security check, and goes live.';
const FIX_CHECKED = 'Your fix passed its checks, and is open in its window. Try it again. '
	+ 'Ask for another fix, or press Looks good, release when it looks good.';

/** The endpoints of the application, from its officefloor/rest files, each attacked signed out and as alice. */
const ENDPOINTS = [
	{ endpoint: 'GET /api/greeting', method: 'GET', path: '/api/greeting' },
	{ endpoint: 'POST /api/alive', method: 'POST', path: '/api/alive', body: '{"events":[]}' }
];

/**
 * The security stage's attack: each endpoint signed out and as the seed user,
 * the sign in itself with a wrong password, and the pages through the window.
 */
function attackRule(id: string, findings: unknown[], files: { path: string; content: string }[], endpoints = ENDPOINTS,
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
function madeAgain(project: string, id: string): { path: string; content: string }[] {
	const folder = join(DEV as string, project);
	const base = git(folder, 'merge-base', 'main', `change/${id}`)[0];
	return git(folder, 'diff', '--name-only', '--no-renames', '--diff-filter=AM', base, `change/${id}`, '--', '.', ':!changes', ':!tests', ':!seed')
		.map((path) => ({ path, content: execFileSync('git', ['-c', 'safe.directory=*', 'show', `change/${id}:${path}`],
			{ cwd: folder, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }) }));
}

/** The release's summary, written as the change is made again cleanly. */
function releaseSummary(id: string, summary: string) {
	return { path: `changes/${id}/release.json`, content: JSON.stringify({ version: 1, summary }, null, 2) };
}

/** The release's state, as the page is told it. */
async function releaseState(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/release`)).json();
}

/** Waits for the next run, such as checking a fix in final review, to end, giving how it ended. */
async function nextRunEnded(request: APIRequestContext, before: number) {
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
async function answeredThenChecked(page: Page, request: APIRequestContext, text: RegExp) {
	await expect(page.locator('.ai-answer').filter({ hasText: text })).toHaveCount(1, { timeout: 600_000 });
	await noMockFailures(request);
}

/** Final review's figures, as the page is told them. */
async function reviewOf(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/release/review`)).json();
}

/** Waits for the release run to end, as the page shows, giving how it ended. */
async function releaseEnded(request: APIRequestContext) {
	await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 1_200_000, intervals: [2_000] })
		.toMatch(/^(ready|live|went_back|cancelled)$/);
	return releaseState(request);
}

/**
 * The stand in for AWS's sign in: whether the person signed in, how often its
 * page was opened, the account plan, and how often it was asked.
 */
async function awsSignIn(request: APIRequestContext): Promise<{
	signedIn: boolean; opened: number; sessions: number; accountPlan: string; planAsked: number;
	rootSessions: number; revoked: number; cookieSent: boolean[];
}> {
	return (await request.get(`${AWS_CONTROL}/control`)).json();
}

/** The person's administrator of their AWS account, made from a root sign in, typed by the person. */
const AWS_ADMINISTRATOR = { username: 'shopkeeper', password: 'Keep-the-Account-Safe-1' };

/** Where the stand in pipeline serves the live application, as deployed, as AWS Emulator has no hosting. */
const LIVE_ADDRESS = 'http://localhost:18080';

/** The first administrator of the live application, typed by the person, never seen by the AI. */
const ADMINISTRATOR = { username: 'owner', password: 'look-after-the-shop' };

/**
 * What the page says once live. AWS Emulator, standing in for AWS, has no
 * hosting, so the application is given no address.
 */
const LIVE = 'Your change is live, for everyone to use.';

/** The projects, as the page is told them. */
async function projects(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/projects`)).json();
}

/** Runs a command in OfficeAssistant's container, giving what it wrote. */
function inContainer(...command: string[]): string {
	return execFileSync('docker', ['exec', CONTAINER, ...command], { encoding: 'utf8' });
}

/**
 * Controls the stand in for CodePipeline, reached inside OfficeAssistant's
 * container, answering what it says, if anything.
 */
function pipelineControl(path: string, body?: object): string {
	return inContainer('curl', '--silent', '--fail', ...(body ? ['--request', 'POST', '--data', JSON.stringify(body)]
		: ['branches', 'signin'].includes(path) ? [] : ['--request', 'POST']), `http://127.0.0.1:17881/control/${path}`);
}

/** The branches kept in the person's AWS account, by name, with their commit. */
function keptBranches(): Record<string, string> {
	return JSON.parse(pipelineControl('branches'));
}

/**
 * Signs in from the list of seed users in the application's window, as the
 * person would, then signs out again. Run in OfficeAssistant's container,
 * where the window's browser is.
 */
function signInFromList(user: string): { offered: string[]; username: string; password: string; signedIn: boolean } {
	execFileSync('docker', ['cp', join(here, 'window-signin.cjs'), `${CONTAINER}:/tmp/window-signin.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-signin.cjs', user));
}

/** Whether the application's window is shown on the display the person sees. */
function windowShown(): boolean {
	const tree = inContainer('sh', '-c', 'DISPLAY=:100 xwininfo -root -tree');
	return [...tree.matchAll(/"OfficeAssistantApplication"\)\s+(\d+)x(\d+)/g)]
		.some((shown) => Number(shown[1]) > 50 && Number(shown[2]) > 50);
}

/**
 * Whether the window's browser has the application's page open, as the AI
 * works the window through it. The window shows before its page loads.
 */
function pageOpen(): boolean {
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
function windowPage(): string | null {
	try {
		const pages: { type: string; title: string }[] =
			JSON.parse(inContainer('curl', '--silent', 'http://127.0.0.1:9222/json/list'));
		return pages.find((open) => open.type === 'page')?.title ?? null;
	} catch {
		return null;
	}
}

/** The application's state, as the page is told it. */
async function application(request: APIRequestContext) {
	return (await request.get(`${ASSISTANT}/api/application`)).json();
}

/**
 * Waits for the application to run once the AI has answered, then checks it
 * answers inside the container with the greeting, and its window is open.
 */
async function tried(page: Page, request: APIRequestContext, greeting: string) {
	await expect(page.getByText('Your application is open in its own window.')).toBeVisible({ timeout: 600_000 });
	// Waited for, as the page may still show it open from before it started again
	await expect.poll(() => application(request), { timeout: 120_000 }).toEqual({ state: 'running', reason: null });
	expect(JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/greeting')))
		.toEqual({ message: greeting });
	await expect.poll(windowShown, { timeout: 30_000 }).toBe(true);
	await expect.poll(pageOpen, { timeout: 30_000 }).toBe(true);
}

/** The usage lines kept of a prompt, in the project's history. */
function usageLines(project: string, change: string, prompt: string): { usage: string; change: string; prompt: string }[] {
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
async function sendWhileTrying(page: Page, request: APIRequestContext, text: string) {
	await send(page, text);
	await expect.poll(async () => (await application(request)).state, { timeout: 60_000 }).not.toBe('running');
	await expect.poll(windowShown, { timeout: 10_000 }).toBe(false);
}

/**
 * Sends a prompt changing nothing, so the application keeps running, and its
 * window stays open, through the AI's turn and after it.
 */
async function sendLeavingRunning(page: Page, request: APIRequestContext, text: string) {
	await send(page, text);
	expect(await application(request)).toEqual({ state: 'running', reason: null });
	expect(windowShown()).toBe(true);
}

async function control(request: APIRequestContext, path: string, data?: unknown) {
	const response = await request.post(`${CONTROL}${path}`, { data });
	expect(response.ok(), `${path} answered ${response.status()}`).toBe(true);
}

/** Sends a prompt, confirming the page shows it is working until the answer comes. */
async function send(page: Page, text: string) {
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	await prompt.fill(text);
	await page.getByRole('button', { name: 'Send' }).click();

	// Shown as said, on the person's side, and the box empties, as a message
	// does. It can not be used while OfficeAssistant works.
	await expect(page.locator('.person-said').last()).toHaveText(text);
	// Or already open again to answer a question the mock asked at once
	await expect(page.locator('.prompt-input:disabled').or(page.locator('.ai-question'))).toBeVisible();
	await expect(prompt).toHaveValue('');
	// Working, or already asking, as the mock can ask before the page next looks
	await expect(page.getByRole('progressbar', { name: 'OfficeAssistant is working' })
		.or(page.locator('.ai-question'))).toBeVisible();
}

/** Fails at once with what the mock AI could not do, such as call OfficeBuild. */
async function noMockFailures(request: APIRequestContext) {
	const response = await request.get(`${CONTROL}/failures`);
	expect(response.ok(), `/failures answered ${response.status()}`).toBe(true);
	const { failures } = await response.json();
	expect(failures, 'The mock AI failed').toEqual([]);
}

/**
 * Waits for the answer, after which the box is cleared for the next prompt.
 * It waits for any answer, then checks it, so a wrong answer fails at once.
 */
async function answered(page: Page, request: APIRequestContext, text: string | RegExp) {
	// Building downloads what the application needs the first time
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	const end = Date.now() + 600_000;
	while (!(await prompt.isEnabled())) {
		await noMockFailures(request);
		expect(Date.now() < end, 'OfficeAssistant did not answer').toBe(true);
		await page.waitForTimeout(1_000);
	}
	await noMockFailures(request);
	await expect(page.locator('.ai-answer').last()).toHaveText(text);
	await expect(prompt).toHaveValue('');
	await expect(page.getByRole('progressbar', { name: 'OfficeAssistant is working' })).toBeHidden();
}

/** The live database, standing in for the application's DSQL cluster in AWS, as run.sh starts it. */
const DATABASE = 'officeassistant-database-e2e';

/** Runs SQL on the live database, giving each row, its columns split by |. */
function liveDatabase(sql: string): string[] {
	return execFileSync('docker', ['exec', DATABASE, 'psql', '--port', '5690', '--username', 'admin', '--dbname', 'postgres',
		'--tuples-only', '--no-align', '--set', 'ON_ERROR_STOP=1', '--command', sql], { encoding: 'utf8' })
		.split('\n').filter((line) => line.length > 0);
}

/** The migrations applied to the live database, in order, leaving out any that failed. */
function liveMigrations(): string[] {
	return liveDatabase('SELECT script FROM flyway_schema_history WHERE success AND version IS NOT NULL ORDER BY installed_rank');
}

/** The columns of the live database's products. */
function liveColumns(): string[] {
	return liveDatabase("SELECT column_name FROM information_schema.columns WHERE table_name = 'product' ORDER BY column_name");
}

/** Flyway's checksum of a migration: a CRC32 of its lines, without their line breaks. */
function flywayChecksum(content: string): number {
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
function keptLive(): { version: string; script: string; checksum: number }[] {
	return JSON.parse(onMain('live.json') ?? '{}').applied;
}

/** The database, an entity of the shop's products, its first migration, and its seed data. */
const DATABASE_FILES = filesOf(join(here, 'database'));
const MIGRATIONS = 'app/src/main/resources/db/migration';
const PRODUCT = 'app/src/main/java/app/Product.java';
const PRODUCT_SEED = 'seed/database/1-products.sql';
const V1 = `${MIGRATIONS}/V1__create_product.sql`;
const V1_CONTENT = readFileSync(join(here, 'database', V1), 'utf8');

/** A price added in a migration of its own, read as none for a product kept before. */
const V2 = {
	path: `${MIGRATIONS}/V2__add_product_price.sql`,
	content: '-- What each product costs, added after the first release, allowing nulls and with no default\n'
		+ 'ALTER TABLE product ADD COLUMN price NUMERIC(10, 2);\n'
};
/** The product with its price, no longer mapping its note, which is kept in the table for the code that is live. */
const PRODUCT_PRICED = {
	path: PRODUCT,
	content: readFileSync(join(here, 'database', PRODUCT), 'utf8')
		.replace('import java.util.UUID;', 'import java.math.BigDecimal;\nimport java.util.UUID;')
		.replace('\tprivate String note;\n', '\t// Added after the first release, so a product kept before has none\n\tprivate BigDecimal price;\n')
		.replace('\tpublic String getNote() {\n\t\treturn this.note;\n\t}\n', '\tpublic BigDecimal getPrice() {\n\t\treturn this.price;\n\t}\n')
};
/** The seed data with a price, keeping a product without one, so its default is tried. */
const SEED_PRICED = {
	path: PRODUCT_SEED,
	content: readFileSync(join(here, 'database', PRODUCT_SEED), 'utf8')
		.replace("(id, name) VALUES ('00000000-0000-0000-0000-000000000002', 'Bread')",
			"(id, name, price) VALUES ('00000000-0000-0000-0000-000000000002', 'Bread', 4.50)")
};
/** The first migration, changed once live, which the database can never follow. */
const V1_CHANGED = { path: V1, content: V1_CONTENT.replace('note VARCHAR(255)', 'note VARCHAR(255),\n\tprice NUMERIC(10, 2)') };
/** The note removed, which waits for a release whose code no longer maps it. */
const V3 = {
	path: `${MIGRATIONS}/V3__remove_product_note.sql`,
	content: '-- The note is no longer kept, as the code that is live no longer maps it\nALTER TABLE product DROP COLUMN note;\n'
};
/** The note's migration edited, once the live database has applied it, which it can never follow. */
const V3_EDITED = { path: V3.path, content: V3.content.replace('DROP COLUMN note;', 'DROP COLUMN IF EXISTS note;') };
/** The seed data once the note is gone. */
const SEED_NO_NOTE = {
	path: PRODUCT_SEED,
	content: SEED_PRICED.content.replace("(id, name, note) VALUES ('00000000-0000-0000-0000-000000000001', 'Cake', 'Baked each morning')",
		"(id, name) VALUES ('00000000-0000-0000-0000-000000000001', 'Cake')")
};
/** The id of a product the shop already keeps in its live database, which a migration adding it again can not use. */
const TAKEN_ID = '00000000-0000-0000-0000-000000000003';
const GIFT_CARD_ID = '00000000-0000-0000-0000-000000000004';
/** A gift card added by a migration of data only. */
function giftCard(file: string, id: string) {
	return {
		path: `${MIGRATIONS}/${file}`,
		content: `-- A gift card, sold from the new year\nINSERT INTO product (id, name, price) VALUES ('${id}', 'Gift card', 20.00);\n`
	};
}
/** A gift hamper, added by a migration of data only, whose deploy stops before the stacks. */
const HAMPER = {
	path: `${MIGRATIONS}/V7__add_gift_hamper.sql`,
	script: 'V7__add_gift_hamper.sql',
	content: "-- A gift hamper, sold for the holidays\nINSERT INTO product (id, name, price) VALUES ('00000000-0000-0000-0000-000000000005', 'Gift hamper', 45.00);\n"
};
/** A migration another computer released first, applied to the live database. */
const COLOUR = {
	path: `${MIGRATIONS}/V5__add_product_colour.sql`,
	script: 'V5__add_product_colour.sql',
	description: 'add product colour',
	content: '-- The colour of each product\nALTER TABLE product ADD COLUMN colour VARCHAR(255);\n'
};

/** The tests of each change, failing without it, as the tests stage needs. */
function productsTest(names: string[]) {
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
const PRICES_TEST = {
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
function testsProducts(seed: string) {
	return { path: 'tests/data/database/1-products.sql', content: seed };
}
const SEED_FIRST = readFileSync(join(here, 'database', PRODUCT_SEED), 'utf8');

/** The endpoints once the shop lists its products, each attacked. */
const PRODUCT_ENDPOINTS = [...ENDPOINTS, { endpoint: 'GET /api/products', method: 'GET', path: '/api/products' }];

/** The products' names, as the application run locally answers them. */
function localProducts(): { name: string; price?: number }[] {
	return JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/products'));
}

/** The change made again cleanly, with files changed from the prototype's, and others left out. */
/** The files the person gives while prototyping, which they already use for their shop. */
const PRICE_LIST = 'Price list.xlsx';
const ORDER_FORM = 'Order form.pdf';
const EXAMPLES = join(here, 'examples');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** What the AI says each file holds, and how it changes the requirements, describing its shape only. */
const SUMMARIES: Record<string, { holds: string; changes: string }> = {
	[PRICE_LIST]: { holds: 'A sheet named Prices, with a Product and a Price column, one row for each product.',
		changes: 'Each product shows its price, in the order of the sheet.' },
	[ORDER_FORM]: { holds: 'A one page form asking for a name, a product, how many, and the day to collect.',
		changes: 'An order asks for the same, in the same order.' }
};

/** A call of one of the example file tools, on OfficeAssistant's own MCP server. */
function examples(name: string, args: Record<string, unknown> = {}) {
	return { name: `examples.${name}`, arguments: args, server: 'officeassistant' };
}

/** The AI looks at a file the person gave, as OfficeAssistant asks, then gives back its summary. */
function lookedAt(name: string, reply: string, built: { path: string; content: string }[] = []) {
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
const PRICES_BUILT = `I looked at ${PRICE_LIST}. Your page now lists each product with its price, in the columns of your sheet.`;
/** What the AI says of the order form, which shows nothing to build yet. */
const FORM_MATCHED = `I looked at ${ORDER_FORM}. Your shop takes no orders yet, so I kept it for when it does.`;

/** The price list, in the columns of the person's sheet, its prices from the shop's own products, never copied from it. */
const PRICE_LIST_PAGE = {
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

/** The shop's page as it is, showing the price list under its heading. */
function withPriceList(): { path: string; content: string } {
	const page = inContainer('cat', `/work/${NAMED}/${SIGN_IN_PAGE}`);
	const listed = page.replace(/(import [^\n]* from '\.\.\/api';\n)/, "$1import { PriceList } from '../price-list';\n")
		.replace(SHOP_HEADING, `${SHOP_HEADING}\n      <PriceList />`);
	expect(listed, 'The page imports from the API, and has the shop\'s heading').toContain('<PriceList />');
	expect(listed).toContain("import { PriceList } from '../price-list';");
	return { path: SIGN_IN_PAGE, content: listed };
}

/** Each row of the price list, as the application's window shows it. */
function windowPrices(): string[][] {
	execFileSync('docker', ['cp', join(here, 'window-prices.cjs'), `${CONTAINER}:/tmp/window-prices.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-prices.cjs'));
}

/** The SHA 256 of a file's bytes. */
function sha256(content: Buffer): string {
	return createHash('sha256').update(content).digest('hex');
}

/** What each call of the last turn of a rule gave as files, by their digest. */
async function givenFiles(request: APIRequestContext, rule: string): Promise<unknown[][]> {
	const turns: { rule: string; mcp: { files?: unknown[] }[] }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((each) => each.rule === rule).at(-1)!.mcp.map((call) => call.files ?? []);
}

/** Commits holding a path, on any branch. */
function commitsOf(folder: string, path: string): string[] {
	return git(folder, 'log', '--all', '--format=%H', '--', path);
}

/**
 * Gives the person's files to OfficeAssistant: the price list picked with Give
 * a file, then the order form dropped onto the page. Each asks the AI to look
 * at it, and its summary is kept in the change's requirements.
 */
async function giveExamples(page: Page, request: APIRequestContext, id: string) {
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
	await expect(page.getByText('Drop your files to give them to OfficeAssistant.')).toBeVisible();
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
	expect(readFileSync(join(named, '.examples', PRICE_LIST))).toEqual(priceList);
	expect(readFileSync(join(named, '.examples', ORDER_FORM))).toEqual(orderForm);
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

function madeAgainWith(id: string, changed: { path: string; content: string }[], left: string[] = []) {
	return [...madeAgain(NAMED, id).filter((file) => !left.includes(file.path) && !changed.some((each) => each.path === file.path)),
		...changed];
}

/** The rules of a release: its tests, the change made again cleanly, and the attack. */
function releaseRules(id: string, tests: { path: string; content: string }[], cleaned: { path: string; content: string }[],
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

/** Presses Release, releasing anyway should it be a large change, giving the run before it. */
async function pressReleaseOf(page: Page, request: APIRequestContext): Promise<number> {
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
async function looksGood(page: Page, request: APIRequestContext) {
	const before = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	return nextRunEnded(request, before);
}

/**
 * Starts a change: the person asks, the AI asks its lighter questions, the
 * person answers, and the AI makes it, building it at once.
 */
async function startChange(page: Page, request: APIRequestContext, ask: string,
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
	await answered(page, request, new RegExp(`^${made.reply.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
	return id;
}

/** Sends a prompt changing the prototype, which the AI builds, then tries it. */
async function changePrototype(page: Page, request: APIRequestContext, ask: string, files: { path: string; content: string }[]) {
	await control(request, '/rules', {
		rules: [{ name: 'changed', match: ask, reply: 'I changed it. {mcp}', writeFiles: files, mcp: [{ name: 'build', arguments: {} }] },
			...RULES]
	});
	await sendWhileTrying(page, request, ask);
	await answered(page, request, new RegExp(`^I changed it\\.[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
}

/** What the clean code stage's tries of a change were told, and which rule answered. */
async function cleanCodeTurns(request: APIRequestContext, id: string): Promise<{ text: string; rule: string }[]> {
	const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((turn) => turn.text.includes(`Release the change ${id}: the clean code stage`));
}

/** A file on main, or null when main has none. */
function onMain(path: string): string | null {
	try {
		return execFileSync('git', ['-c', 'safe.directory=*', 'show', `main:${path}`],
			{ cwd: join(DEV as string, NAMED), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
				env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } });
	} catch {
		return null;
	}
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
	await control(request, '/reset');
	await control(request, '/rules', { rules: RULES });
});

test.afterEach(async ({ request }) => {
	await noMockFailures(request);
});

test('works through the questions, builds an application, fixes its mistake, releases it, then starts the next change', async ({ page, request }) => {
	// Releasing runs the tests, the quality and the security tools, each more than once
	test.setTimeout(2_400_000);
	// Reading aloud, as chosen before, with what is said recorded in place of the
	// browser's voice. A browser lets a page talk only once the person has pressed
	// or clicked on it, which Playwright's browser reports as done from the start,
	// so that is stood in for too.
	await page.addInitScript(() => {
		let active = false;
		for (const name of ['pointerdown', 'keydown']) {
			window.addEventListener(name, () => (active = true), true);
		}
		Object.defineProperty(navigator, 'userActivation', { get: () => ({ hasBeenActive: active, isActive: active }) });
		window.localStorage.setItem('officeassistant.readAloud', 'on');
		const said: string[] = [];
		(window as unknown as { said: string[] }).said = said;
		window.speechSynthesis.speak = (utterance: SpeechSynthesisUtterance) => {
			said.push(utterance.text);
		};
	});
	const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
	await page.goto(ASSISTANT);

	// Signed in, so straight to the workspace once the first project is set up from the template
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible({ timeout: 180_000 });
	// The first question is asked at once, without the person saying anything
	await expect(page.locator('.ai-answer')).toHaveText([FIRST_QUESTION], { timeout: 60_000 });
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled();
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toHaveValue('');

	// The browser lets the page talk only once the person has clicked on it, so
	// a button at the top waits for that, then goes as the reading starts
	const start = page.getByRole('button', { name: 'Click to start' });
	await expect(start).toBeInViewport();
	expect(await said()).toEqual([]);
	await start.click();
	await expect.poll(said).toEqual([FIRST_QUESTION]);
	await expect(start).toHaveCount(0);
	const first = await projects(request);
	expect(first).toEqual({
		state: 'ready', reason: null, active: PROJECT, projects: [PROJECT], named: false,
		// Its first change started, with its questions
		change: { stage: 'new', id: expect.stringMatching(CHANGE_ID), building: false, joining: false }
	});
	if (DEV) {
		const seeded = join(DEV, PROJECT);
		expect(existsSync(join(seeded, 'AGENTS.md'))).toBe(true);
		expect(readFileSync(join(seeded, 'pom.xml'), 'utf8')).toMatch(/<officebuild-version>[0-9][^<]*<\/officebuild-version>/);
		expect(readFileSync(join(seeded, 'app', 'pom.xml'), 'utf8')).toContain(`<application>${PROJECT}</application>`);

		// A Git repository: the template on main, then the change on its own branch,
		// with its questions and their guidance, all made for the person
		expect(git(seeded, 'branch', '--show-current')).toEqual([`change/${first.change.id}`]);
		expect(git(seeded, 'log', '--format=%s')).toEqual([
			`Start the change ${first.change.id}, with its questions`,
			`Set up ${PROJECT} from the template`
		]);
		expect(new Set(git(seeded, 'log', '--format=%ae'))).toEqual(new Set([`${LOGIN}-officeassistant@officefloor`]));
		expect(readFileSync(join(seeded, 'changes', first.change.id, 'questions.json'), 'utf8'))
			.toContain('What would you like to call it?');
		// Written in the place the template marks for it, once
		const agents = readFileSync(join(seeded, 'AGENTS.md'), 'utf8');
		expect(agents).toContain(`changes/${first.change.id}/requirements.json`);
		expect(agents.split('<!-- officeassistant:change -->')).toHaveLength(2);
		expect(agents).not.toContain('OfficeAssistant writes this section when each change starts');
	}

	// Only the first project, with its default name, so no projects are listed yet
	await expect(page.getByRole('button', { name: PROJECT })).toHaveCount(0);
	// No release while the questions are worked through
	await expect(page.getByRole('button', { name: 'Release' })).toHaveCount(0);
	// Nothing to try yet, so the window says the application will be shown in it
	await expect.poll(windowPage, { timeout: 30_000 }).toBe('Your application will be shown here');
	expect(windowShown()).toBe(true);

	// The questions, worked through with the person, then the requirements written
	await control(request, '/rules', {
		rules: [
			{ name: 'business', match: 'we run a shop', reply: 'What would you like to call your application?' },
			{
				name: 'requirements',
				match: 'call it welcome shop',
				reply: 'Thank you. I have what I need to start building.',
				writeFiles: [{ path: `changes/${first.change.id}/requirements.json`, content: requirements() }]
			},
			...RULES
		]
	});
	await send(page, 'We run a shop, and want to welcome our customers');
	await answered(page, request, 'What would you like to call your application?');
	await send(page, 'Call it Welcome Shop');

	// Renamed from the answer, and building starts in a new conversation, with
	// what was said still shown, so the page reads as one conversation. The
	// first build starts at once, without the person saying anything.
	await expect(page.getByRole('button', { name: NAMED, exact: true })).toBeVisible({ timeout: 120_000 });
	await expect(page.locator('.ai-answer')).toHaveText([
		FIRST_QUESTION,
		'What would you like to call your application?',
		'Thank you. I have what I need to start building.'
	]);
	expect(await projects(request)).toEqual({
		state: 'ready', reason: null, active: NAMED, projects: [NAMED], named: true,
		change: { stage: 'prototyping', id: first.change.id, building: true, joining: false }
	});
	await expect(page.getByRole('progressbar', { name: 'OfficeAssistant is working' })).toBeVisible();
	// The release button is there, greyed while the AI builds
	await expect(page.getByRole('button', { name: 'Release' })).toBeDisabled();

	// The application, as the template made it, run for the person to try
	// while the first build is under way. The page shows the AI working, so
	// it is told from OfficeAssistant.
	await expect.poll(async () => (await application(request)).state, { timeout: 85_000 }).toBe('running');
	expect(JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/greeting')))
		.toEqual({ message: 'Hello, from your new application' });
	await expect.poll(windowShown, { timeout: 30_000 }).toBe(true);
	await expect.poll(pageOpen, { timeout: 30_000 }).toBe(true);
	if (DEV) {
		// What the person did in it is kept with the prompt being tried, naming it
		await expect.poll(() => usageLines(NAMED, first.change.id, '0000').map((line) => [line.usage, line.change, line.prompt]),
			{ timeout: 60_000 }).toContainEqual(['page', first.change.id, '0000']);
	}
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(existsSync(join(DEV, PROJECT))).toBe(false);
		expect(git(named, 'branch', '--show-current')).toEqual([`change/${first.change.id}`]);
		// Made by the AI, for the person, then renamed by OfficeAssistant from the answer
		expect(git(named, 'log', '-3', '--first-parent', '--format=%s|%ae')).toEqual([
			`Take the application's name from main|${LOGIN}-officeassistant@officefloor`,
			`Rename the application to ${NAMED}|${LOGIN}-officeassistant@officefloor`,
			`Write the requirements of the change ${first.change.id}|${LOGIN}-mock@officefloor`
		]);
		// The name is the project's, so on main, where the change now leaves it
		expect(git(named, 'log', '-1', '--format=%s', 'main')).toEqual([`Rename the application to ${NAMED}`]);
		expect(git(named, 'merge-base', 'main', 'HEAD')).toEqual(git(named, 'rev-parse', 'main'));
		const written = JSON.parse(readFileSync(join(named, 'changes', first.change.id, 'requirements.json'), 'utf8'));
		expect(written.by.login).toBe(LOGIN);
		expect(written.answers).toHaveLength(QUESTIONS.sets.project.questions.length);
		expect(readFileSync(join(named, 'AGENTS.md'), 'utf8')).toContain('Build what they ask for');
	}

	// Made from the requirements: written, then built by OfficeBuild without
	// its tests, even when asked for them, then tried
	await expect.poll(async () => (await application(request)).state, { timeout: 120_000 }).not.toBe('running');
	// A long wait says what is happening
	await expect(page.locator('.ai-working')).toHaveText('Building your application. This can take a few minutes…');
	await answered(page, request, `I made your welcome page, then built it. Built ${NAMED}`);
	await expect(page.getByRole('button', { name: 'Release' })).toBeEnabled({ timeout: 120_000 });
	await tried(page, request, WELCOME);
	// Not the person's words, so not shown as said by them
	await expect(page.locator('.person-said', { hasText: 'Build what the requirements ask for.' })).toHaveCount(0);
	expect((await projects(request)).change).toEqual({ stage: 'prototyping', id: first.change.id, building: false, joining: false });
	if (DEV) {
		// Kept as the change's first prompt, committed with what the AI changed
		// for it, and with what the person did in the template before it
		const named = join(DEV, NAMED);
		expect(git(named, 'log', '-1', '--format=%s|%ae')).toEqual([
			`Prompt 0001 of the change ${first.change.id}|${LOGIN}-mock@officefloor`
		]);
		// Only what was changed, never what was built
		expect(git(named, 'show', '--name-only', '--format=', 'HEAD').sort()).toEqual([
			...applicationFiles().map((file) => file.path),
			`changes/${first.change.id}/0000.usage.jsonl`, `changes/${first.change.id}/0001.json`
		].sort());
		const kept = JSON.parse(readFileSync(join(named, 'changes', first.change.id, '0001.json'), 'utf8'));
		expect(kept).toEqual({
			version: 1, given: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), by: { name: expect.any(String), login: LOGIN },
			prompt: 'Build what the requirements ask for.',
			response: `I made your welcome page, then built it. Built ${NAMED}`
		});
		// What the person does now belongs to it
		await expect.poll(() => usageLines(NAMED, first.change.id, '0001').map((line) => [line.usage, line.prompt]),
			{ timeout: 60_000 }).toContainEqual(['page', '0001']);
	}

	// A change its tests do not yet match is still built and tried at once, as
	// the tests run only at the release
	await sendWhileTrying(page, request, 'Please say good morning first');
	await answered(page, request, `I changed the welcome. Built ${NAMED}`);
	await tried(page, request, GOOD_MORNING);

	// A question waits for the person
	await sendLeavingRunning(page, request, 'Ask me what colour the page should be');
	await expect(page.locator('.ai-question')).toContainText('Which colour would you like for the page?');
	await expect(page.getByText('OfficeAssistant is waiting for your answer.')).toBeVisible();
	await page.locator('.ai-question').getByRole('button', { name: 'Blue' }).click();
	await answered(page, request, 'I will make the page Blue.');
	// The question stays in the conversation, with the person's answer to it
	await expect(page.locator('.ai-asked').last()).toHaveText('Which colour would you like for the page?');
	await expect(page.locator('.person-said').last()).toHaveText('Blue');

	// The person says something is wrong, so the AI looks at the application in
	// its window, then fixes it
	await sendWhileTrying(page, request, 'Please fix it');
	// Seeing the page fixed, once run, in its window
	await answered(page, request, new RegExp(`^I looked at your page and fixed it\\.[\\s\\S]*Built ${NAMED}[\\s\\S]*${GOOD_MORNING}`));
	await tried(page, request, GOOD_MORNING);

	// Sign in, found in the catalogue and added with the password, with a seeded user
	await sendWhileTrying(page, request, 'Please let people sign in');
	await answered(page, request, new RegExp(`^I added sign in\\.[\\s\\S]*"name":"cognito"[\\s\\S]*"name":"password"[\\s\\S]*Built ${NAMED}$`));
	await tried(page, request, GOOD_MORNING);
	// The person signs in from the list of seed users in the window, as a
	// password manager offers them, rather than typing
	expect(signInFromList(SEEDED.username)).toEqual({
		offered: [`${SEEDED.username}, admin`], username: SEEDED.username, password: SEEDED.password, signedIn: true
	});
	if (DEV) {
		expect(readFileSync(join(DEV, NAMED, 'app', 'pom.xml'), 'utf8')).toContain('<artifactId>officecloud_cognito</artifactId>');
		expect(readFileSync(join(DEV, NAMED, 'app', 'pom.xml'), 'utf8')).toContain('<artifactId>officeauthentication_password</artifactId>');
		expect(readFileSync(join(DEV, NAMED, 'app', 'pom.xml'), 'utf8')).toContain('<artifactId>officecloud_dynamodb</artifactId>');
	}

	// The AI signs in as the seeded user in the window the person sees, which
	// stays open, as nothing is changed, so the person sees them signed in
	await sendLeavingRunning(page, request, 'Show me signed in');
	await answered(page, request, /^I signed you in as alice\.[\s\S]*Waited for Signed in as alice[\s\S]*Signed in as alice/);
	expect(await application(request)).toEqual({ state: 'running', reason: null });
	expect(windowShown()).toBe(true);

	// The AI asks what the person tried, from the usage lines in the emulator's
	// log group, as the application runs: the template before the first prompt,
	// put back from its file, and sign in, which still runs
	await sendLeavingRunning(page, request, 'What did I try?');
	for (const prompt of ['0000', '0005']) {
		await answered(page, request, new RegExp(`"usage":"page"[^}]*"prompt":"${prompt}"|"prompt":"${prompt}"[^}]*"usage":"page"`));
	}
	await tried(page, request, GOOD_MORNING);
	if (DEV) {
		// Every prompt kept in order, each with what was tried before it
		const named = join(DEV, NAMED);
		expect(git(named, 'log', '--format=%s', `--grep=^Prompt`).reverse())
			.toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007']
				.map((number) => `Prompt ${number} of the change ${first.change.id}`));
		// What was done in sign in's window is kept with its prompt, as it still runs
		expect(usageLines(NAMED, first.change.id, '0005').map((line) => [line.usage, line.prompt]))
			.toContainEqual(['page', '0005']);
		expect(JSON.parse(readFileSync(join(named, 'changes', first.change.id, '0003.json'), 'utf8')).response)
			.toBe('I will make the page Blue.');
	}

	// Every answer is still shown, oldest first, including the questions'
	await expect(page.locator('.ai-answer')).toHaveCount(10);
	await expect(page.locator('.ai-error')).toHaveCount(0);

	// What the mock received and did
	const record = await (await request.get(`${CONTROL}/record`)).json();
	// The questions in one conversation, opened for the person, the building in another
	expect(record.turns[0].text).toBe('Ask me your first question.');
	const sessions = record.turns.map((turn: { session: string }) => turn.session);
	expect(sessions[1]).toBe(sessions[0]);
	expect(sessions[2]).toBe(sessions[1]);
	expect(sessions[3]).not.toBe(sessions[2]);
	expect(new Set(sessions.slice(3)).size).toBe(1);
	const builds = record.turns.flatMap((turn: { mcp: { name: string; isError: boolean }[] }) => turn.mcp);
	expect(builds.map((call: { name: string; isError: boolean }) => [call.name, call.isError]))
		.toEqual([['build', false], ['build', false], ['window.browser_snapshot', false], ['build', false],
			['run', false], ['window.browser_wait_for', false], ['window.browser_snapshot', false], ['list_components', false], ['add_component', false],
			['add_component', false], ['add_component', false], ['build', false], ...SIGN_IN_IN_THE_WINDOW.map((call) => [call.name, false]), ['usage', false]]);

	// What was built, in the person's own folder
	if (DEV) {
		const built = join(DEV, NAMED);
		expect(readFileSync(join(built, GREETING), 'utf8')).toContain(GOOD_MORNING);
		// No test ran while prototyping
		expect(existsSync(join(built, 'app', 'target', 'surefire-reports'))).toBe(false);
	}

	// Released: tests written for the change, the change made again cleanly,
	// then attacked, each by the AI as told, each judged by OfficeAssistant
	const id = first.change.id;
	await control(request, '/rules', {
		rules: [
			{
				name: 'tests',
				match: 'the tests stage',
				reply: 'I wrote a test of the greeting.',
				// Long enough to see the step working
				delaySeconds: 5,
				writeFiles: [WELCOME_TEST]
			},
			{
				// Carried on once the person signs the AI in again
				name: 'clean',
				match: 'the clean code stage[\\s\\S]*carry on from what is already there',
				mode: 'regex',
				reply: 'I made the change again cleanly.',
				writeFiles: [...madeAgain(NAMED, id), releaseSummary(id, 'Customers are greeted good morning, and can sign in.')]
			},
			{ name: 'signed out', match: 'the clean code stage', error: 'signed_out' },
			attackRule(id, [{
				issue: 'Who is signed in might be told to a person signed out', where: 'GET /api/auth/me',
				severity: 'medium', fixed: true, test: SECURITY_TEST.path
			}], [SECURITY_TEST]),
			...RULES
		]
	});
	const prototype = DEV ? git(join(DEV, NAMED), 'rev-parse', 'HEAD')[0] : '';

	// Releasing first reads what is live in AWS, so AWS's sign in opens, and the
	// page says why, with AWS's sign in below it, and nothing started
	await page.getByRole('button', { name: 'Release', exact: true }).click();
	await expect(page.getByText('Releasing first reads what is live in your AWS account, so nothing already there is changed. '
		+ 'A window has opened for you to sign in to AWS, or to create an account. Once you are signed in, press Release again.'))
		.toBeVisible({ timeout: 30_000 });
	await expect(page.getByRole('button', { name: "Open AWS's sign in again" })).toBeVisible();
	await expect.poll(async () => (await awsSignIn(request)).opened, { timeout: 60_000 }).toBe(1);
	expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');

	// The person signs in as the account's root user, with which AWS lets no
	// tool take a role. So the page asks them for their own administrator.
	await request.post(`${AWS_CONTROL}/control/sign-in`, { data: { as: 'root' } });
	await expect(page.getByText(/You signed in to account 0000-0000-0000 as its owner\./)).toBeVisible({ timeout: 60_000 });
	expect(await awsSignIn(request)).toMatchObject({ rootSessions: 1, revoked: 0 });
	const administratorForm = page.locator('form.aws-administrator');
	await administratorForm.getByLabel('User name').fill(AWS_ADMINISTRATOR.username);
	await administratorForm.getByLabel('Password', { exact: true }).fill(AWS_ADMINISTRATOR.password);
	await administratorForm.getByLabel('Password again').fill('Something-else-1');
	await administratorForm.getByRole('button', { name: 'Make my administrator' }).click();
	await expect(administratorForm.getByText('The passwords differ. Type them again.')).toBeVisible();
	await administratorForm.getByLabel('Password again').fill(AWS_ADMINISTRATOR.password);
	await administratorForm.getByRole('button', { name: 'Make my administrator' }).click();

	// Made, root's session ends, the web window forgets AWS's sign in, and AWS's
	// sign in opens again, for the person to sign in as their administrator
	await expect(page.getByText('Your administrator is made. In the web window, choose to sign in as an IAM user, '
		+ `with account 0000-0000-0000, user name ${AWS_ADMINISTRATOR.username} and the password you chose.`))
		.toBeVisible({ timeout: 120_000 });
	await expect.poll(async () => (await awsSignIn(request)).opened, { timeout: 60_000 }).toBe(2);
	expect(await awsSignIn(request)).toMatchObject({ revoked: 1, cookieSent: [false, false] });
	await request.post(`${AWS_CONTROL}/control/sign-in`);
	await expect.poll(async () => (await (await request.get(`${ASSISTANT}/api/aws`)).json()).state,
		{ timeout: 120_000, intervals: [1_000] }).toBe('connected');

	// Signed in, so pressed again. A large change, with sign in added, is warned of first
	await page.getByRole('button', { name: 'Release', exact: true }).click();
	await expect(page.getByText(/^This is a large change, of [\d,]+ lines, where 50 or more is large\./)).toBeVisible();
	await page.getByRole('button', { name: 'Release anyway' }).click();
	// Its progress is above the box: the stage of four, the time taken, and a bar a quarter of which is each stage
	const progress = page.getByRole('region', { name: 'Release progress' });
	await expect(progress.locator('.release-progress-stage')).toHaveText('Stage 1 of 4: Writing tests', { timeout: 30_000 });
	await expect(progress.locator('.release-elapsed')).toHaveText(/^Time elapsed \d+:\d{2}$/);
	await expect(progress.locator('.release-stage-current')).toHaveText('Tests');
	expect(Number(await progress.getByRole('progressbar').getAttribute('aria-valuenow'))).toBeLessThan(25);
	// Each step shows what is being done, with the time taken above it, so it is never taken as stuck
	await expect(page.locator('.release-doing')).toHaveText('Your AI is working on it…');
	await expect(page.locator('.release-doing')).toHaveText('Checking what was done. This can take a few minutes…',
		{ timeout: 60_000 });
	await expect(page.getByRole('button', { name: 'Release', exact: true })).toHaveCount(0);

	// The AI is signed out as the change is made again, so the release pauses,
	// keeping all done so far, until the person signs it in and carries on
	await expect(page.getByText('Your release is paused, with everything done so far kept. Your AI needs you to sign in again. Sign in, then press Carry on.'))
		.toBeVisible({ timeout: 600_000 });
	expect(await releaseState(request)).toMatchObject({ outcome: 'paused', stage: 'clean_code', status: 'signed_out' });
	await page.getByRole('button', { name: 'Carry on' }).click();
	await expect(progress.locator('.release-progress-stage')).toHaveText('Stage 2 of 4: Making your change again, cleanly',
		{ timeout: 30_000 });
	await expect(progress.locator('.release-stage-done')).toHaveText(['✓ Tests']);

	// Made again cleanly, so the person tries it in final review, before it is attacked
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'ready', stage: 'review' });
	await expect(page.getByText(READY)).toBeVisible();
	// Its progress is still shown, greyed half way, waiting for the person to carry it on
	await expect(progress.locator('.release-progress-stage')).toHaveText('Final review, before stage 3 of 4');
	await expect(progress.locator('.release-elapsed')).toHaveText('Waiting for you');
	await expect(progress.getByRole('progressbar', { name: 'Waiting for you to continue the release' }))
		.toHaveAttribute('aria-valuenow', '50');
	await expect(progress.locator('.release-stage-done')).toHaveText(['✓ Tests', '✓ Made cleanly']);
	// Told what to do, as the person must act
	await expect(page.locator('.ai-answer', { hasText: FINAL_REVIEW })).toHaveCount(1);
	expect((await projects(request)).change).toEqual({ stage: 'releasing', id, building: false, joining: false });
	// What the AI said in each step, in the conversation as any answer is
	for (const said of ['I wrote a test of the greeting.', 'I made the change again cleanly.']) {
		await expect(page.locator('.ai-answer', { hasText: said })).toHaveCount(1);
	}
	{
		const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		// The tests were not written again once carried on
		expect(turns.filter((turn) => turn.text.includes('the tests stage')).map((turn) => turn.rule)).toEqual(['tests']);
		expect(turns.filter((turn) => turn.text.includes('the clean code stage')).map((turn) => turn.rule)).toEqual(['signed out', 'clean']);
		expect(turns.filter((turn) => turn.rule === 'security'), 'Not attacked before the person says').toHaveLength(0);
	}
	if (DEV) {
		const named = join(DEV, NAMED);
		// The tests, on the change's branch after all that was tried
		expect(git(named, 'log', '-1', '--format=%s|%(trailers:key=Release-Stage,valueonly)', `change/${id}`))
			.toEqual([`Write the tests of the change ${id}|tests`]);
		expect(git(named, 'rev-parse', `change/${id}~1`)).toEqual([prototype]);
		// The release branch holds the change made again, and none of the prototype's commits
		expect(git(named, 'branch', '--show-current')).toEqual(['release']);
		expect(git(named, 'log', '--format=%s', 'main..release'))
			.toEqual([`Make the change ${id} again cleanly`, `Release the change ${id}`]);
		// The tests as written
		expect(git(named, 'diff', '--name-status', `change/${id}`, 'release', '--', 'tests')).toEqual([]);
		expect(readFileSync(join(named, WELCOME_TEST.path), 'utf8')).toBe(WELCOME_TEST.content);
		const changeFolder = join(named, 'changes', id);
		expect(JSON.parse(readFileSync(join(changeFolder, 'release.json'), 'utf8')).summary)
			.toBe('Customers are greeted good morning, and can sign in.');
		expect(JSON.parse(readFileSync(join(changeFolder, 'quality.json'), 'utf8')).version).toBe(1);
		expect(readFileSync(join(named, GREETING), 'utf8')).toContain(GOOD_MORNING);
		// Made again with all the prototype changed, its name and sign in too
		expect(readFileSync(join(named, 'app', 'pom.xml'), 'utf8')).toContain(`<application>${NAMED}</application>`);
		expect(readFileSync(join(named, 'app', 'pom.xml'), 'utf8')).toContain('<artifactId>officecloud_cognito</artifactId>');
		expect(readFileSync(join(named, 'app', 'pom.xml'), 'utf8')).toContain('<artifactId>officeauthentication_password</artifactId>');
	}

	// Final review: the release's figures, then a small fix asked for, which is checked, not attacked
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
	const attack = attackRule(id, [{
		issue: 'Who is signed in might be told to a person signed out', where: 'GET /api/auth/me',
		severity: 'medium', fixed: true, test: SECURITY_TEST.path
	}], [SECURITY_TEST]);
	await control(request, '/rules', {
		rules: [{
			name: 'heading',
			match: 'welcome on the page',
			reply: 'I changed the heading. {mcp}',
			writeFiles: [{ path: SIGN_IN_PAGE, content: released.replace(HEADING, SHOP_HEADING) },
				{ path: HOME_TEST, content: homeTest.replace(HEADING_TESTED, SHOP_HEADING_TESTED) }],
			mcp: [{ name: 'build', arguments: {} }]
		}, attack, ...RULES]
	});
	const readyRun = (await releaseState(request)).run;
	const candidate = DEV ? git(join(DEV, NAMED), 'rev-parse', 'HEAD')[0] : '';
	await send(page, 'Please say welcome on the page');
	await answeredThenChecked(page, request, /^I changed the heading\./);
	{
		const ended = await nextRunEnded(request, readyRun);
		// What the fix changed, named should it not pass
		const fixed = DEV ? git(join(DEV, NAMED), 'diff', '--numstat', candidate, 'HEAD', '--', '.', ':!changes').join('\n') : '';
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
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'log', '--format=%s|%(trailers:key=Release-Stage,valueonly)', '-2', 'release')).toEqual([
			`Check the fixes of the change ${id} in final review|review`,
			`Prompt 0008 of the change ${id}|`
		]);
	}

	// Looks good, so it is attacked once, then goes live, and the page is ready for the next change
	const reviewedRun = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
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
	if (DEV) {
		// main changes only once live
		const named = join(DEV, NAMED);
		expect(git(named, 'log', '--format=%s', 'main')).not.toContain(`Go live with the change ${id}`);
		expect(git(named, 'branch', '--show-current')).toEqual(['release']);
	}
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
	expect(await awsSignIn(request)).toMatchObject({ accountPlan: 'FREE', planAsked: 1 });

	// Never asked again by itself, only when the person says it is upgraded
	await page.waitForTimeout(5_000);
	expect((await awsSignIn(request)).planAsked, 'No polling').toBe(1);

	// Continued before upgrading, so told again
	await continueRelease.click();
	await expect.poll(async () => (await awsSignIn(request)).planAsked, { timeout: 60_000 }).toBe(2);
	await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 60_000 }).toBe('paused');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', status: 'free_account_plan' });
	await expect(continueRelease).toBeVisible();
	await expect(page.locator('.ai-answer', { hasText: GUIDE }), 'Guided again').toHaveCount(2, { timeout: 60_000 });

	// Upgraded in AWS, so going live carries on, setting up the release pipeline,
	// not yet in the account, with nothing asked
	await request.post(`${AWS_CONTROL}/control/upgrade`);
	await continueRelease.click();
	// Going live's steps counted as one, the pipeline's parts set up and the deploy's steps together
	await expect(progress.locator('.parts-made')).toHaveText(/^\d+ of \d+ steps done$/, { timeout: 120_000 });

	// Set up, then its code is kept in AWS, which puts it live, in the stand in
	// for CodePipeline, deploying with the release pipeline's build image
	expect(await nextRunEnded(request, reviewedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	expect(await awsSignIn(request)).toMatchObject({ opened: 2, sessions: 2, rootSessions: 1, accountPlan: 'PAID', planAsked: 3 });
	await expect(page.getByRole('button', { name: "Open AWS's sign in again" })).toHaveCount(0);
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	const live = (await (await request.get(`${ASSISTANT}/api/release/live`)).json()) as { address: string; administratorNeeded: boolean };
	expect(live, 'Sign in was added, with no administrator yet, served as deployed, as AWS Emulator has no hosting')
		.toEqual({ address: LIVE_ADDRESS, administratorNeeded: true });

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
		.toEqual({ address: live.address, administratorNeeded: false });
	{
		// Never given the AI
		const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
		expect(said).not.toContain(ADMINISTRATOR.password);
	}
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	await expect(page.getByRole('button', { name: 'Release' })).toHaveCount(0);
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
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'branch', '--show-current')).toEqual(['main']);
		// Merged into main only once live, then where it is live kept in
		// live.json, the address the stand in for CodePipeline serves it at
		expect(git(named, 'log', '-2', '--format=%s')).toEqual([`Live at ${LIVE_ADDRESS}`, `Go live with the change ${id}`]);
		expect(JSON.parse(readFileSync(join(named, 'live.json'), 'utf8')).address).toBe(LIVE_ADDRESS);
		// The change made again, the person's fix, the security stage's, then
		// where it runs, set from the person's time zone
		const released = git(named, 'log', '--format=%s', '-5', 'HEAD^^2');
		expect(released[0]).toMatch(/^Run the application in [a-z]{2}(-[a-z]+)+-[0-9]+$/);
		expect(released.slice(1)).toEqual([
			`Fix what the security check of the change ${id} found`,
			`Check the fixes of the change ${id} in final review`,
			`Prompt 0008 of the change ${id}`,
			`Make the change ${id} again cleanly`
		]);
		expect(git(named, 'branch', '--list', 'release')).toEqual([]);
		// The tests as written, with the heading's and the security stage's
		expect(git(named, 'diff', '--name-status', `change/${id}`, 'HEAD', '--', 'tests'))
			.toEqual([`A\t${SECURITY_TEST.path}`, `M\t${HOME_TEST}`].sort());
		expect(JSON.parse(readFileSync(join(named, 'changes', id, 'security.json'), 'utf8')).findings).toHaveLength(1);
		expect(readFileSync(join(named, SIGN_IN_PAGE), 'utf8')).toContain(SHOP_HEADING);
	}
	// Started again for the person as it went live
	await tried(page, request, GOOD_MORNING);
	const keptBefore = DEV ? usageLines(NAMED, first.change.id, '0008').length : 0;

	// Asking for more starts a change, with the lighter questions, in a new
	// conversation the request is carried into
	await control(request, '/rules', {
		rules: [{ name: 'more', match: 'opening hours', reply: 'Which days should the opening hours show?' }, ...RULES]
	});
	// Nothing is built, so it keeps running through the turn, then starts again
	// as the change's questions are written into the project
	await sendLeavingRunning(page, request, 'Please show our opening hours');
	await answered(page, request, 'Which days should the opening hours show?');
	await expect(liveShown, 'Gone, as the next change started').toHaveCount(0);
	// Shown once, though carried into the new conversation
	await expect(page.locator('.person-said', { hasText: 'Please show our opening hours' })).toHaveCount(1);
	// With the AI's guiding twice, and its advice, while going live
	await expect(page.locator('.ai-answer')).toHaveCount(21);

	// Tried again, as released, so what the person does before the next
	// change's first prompt belongs to the released change's last prompt
	await tried(page, request, GOOD_MORNING);
	if (DEV) {
		await expect.poll(() => usageLines(NAMED, first.change.id, '0008').length, { timeout: 120_000 })
			.toBeGreaterThan(keptBefore);
		const last = usageLines(NAMED, first.change.id, '0008').at(-1)!;
		expect([last.change, last.prompt]).toEqual([first.change.id, '0008']);
	}
	const next = (await projects(request)).change;
	expect(next).toEqual({ stage: 'gathering', id: expect.stringMatching(CHANGE_ID), building: false, joining: false });
	expect(next.id).not.toBe(first.change.id);
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'branch', '--show-current')).toEqual([`change/${next.id}`]);
		expect(JSON.parse(readFileSync(join(named, 'changes', next.id, 'questions.json'), 'utf8')).set).toBe('change');
	}
	const turns = (await (await request.get(`${CONTROL}/record`)).json()).turns;
	expect(turns[turns.length - 1].text).toBe('Please show our opening hours');
	expect(turns[turns.length - 1].session, 'In the new change\'s conversation').not.toBe(turns[turns.length - 2].session);
});

test('releases a change only once its release passes, going back otherwise', async ({ page, request }) => {
	test.setTimeout(3_600_000);
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	const id = (await projects(request)).change.id;
	expect((await projects(request)).change).toEqual({ stage: 'gathering', id, building: false, joining: false });
	if (DEV) {
		expect(git(join(DEV, NAMED), 'show', `main:${STORE}`).join('\n') + '\n', 'Live with sign in').toBe(STORE_LIVE);
	}

	// The change's lighter questions answered, then the words changed, only how it looks
	await control(request, '/rules', {
		rules: [
			{
				name: 'requirements',
				match: 'monday to friday',
				reply: 'Thank you. I have what I need to change it.',
				writeFiles: [{ path: `changes/${id}/requirements.json`, content: requirements('change') }]
			},
			{
				// The change's first build, started once its requirements are written
				name: 'kinder',
				match: 'Build what the requirements ask for.',
				mode: 'exact',
				delaySeconds: 30,
				reply: 'I changed the words. {mcp}',
				// From the page as it went live, with its heading fixed in final
				// review, and the words kept beside the shop's name, a field added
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
	// Its first build starts at once, without the person saying anything
	await expect(page.getByRole('progressbar', { name: 'OfficeAssistant is working' })).toBeVisible();
	await answered(page, request, `I changed the words. Built ${NAMED}`);
	expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
	await tried(page, request, GOOD_MORNING);
	// What the change holds as Release is pressed. What the person did in the
	// window since is kept first, in the change's history, so its commit moves on.
	let prototype = '';
	const pressRelease = async () => {
		prototype = DEV ? git(join(DEV, NAMED), 'rev-parse', 'HEAD')[0] : '';
		await page.getByRole('button', { name: 'Release', exact: true }).click();
	};
	const asItWas = async () => {
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeVisible({ timeout: 600_000 });
		expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
		if (DEV) {
			const named = join(DEV, NAMED);
			expect(git(named, 'branch', '--show-current')).toEqual([`change/${id}`]);
			expect(git(named, 'diff', '--name-only', prototype, 'HEAD', '--', '.', ':!changes')).toEqual([]);
			expect(git(named, 'merge-base', '--is-ancestor', prototype, 'HEAD')).toEqual([]);
			expect(git(named, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':!.release')).toEqual([]);
			expect(git(named, 'branch', '--list', 'release')).toEqual([]);
		}
		await tried(page, request, GOOD_MORNING);
	};

	// The AI is busy, so the release waits, then asks again by itself. Its
	// tests then pass without the change, so test nothing of it, three times,
	// and the change goes back to being tried, as it was
	await control(request, '/rules', { rules: [{ name: 'busy', match: 'the tests stage', error: 'busy' }, ...RULES] });

	// Another computer is releasing another change, so the person is asked
	// first, and releases theirs in its place, taking the release branch
	const other = '2026-12-01T08-00-00Z';
	pipelineControl('hold-release', { change: other });
	const held = keptBranches().release;
	await pressRelease();
	await expect(page.getByText(/^Another change is being released, from this computer or another/))
		.toBeVisible({ timeout: 60_000 });
	expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
	expect(keptBranches().release, 'Left as it was').toBe(held);
	await page.getByRole('button', { name: 'Release mine in its place' }).click();
	await expect(page.getByText('Your AI is busy, so waiting a moment, then trying again.')).toBeVisible({ timeout: 120_000 });
	if (DEV) {
		expect(keptBranches().release, 'Taken by this change').toBe(git(join(DEV, NAMED), 'rev-parse', 'release')[0]);
	}
	await control(request, '/rules', {
		rules: [{ name: 'untested', match: 'the tests stage', reply: 'I wrote a test.', writeFiles: [UNCHANGED_TEST] }, ...RULES]
	});
	await expect(page.getByText('The last try did not pass, so trying again, 2 of 3.')).toBeVisible({ timeout: 600_000 });
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'tests', status: 'not_testing_change' });
	await expect(page.locator('.ai-error').last()).toHaveText(
		'The tests written did not test your change. Your change is back as it was, so you can keep trying it, then press Release again.');
	// Gone back, so the release branch is let go, for another to take
	expect(keptBranches().release).toBeUndefined();
	{
		const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		// Only this change's, as the first change's release is recorded too
		const tested = turns.filter((turn) => turn.text.includes(`Release the change ${id}: the tests stage`));
		expect(tested.map((turn) => turn.rule)).toEqual(['busy', 'untested', 'untested', 'untested']);
		expect(tested.at(-1)!.text)
			.toContain('The last try failed: not_testing_change');
	}
	await asItWas();

	// Paused as the AI is signed out, then cancelled, after a warning, so the
	// change is back as it was
	await control(request, '/rules', { rules: [{ name: 'signed out', match: 'the tests stage', error: 'signed_out' }, ...RULES] });
	await pressRelease();
	await expect(page.getByText(/^Your release is paused, with everything done so far kept\./)).toBeVisible({ timeout: 120_000 });
	await page.getByRole('button', { name: 'Cancel release' }).click();
	await expect(page.getByText('Cancel the release? Everything done so far is lost. Releasing again starts from the beginning, using your AI again for every step.'))
		.toBeVisible();
	await page.getByRole('button', { name: 'Yes, cancel the release' }).click();
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'cancelled' });
	await expect(page.locator('.ai-error').last()).toHaveText(
		'The release was cancelled. Your change is back as it was, so you can keep trying it, then press Release again.');
	await asItWas();

	// Made again cleanly, the shop's name is renamed in the key value store, so
	// what is already kept would no longer be read, three times, and the change
	// goes back to being tried, as it was. No check runs, as it is told first.
	await control(request, '/rules', {
		rules: [
			{
				name: 'looks only',
				match: 'the tests stage',
				reply: 'Only the words changed, so no test is needed.',
				writeFiles: [{ path: `changes/${id}/tests.json`, content: JSON.stringify({ version: 1, reason: 'looks_only' }) }]
			},
			{
				name: 'renamed',
				match: 'the clean code stage',
				reply: 'I made the change again cleanly, naming the shop\'s title.',
				writeFiles: [...madeAgain(NAMED, id), { path: STORE, content: STORE_RENAMED },
					releaseSummary(id, 'Kinder words when the shop can not be reached.')]
			},
			...RULES
		]
	});
	await pressRelease();
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'store_shape_changed' });
	await expect(page.locator('.ai-error').last()).toHaveText('Your change would stop your application reading what it already keeps.'
		+ ' Your change is back as it was, so you can keep trying it, then press Release again.');
	{
		const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		const cleaned = turns.filter((turn) => turn.text.includes(`Release the change ${id}: the clean code stage`));
		expect(cleaned.map((turn) => turn.rule)).toEqual(['renamed', 'renamed', 'renamed']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: store_shape_changed');
	}
	if (DEV) {
		expect(readFileSync(join(DEV, NAMED, STORE), 'utf8'), 'The prototype keeps the field added').toBe(STORE_ADDED);
	}
	await asItWas();

	// Only how it looks changed, so no test is needed, and it is in final review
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
	await pressRelease();
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'ready', stage: 'review' });
	await expect(page.getByText(READY)).toBeVisible();
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'log', '--format=%s', 'main..release'))
			.toEqual([`Make the change ${id} again cleanly`, `Release the change ${id}`]);
		expect(JSON.parse(readFileSync(join(named, 'changes', id, 'tests.json'), 'utf8')).reason).toBe('looks_only');
		expect(readFileSync(join(named, SIGN_IN_PAGE), 'utf8')).toContain(KINDER);
		expect(existsSync(join(named, UNCHANGED_TEST.path))).toBe(false);
	}
	// A fix in final review renaming the shop's name in the key value store is
	// within the limit, but would stop what is already kept being read, so it
	// goes back to being tried with its fixes, the AI not asked to fix it
	await control(request, '/rules', {
		rules: [{
			name: 'title',
			match: 'call the shop\'s name its title',
			reply: 'I named the shop\'s title. {mcp}',
			writeFiles: [{ path: STORE, content: STORE_RENAMED }],
			mcp: [{ name: 'build', arguments: {} }]
		}, ...RULES]
	});
	{
		const titledRun = (await releaseState(request)).run;
		await send(page, 'Please call the shop\'s name its title');
		await answeredThenChecked(page, request, /^I named the shop's title\./);
		expect(await nextRunEnded(request, titledRun))
			.toMatchObject({ outcome: 'went_back', stage: 'review', status: 'store_shape_changed' });
	}
	await expect(page.locator('.ai-error').last()).toHaveText('Your change would stop your application reading what it already keeps. '
		+ 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.');
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id, building: false, joining: false });
	{
		const turns: { text: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		expect(turns.filter((turn) => turn.text.includes(`Release the change ${id}: final review`)), 'Not the AI\'s to fix')
			.toHaveLength(0);
	}
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'branch', '--show-current')).toEqual([`change/${id}`]);
		expect(git(named, 'log', '-1', '--format=%s')).toEqual([`Take the release candidate of the change ${id} back to prototyping`]);
		expect(readFileSync(join(named, STORE), 'utf8'), 'The fix is kept').toBe(STORE_RENAMED);
	}

	// The name put back while prototyping, it is in final review again
	await control(request, '/rules', {
		rules: [{
			name: 'name',
			match: 'keep the shop\'s name',
			reply: 'I kept the shop\'s name. {mcp}',
			writeFiles: [{ path: STORE, content: STORE_ADDED }],
			mcp: [{ name: 'build', arguments: {} }]
		}, ...RULES]
	});
	await send(page, 'Please keep the shop\'s name as it was');
	await answered(page, request, `I kept the shop's name. Built ${NAMED}`);
	await tried(page, request, GOOD_MORNING);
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
	await pressRelease();
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'ready', stage: 'review' });

	// Fixes over the limit go back to being tried, with the release and its fixes
	await control(request, '/rules', {
		rules: [{
			name: 'hours',
			match: 'opening hours on the page',
			reply: 'I added the opening hours. {mcp}',
			writeFiles: [OPENING_HOURS],
			mcp: [{ name: 'build', arguments: {} }]
		}, ...RULES]
	});
	const readyRun = (await releaseState(request)).run;
	await send(page, 'Please add our opening hours on the page');
	await answeredThenChecked(page, request, /^I added the opening hours\./);
	expect(await nextRunEnded(request, readyRun))
		.toMatchObject({ outcome: 'went_back', stage: 'review', status: 'too_many_fixes' });
	await expect(page.locator('.ai-error').last()).toHaveText('Your fixes changed too much to go live safely. '
		+ 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.');
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id, building: false, joining: false });
	if (DEV) {
		const named = join(DEV, NAMED);
		expect(git(named, 'branch', '--show-current')).toEqual([`change/${id}`]);
		expect(git(named, 'branch', '--list', 'release')).toEqual([]);
		expect(git(named, 'log', '-1', '--format=%s')).toEqual([`Take the release candidate of the change ${id} back to prototyping`]);
		expect(readFileSync(join(named, OPENING_HOURS.path), 'utf8')).toBe(OPENING_HOURS.content);
		expect(readFileSync(join(named, SIGN_IN_PAGE), 'utf8')).toContain(KINDER);
	}

	// Released again, it is attacked once the person says it looks good, then goes live
	await tried(page, request, GOOD_MORNING);
	await control(request, '/rules', {
		rules: [
			{
				name: 'looks only',
				match: 'the tests stage',
				reply: 'Only how it looks changed, so no test is needed.',
				writeFiles: [{ path: `changes/${id}/tests.json`, content: JSON.stringify({ version: 1, reason: 'looks_only' }) }]
			},
			{
				name: 'clean',
				match: 'the clean code stage',
				reply: 'I made the change again cleanly.',
				writeFiles: [...madeAgain(NAMED, id), releaseSummary(id, 'Kinder words, and the opening hours.')]
			},
			attackRule(id, [], []),
			...RULES
		]
	});
	await pressRelease();
	expect(await releaseEnded(request)).toMatchObject({ outcome: 'ready', stage: 'review' });
	await expect(page.locator('.review-figures')).toHaveText(/^No test was needed, as only how it looks changed\./);
	const reviewedRun = (await releaseState(request)).run;
	const signIns = await awsSignIn(request);

	// The person deleted the code's repository in AWS, so it is made again from
	// this computer as the change goes live
	pipelineControl('delete-repository');

	// Its first deploy fails in AWS, so the AI looks into it, finds something in
	// the account to change, and going live pauses for the person
	pipelineControl('fail-next');
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('in_aws');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', attempt: 1 });
	await expect(page.locator('.ai-answer', { hasText: LOOKED_INTO })).toHaveCount(1, { timeout: 30_000 });
	await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible();
	await noMockFailures(request);
	const lock = keptBranches().release;
	expect(lock, 'Held in AWS').toBeDefined();
	if (DEV) {
		expect(lock, 'By this change').toBe(git(join(DEV, NAMED), 'rev-parse', 'release')[0]);
	}

	// OfficeAssistant starts again while paused, so the release is still paused
	// where it was. AWS Emulator starts again empty with it, unlike AWS, so the
	// code is kept again from this computer as it goes live.
	await startedAgain(request);
	await page.goto(ASSISTANT);
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', status: 'in_aws' });
	await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
	await expect(page.getByRole('button', { name: 'Release', exact: true })).toHaveCount(0);

	// Changed in AWS, so tried again, still the first try
	const pausedRun = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	// Still signed in to AWS, and live before, so it went live with nothing
	// asked, the account not checked again. The session may have been
	// refreshed by itself, which asks nothing of the person.
	const { sessions: _before, ...asked } = signIns;
	const { sessions: _after, ...askedNow } = await awsSignIn(request);
	expect(askedNow).toEqual(asked);
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	// AWS Emulator started again empty, so its sign in's users were made again
	// with none, and the first administrator is asked for again
	const administrator = page.locator('.first-administrator');
	await expect(administrator).toBeVisible();
	await administrator.getByLabel('User name').fill(ADMINISTRATOR.username);
	await administrator.getByLabel('Password, at least 12 characters').fill(ADMINISTRATOR.password);
	await administrator.getByLabel('Password again').fill(ADMINISTRATOR.password);
	await administrator.getByRole('button', { name: 'Add' }).click();
	await expect(administrator).toHaveCount(0, { timeout: 600_000 });
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	if (DEV) {
		expect(readFileSync(join(DEV, NAMED, OPENING_HOURS.path), 'utf8')).toBe(OPENING_HOURS.content);
		// The field added went live, keeping what was there
		expect(git(join(DEV, NAMED), 'show', `main:${STORE}`).join('\n') + '\n').toBe(STORE_ADDED);
		// Kept again from this computer, with what went live, and the release branch let go
		const kept = keptBranches();
		expect(kept.main).toBe(git(join(DEV, NAMED), 'rev-parse', 'main')[0]);
		expect(kept.release).toBeUndefined();
	}
});

test('keeps the person\'s data in the database as the application changes, going back otherwise', async ({ page, request }) => {
	test.skip(!DEV, 'Needs the folder of the projects');
	test.setTimeout(7_200_000);
	const named = join(DEV as string, NAMED);
	const back = 'Your change is back as it was, so you can keep trying it, then press Release again.';
	const reviewedBack = 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.';
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	expect((await projects(request)).change, 'Released before').toMatchObject({ stage: 'released' });

	// The database is added, with the shop's products, its first migration and
	// its seed data, then released through the release pipeline already there
	const first = await startChange(page, request, 'Please keep our products in a database', {
		reply: 'I keep your products in a database.',
		files: DATABASE_FILES,
		mcp: [{ name: 'live_migrations', arguments: {} }, { name: 'add_component', arguments: { name: 'database' } },
			{ name: 'build', arguments: {} }]
	});
	expect((await calls(request, 'made'))[0], 'Nothing live yet, so every migration is its own')
		.toEqual(['live_migrations', 'no_database', false]);
	expect(localProducts().map((product) => product.name), 'Seeded when run locally').toEqual(['Bread', 'Cake']);
	await control(request, '/rules', {
		rules: releaseRules(first, [productsTest(['Bread', 'Cake']), testsProducts(SEED_FIRST)], madeAgain(NAMED, first), 'The shop keeps its products.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	// Its administrator kept, so none is asked for
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	await expect(page.locator('.first-administrator')).toHaveCount(0);
	// Migrated in AWS, where the seed data never goes, and the history kept
	// with the checksum Flyway gave it
	expect(liveMigrations()).toEqual(['V1__create_product.sql']);
	expect(liveDatabase('SELECT count(*) FROM product'), 'No seed data').toEqual(['0']);
	expect(keptLive()).toEqual([expect.objectContaining({ script: 'V1__create_product.sql', checksum: flywayChecksum(V1_CONTENT) })]);
	expect(onMain(V1)).toBe(V1_CONTENT);
	// People use it, so the shop keeps a product of its own, with a note
	liveDatabase("INSERT INTO product (id, name, note) VALUES ('00000000-0000-0000-0000-0000000000aa', 'Scones', 'With jam')");

	// The next change adds a price in a second migration, keeping the seed data
	// matching, and stops mapping the note, which stays in the table
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const second = await startChange(page, request, 'Please show what each product costs', {
		reply: 'I added the prices.',
		files: [PRODUCT_PRICED, V2, SEED_PRICED],
		mcp: [{ name: 'live_migrations', arguments: {} }, { name: 'build', arguments: {} }]
	});
	// Told the first migration is live, from live.json on main, with no AWS sign in
	expect((await calls(request, 'made'))[0]).toEqual(['live_migrations', 'live', false]);
	expect(await mcpContent(request, 'made', 'live_migrations')).toContain('V1__create_product.sql');
	expect(localProducts().find((product) => product.name === 'Bread')?.price).toBe(4.5);

	// The person gives the price list and order form they already use, so what
	// is built matches how they work
	await giveExamples(page, request, second);

	// Made again cleanly with the first migration changed, which the live
	// database can not follow, three times, telling the AI which, before any
	// check runs
	await control(request, '/rules', {
		rules: releaseRules(second, [PRICES_TEST, testsProducts(SEED_PRICED.content)], madeAgainWith(second, [V1_CHANGED]), 'Each product says what it costs.',
			[], [{ name: 'live_migrations', arguments: {} }])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
		.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'migration_changed' });
	// Told what is live as read from AWS as the release started, so the AI
	// changing the first migration all the same is caught
	expect(await calls(request, 'clean')).toEqual([['live_migrations', 'live', false]]);
	expect(await mcpContent(request, 'clean', 'live_migrations')).toContain('V1__create_product.sql');
	await expect(page.locator('.ai-error').last())
		.toHaveText(`Your change would change how your live application's database was already set up. ${back}`);
	{
		const cleaned = await cleanCodeTurns(request, second);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: migration_changed');
		expect(cleaned.at(-1)!.text).toContain('Migration V1__create_product.sql was changed.');
	}
	await tried(page, request, GOOD_MORNING);

	// Made again cleanly with the note removed in the same release that stops
	// mapping it, so the code that is live would fail part way, three times
	await control(request, '/rules', {
		rules: releaseRules(second, [PRICES_TEST, testsProducts(SEED_PRICED.content)], madeAgainWith(second, [V3]), 'Each product says what it costs.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
		.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'schema_cleaned_too_soon' });
	await expect(page.locator('.ai-error').last()).toHaveText('Your change would remove from your database what your live '
		+ `application still uses, while it is being replaced. ${back}`);
	{
		const cleaned = (await cleanCodeTurns(request, second)).slice(3);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: schema_cleaned_too_soon');
		expect(cleaned.at(-1)!.text).toContain('After migration V3__remove_product_note.sql, the code that is live no longer matches the database');
	}
	expect(liveMigrations(), 'Nothing applied').toEqual(['V1__create_product.sql']);
	await tried(page, request, GOOD_MORNING);

	// Made again cleanly as prototyped, so it goes live, the note kept, with the shop's own product
	await control(request, '/rules', {
		rules: releaseRules(second, [PRICES_TEST, testsProducts(SEED_PRICED.content)], madeAgain(NAMED, second), 'Each product says what it costs.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	expect(liveMigrations()).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql']);
	expect(liveColumns()).toEqual(['id', 'name', 'note', 'price']);
	expect(liveDatabase("SELECT name, note FROM product WHERE name = 'Scones'")).toEqual(['Scones|With jam']);
	expect(onMain(V1), 'The first migration as it went live').toBe(V1_CONTENT);
	expect(onMain(V2.path)).toBe(V2.content);
	expect(keptLive().map((applied) => applied.script)).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql']);

	// The next change removes the note, now the code that is live no longer
	// maps it, and adds a gift card in a migration of data only. The shop
	// already keeps a product with the gift card's id, so its migration fails
	// in AWS, after the note's migration applied.
	liveDatabase(`INSERT INTO product (id, name) VALUES ('${TAKEN_ID}', 'Gift voucher')`);
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const third = await startChange(page, request, 'Please sell gift cards, and stop keeping notes', {
		reply: 'I added the gift card.',
		files: [V3, giftCard('V4__add_gift_card.sql', TAKEN_ID), SEED_NO_NOTE],
		mcp: [{ name: 'build', arguments: {} }]
	});
	expect(localProducts().map((product) => product.name)).toEqual(['Bread', 'Cake', 'Gift card']);
	// The files' summaries went live with the change that was given them, so
	// this change's AI finds what each showed, without the files
	expect(JSON.parse(onMain(`changes/${second}/requirements.json`) ?? '{}').files.map((file: { name: string }) => file.name))
		.toEqual([PRICE_LIST, ORDER_FORM]);
	expect(JSON.parse(readFileSync(join(named, 'changes', second, 'requirements.json'), 'utf8')).files[0].holds)
		.toBe(SUMMARIES[PRICE_LIST].holds);
	expect(commitsOf(named, '.examples'), 'Never committed, nor released').toEqual([]);
	const tests = [productsTest(['Bread', 'Cake', 'Gift card']), testsProducts(SEED_NO_NOTE.content)];
	const inChange = {
		name: 'in change',
		match: "The release pipeline's run in the person's AWS account failed",
		reply: 'The gift card\'s migration adds a product by an id the shop already keeps. It needs changing.',
		writeFiles: [{ path: '.release/going-live.json', content: JSON.stringify({ reason: 'in_change' }) }]
	};
	await control(request, '/rules', {
		rules: releaseRules(third, tests, madeAgain(NAMED, third), 'Gift cards are sold.', [inChange])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'deploy_failed' });
	await expect(page.locator('.ai-error').last())
		.toHaveText(`Your application could not be put on AWS, so it stays as it was. ${reviewedBack}`);
	// The live code keeps running on what applied, the note gone, the shop's products kept
	expect(liveMigrations()).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql']);
	expect(liveColumns()).toEqual(['id', 'name', 'price']);
	expect(liveDatabase('SELECT name FROM product ORDER BY name')).toEqual(['Gift voucher', 'Scones']);
	// The release branch let go, so only the migration the database reached is
	// put on main, for the next release to follow
	expect(keptBranches().release).toBeUndefined();
	expect(onMain(V3.path)).toBe(V3.content);
	expect(onMain(`${MIGRATIONS}/V4__add_gift_card.sql`)).toBeNull();
	expect(git(named, 'log', '-2', '--format=%s', 'main')).toEqual(['The database that is live is at V3__remove_product_note.sql',
		`Keep the migration V3__remove_product_note.sql, applied by the release of the change ${third}`]);
	expect(keptLive().map((applied) => applied.script), 'So prototyping keeps it, without AWS')
		.toEqual(['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql']);
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'prototyping', id: third, building: false, joining: false });
	await tried(page, request, GOOD_MORNING);

	// Made again cleanly with the note's migration edited. No code that went
	// live has it, but the live database applied it, so it can never change,
	// and the AI is told so, three times
	await control(request, '/rules', {
		rules: releaseRules(third, tests, madeAgainWith(third, [V3_EDITED]), 'Gift cards are sold.', [],
			[{ name: 'live_migrations', arguments: {} }])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
		.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'migration_changed' });
	expect(await mcpContent(request, 'clean', 'live_migrations'), 'Read from AWS, though it never went live')
		.toContain('V3__remove_product_note.sql');
	await expect(page.locator('.ai-error').last())
		.toHaveText(`Your change would change how your live application's database was already set up. ${back}`);
	{
		const cleaned = (await cleanCodeTurns(request, third)).slice(-3);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: migration_changed');
		expect(cleaned.at(-1)!.text).toContain('Migration V3__remove_product_note.sql was changed.');
	}
	expect(liveMigrations(), 'Nothing applied').toEqual(['V1__create_product.sql', 'V2__add_product_price.sql',
		'V3__remove_product_note.sql']);
	expect(onMain(V3.path), 'As the database applied it').toBe(V3.content);
	await tried(page, request, GOOD_MORNING);

	// The gift card gets its own id, which was never applied, so may change,
	// and the release checks through the note's migration already applied
	await changePrototype(page, request, 'Please give the gift card its own id', [giftCard('V4__add_gift_card.sql', GIFT_CARD_ID)]);
	await control(request, '/rules', {
		rules: releaseRules(third, tests, madeAgain(NAMED, third), 'Gift cards are sold.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });

	// Another computer releases a migration first, while this change is in
	// final review, so it is found under the release branch lock
	expect(flywayChecksum(V2.content), 'As Flyway works it out').toBe(keptLive()[1].checksum);
	liveDatabase(COLOUR.content.split('\n').filter((line) => !line.startsWith('--')).join(' '));
	liveDatabase('INSERT INTO flyway_schema_history (installed_rank, version, description, type, script, checksum, installed_by,'
		+ ` execution_time, success) SELECT max(installed_rank) + 1, '5', '${COLOUR.description}', 'SQL', '${COLOUR.script}',`
		+ ` ${flywayChecksum(COLOUR.content)}, 'admin', 1, true FROM flyway_schema_history`);
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'migration_missing' });
	await expect(page.locator('.ai-error').last()).toHaveText('Another release changed your database since your change was checked, '
		+ `so it was not put live. ${reviewedBack}`);
	expect(liveDatabase(`SELECT count(*) FROM product WHERE id = '${GIFT_CARD_ID}'`), 'Never deployed').toEqual(['0']);
	await tried(page, request, GOOD_MORNING);

	// Made again cleanly with the other computer's migration, and the gift
	// card's after it, so it goes live
	await control(request, '/rules', {
		rules: releaseRules(third, tests, madeAgainWith(third, [{ path: COLOUR.path, content: COLOUR.content }, giftCard('V6__add_gift_card.sql', GIFT_CARD_ID)],
			[`${MIGRATIONS}/V4__add_gift_card.sql`]), 'Gift cards are sold.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	expect(liveMigrations()).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql',
		COLOUR.script, 'V6__add_gift_card.sql']);
	expect(liveDatabase('SELECT name FROM product ORDER BY name')).toEqual(['Gift card', 'Gift voucher', 'Scones']);
	expect(onMain(COLOUR.path)).toBe(COLOUR.content);
	expect(onMain(`${MIGRATIONS}/V4__add_gift_card.sql`)).toBeNull();
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });

	// The next change adds a gift hamper. Its deploy migrates the live
	// database, then fails in AWS before any stack changes, so the code that is
	// live keeps running on what migrated, and going live pauses for the person
	const fourth = await startChange(page, request, 'Please sell gift hampers', {
		reply: 'I added the gift hamper.',
		files: [HAMPER],
		mcp: [{ name: 'build', arguments: {} }]
	});
	expect(localProducts().map((product) => product.name)).toEqual(['Bread', 'Cake', 'Gift card', 'Gift hamper']);
	await control(request, '/rules', {
		rules: releaseRules(fourth, [productsTest(['Bread', 'Cake', 'Gift card', 'Gift hamper']), testsProducts(SEED_NO_NOTE.content)],
			madeAgain(NAMED, fourth), 'Gift hampers are sold.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	const wentLive = git(named, 'rev-parse', 'main')[0];
	pipelineControl('fail-after-migrating-next');
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('in_aws');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused' });
	await expect(page.locator('.ai-answer', { hasText: LOOKED_INTO }).last()).toBeVisible({ timeout: 30_000 });
	const migrated = ['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql', COLOUR.script,
		'V6__add_gift_card.sql', HAMPER.script];
	expect(liveMigrations(), 'Migrated before the stacks').toEqual(migrated);
	expect(liveDatabase('SELECT name FROM product ORDER BY name')).toEqual(['Gift card', 'Gift hamper', 'Gift voucher', 'Scones']);
	expect(git(named, 'rev-parse', 'main')[0], 'Not live, so main is as it was').toBe(wentLive);
	expect(onMain(HAMPER.path)).toBeNull();

	// Changed in AWS, so tried again: checked again against the database, its
	// own migration already applied, and put live, migrating nothing again
	const pausedRun = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Try again', exact: true }).click();
	expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	expect(liveMigrations(), 'Applied once').toEqual(migrated);
	expect(onMain(HAMPER.path)).toBe(HAMPER.content);
	expect(keptLive().map((applied) => applied.script)).toEqual(migrated);
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
});

/** Where the application's window shows it while it is tried. */
const APP_WINDOW = 'https://localhost:8443';

/** Ports the browsers of the application's window and of the web window are reached on. */
const APP_BROWSER = '9222';
const WEB_BROWSER = '9223';

/** The sign in pages the AI makes, with the providers, and first a forgotten password. */
const ACCOUNTS = filesOf(join(here, 'google'));
const PROVIDERS = filesOf(join(here, 'providers'));
const GOOGLE_ONLY = filesOf(join(here, 'google-only'));

/** The seed user's new password, once reset, which the AI never sees. */
const NEW_PASSWORD = 'a-new-password-for-alice';

/** What the AI says once going live waits for Google's and Facebook's secrets. */
const SECRETS_GUIDE = 'Set up Google and Facebook in the web window, then type each secret on this page.';

/** Each secret the person types while going live, by what the page says of it. Made up, as the stand ins need none real. */
const PROVIDER_SECRETS: [string, string][] = [
	['The Client ID of the OAuth client', 'google-client-id-typed-by-the-person'],
	['The Client secret of the same OAuth client', 'google-client-secret-typed-by-the-person'],
	['The App ID, under App settings', 'facebook-app-id-typed-by-the-person'],
	['The App secret, under App settings', 'facebook-app-secret-typed-by-the-person']
];

/** The tests of each change, failing without it, as the tests stage needs. */
const PROVIDERS_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('people sign in with Google or Facebook', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Facebook' })).toBeVisible();
});
`
};
const GOOGLE_ONLY_TEST = {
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
function windowAccount(...args: string[]) {
	execFileSync('docker', ['cp', join(here, 'window-account.cjs'), `${CONTAINER}:/tmp/window-account.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/window-account.cjs', ...args));
}

/** The sign in live in AWS: each user pool, each provider, the people, and the names of the secrets kept. */
function signInLive(): { pools: string[]; providers: string[]; users: string[]; secrets: string[] } {
	return JSON.parse(pipelineControl('signin'));
}

test('signs people in with Google and Facebook, each set up while going live, and resets a forgotten password', async ({ page, request }) => {
	test.skip(!DEV, 'Needs the folder of the projects');
	test.setTimeout(3_600_000);
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	expect((await projects(request)).change, 'Released before').toMatchObject({ stage: 'released' });
	expect(signInLive().providers, 'Only a password before').toEqual([]);

	// The AI lists the plug ins and adds Google's and Facebook's, giving the
	// domain they share, with a page to reset a forgotten password
	const id = await startChange(page, request, 'Please let people sign in with Google and Facebook', {
		reply: 'I added sign in with Google and Facebook.',
		files: ACCOUNTS,
		mcp: [{ name: 'list_components', arguments: {} }, { name: 'add_component', arguments: { name: 'google' } },
			{ name: 'add_component', arguments: { name: 'facebook' } },
			{ name: 'provide', arguments: { component: 'google', need: 'domain', value: 'welcome-shop' } },
			{ name: 'build', arguments: {} }]
	});
	{
		const made = await calls(request, 'made');
		expect(made.map(([name, , failed]) => [name, failed])).toEqual([['list_components', false], ['add_component', false],
			['add_component', false], ['provide', false], ['build', false]]);
		expect(made.slice(1, 4).map(([, status]) => status)).toEqual(['added', 'added', 'saved']);
	}
	{
		// Never a real secret while prototyping, nor one to give
		const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
		expect(said).not.toContain('typed-by-the-person');
	}

	// Tried in the application's window, through the page standing in for each
	// provider, offering the seed users, so nothing goes to Google or Facebook
	expect(windowAccount('provider', APP_BROWSER, APP_WINDOW, 'Google', 'alice', 'alice'))
		.toEqual({ offered: ['Continue as alice'], signedInAs: 'alice', at: APP_WINDOW });
	expect(windowAccount('provider', APP_BROWSER, APP_WINDOW, 'Facebook', 'alice', 'alice'))
		.toEqual({ offered: ['Continue as alice'], signedInAs: 'alice', at: APP_WINDOW });

	// The person forgot their password, so resets it with the code emailed,
	// read on the page standing in for email
	expect(windowAccount('reset', APP_WINDOW, 'alice', NEW_PASSWORD)).toEqual({ mailbox: 'Email', codeRead: true, signedIn: true });

	// Then signing in by password is taken away, so people sign in only with Google or Facebook
	await control(request, '/rules', {
		rules: [{ name: 'providers', match: 'take away signing in with a password', reply: 'I took away signing in with a password. {mcp}',
			writeFiles: PROVIDERS, mcp: [{ name: 'remove_component', arguments: { name: 'password' } }, { name: 'build', arguments: {} }] },
		...RULES]
	});
	await sendWhileTrying(page, request, 'Please take away signing in with a password');
	await answered(page, request, new RegExp(`^I took away signing in with a password\\.[\\s\\S]*Built ${NAMED}$`));
	expect((await calls(request, 'providers')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
		.toEqual([['remove_component', 'removed', false], ['build', null, false]]);
	await tried(page, request, GOOD_MORNING);

	// Released, going live waits for each provider's secrets, which the AI
	// guides the person to set up, and the person types on the page, straight
	// to their AWS account
	await control(request, '/rules', {
		rules: releaseRules(id, [PROVIDERS_TEST], madeAgain(NAMED, id), 'People sign in with Google or Facebook.',
			[{ name: 'secrets', match: 'Going live paused, as the application needs a secret', reply: SECRETS_GUIDE }])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	const reviewedRun = (await releaseState(request)).run;
	await page.getByRole('button', { name: 'Looks good, release' }).click();
	await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
		.toBe('secrets_needed');
	expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused' });
	await expect(page.locator('.ai-answer', { hasText: SECRETS_GUIDE })).toHaveCount(1, { timeout: 60_000 });
	const fields = page.locator('.secret-field');
	await expect(fields).toHaveCount(PROVIDER_SECRETS.length, { timeout: 30_000 });
	for (const [said, secret] of PROVIDER_SECRETS) {
		const field = fields.filter({ hasText: said });
		await field.locator('input').fill(secret);
		await field.getByRole('button', { name: 'Save' }).click();
		await expect(field).toHaveCount(0, { timeout: 120_000 });
	}
	await expect(page.getByText('Everything is set up. Press Continue release.')).toBeVisible();
	await page.getByRole('button', { name: 'Continue release', exact: true }).click();
	expect(await nextRunEnded(request, reviewedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	{
		// Never seen by the AI, nor kept on this computer
		const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
		for (const [, secret] of PROVIDER_SECRETS) {
			expect(said).not.toContain(secret);
			// git grep finds nothing, so ends with 1
			expect(() => execFileSync('git', ['-c', 'safe.directory=*', 'grep', '--quiet', secret, 'main', '--', '.'],
				{ cwd: join(DEV as string, NAMED), stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }),
				'Not in the code').toThrow();
		}
	}
	const live = signInLive();
	expect(live.providers).toEqual(['Facebook', 'Google']);
	expect(live.secrets).toEqual(expect.arrayContaining(['cognito.provider.facebook.client_id', 'cognito.provider.facebook.client_secret',
		'cognito.provider.google.client_id', 'cognito.provider.google.client_secret']));

	// Its administrator signed in by password, which is taken away, so a first
	// administrator is asked for again, offered only Google and Facebook
	expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toEqual({ address: LIVE_ADDRESS, administratorNeeded: true });
	const administrators = page.locator('.administrators');
	await expect(administrators.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 60_000 });
	await expect(administrators.getByRole('button', { name: 'Sign in with Facebook' })).toBeVisible();
	await expect(administrators.getByLabel('User name')).toHaveCount(0);

	// Added by signing in with Google, in the web window, on the application that is live
	await administrators.getByRole('button', { name: 'Sign in with Google' }).click();
	await expect(administrators.getByRole('button', { name: 'Add me' })).toBeVisible();
	expect(windowAccount('choose', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice')).toEqual({ offered: ['Continue as alice'], at: LIVE_ADDRESS });
	await administrators.getByRole('button', { name: 'Add me' }).click();
	await expect(administrators).toHaveCount(0, { timeout: 600_000 });
	expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toEqual({ address: LIVE_ADDRESS, administratorNeeded: false });

	// People sign in through each provider on the application that is live,
	// each made the first time, named by the provider, as in Cognito
	expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice', 'Google_alice'))
		.toEqual({ offered: ['Continue as alice'], signedInAs: 'google_alice', at: LIVE_ADDRESS });
	expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Facebook', 'alice', 'Facebook_alice'))
		.toEqual({ offered: ['Continue as alice'], signedInAs: 'facebook_alice', at: LIVE_ADDRESS });

	// A later change takes away Facebook, which goes live with nothing asked,
	// Facebook's provider gone from Cognito and its secrets from Parameter Store
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const second = await startChange(page, request, 'Please take away signing in with Facebook', {
		reply: 'I took away signing in with Facebook.',
		files: GOOGLE_ONLY,
		mcp: [{ name: 'remove_component', arguments: { name: 'facebook' } }, { name: 'build', arguments: {} }]
	});
	expect((await calls(request, 'made')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
		.toEqual([['remove_component', 'removed', false], ['build', null, false]]);
	await control(request, '/rules', {
		rules: releaseRules(second, [GOOGLE_ONLY_TEST], madeAgain(NAMED, second), 'People sign in with Google.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	await expect(page.locator('.first-administrator')).toHaveCount(0);
	const kept = signInLive();
	expect(kept.providers).toEqual(['Google']);
	expect(kept.secrets).toEqual(expect.arrayContaining(['cognito.provider.google.client_id', 'cognito.provider.google.client_secret']));
	expect(kept.secrets.filter((name) => name.startsWith('cognito.provider.facebook.'))).toEqual([]);
	expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice', 'Google_alice'))
		.toEqual({ offered: ['Continue as alice'], signedInAs: 'google_alice', at: LIVE_ADDRESS });
});

/** The application with no sign in, then with signing in by password again. */
const NO_SIGN_IN = filesOf(join(here, 'no-sign-in'));
const PASSWORD_AGAIN = filesOf(join(here, 'password-again'));

/** The test that no one is signed in, once nobody signs in: the greeting needs no one. */
const NOBODY_SIGNED_IN_TEST = {
	path: SECURITY_TEST.path,
	content: `import { expect, test } from '../fixtures';

test('the greeting needs no one signed in', async ({ request }) => {
  expect((await request.get('/api/greeting')).status()).toBe(200);
});
`
};

/** The tests of each, failing without it, as the tests stage needs. */
const NO_SIGN_IN_TEST = {
	path: 'tests/web/providers.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('nobody signs in', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('greeting')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveCount(0);
});
`
};
const PASSWORD_AGAIN_TEST = {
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
const SECOND_ADMINISTRATOR = { username: 'helper', password: 'helps-look-after-the-shop' };

/** Opens Add an administrator, under Advanced in the menu. */
async function addAdministrator(page: Page) {
	await page.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await settings.getByText('Advanced', { exact: true }).click();
	await settings.getByRole('button', { name: 'Add an administrator…' }).click();
	return settings;
}

/** Closes the menu. */
async function closeSettings(page: Page) {
	await page.getByRole('button', { name: 'Settings' }).click();
	await expect(page.getByRole('dialog', { name: 'Settings' })).toBeHidden();
}

/** The people of a user pool, by user name, as Cognito keeps them in any case. */
function people(users: string[]): string[] {
	return users.map((user) => user.toLowerCase()).sort();
}

test('keeps the people as signing in is taken away, finding them as they were once it is added again', async ({ page, request }) => {
	test.setTimeout(3_600_000);
	await page.goto(ASSISTANT);
	const before = signInLive();
	expect(before.pools).toHaveLength(1);
	expect(people(before.users)).toEqual(expect.arrayContaining(['facebook_alice', 'google_alice', ADMINISTRATOR.username]));

	// Signing in is taken away, Google's plug in then the base, and goes live
	// with nothing asked
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const removing = await startChange(page, request, 'Please take away signing in', {
		reply: 'I took away signing in.',
		files: [...NO_SIGN_IN, NOBODY_SIGNED_IN_TEST],
		mcp: [{ name: 'remove_component', arguments: { name: 'google' } },
			{ name: 'remove_component', arguments: { name: 'cognito' } }, { name: 'build', arguments: {} }]
	});
	expect((await calls(request, 'made')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
		.toEqual([['remove_component', 'removed', false], ['remove_component', 'removed', false], ['build', null, false]]);
	await control(request, '/rules', {
		// Nobody can sign in, so it is attacked only signed out
		rules: releaseRules(removing, [NO_SIGN_IN_TEST], madeAgain(NAMED, removing), 'Nobody signs in.', [], [], ['signed_out'])
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	await expect(page.locator('.first-administrator')).toHaveCount(0);

	// Its people are kept, in the same user pool, which has no way of signing in
	const gone = signInLive();
	expect(gone.providers).toEqual([]);
	expect(gone.pools).toEqual(before.pools);
	expect(gone.users).toEqual(before.users);
	expect(gone.secrets.filter((name) => name.startsWith('cognito.provider.'))).toEqual([]);

	// So no administrator can be added, until it has one
	{
		const settings = await addAdministrator(page);
		await expect(settings.getByText('Your application has no way of signing in yet, so an administrator can be added once it has one.'))
			.toBeVisible({ timeout: 300_000 });
		await closeSettings(page);
	}

	// Signing in by password is added again, which finds the people as they
	// were, the first administrator among them, so none is asked for
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const adding = await startChange(page, request, 'Please let people sign in with a password again', {
		reply: 'I added signing in with a password.',
		files: [...PASSWORD_AGAIN, SECURITY_TEST],
		mcp: [{ name: 'add_component', arguments: { name: 'password' } }, { name: 'build', arguments: {} }]
	});
	expect((await calls(request, 'made')).map(([name, , failed]) => [name, failed]))
		.toEqual([['add_component', false], ['build', false]]);
	await control(request, '/rules', {
		rules: releaseRules(adding, [PASSWORD_AGAIN_TEST], madeAgain(NAMED, adding), 'People sign in with a password.')
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
	expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
	await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toEqual({ address: LIVE_ADDRESS, administratorNeeded: false });
	await expect(page.locator('.first-administrator')).toHaveCount(0);
	const back = signInLive();
	expect(back.pools).toEqual(before.pools);
	expect(back.users).toEqual(before.users);

	// A second administrator, from Add an administrator under Advanced, by password
	{
		const settings = await addAdministrator(page);
		const administrator = settings.locator('.administrators');
		await administrator.getByLabel('User name', { exact: true }).fill(SECOND_ADMINISTRATOR.username);
		await administrator.getByLabel('Password, at least 12 characters').fill(SECOND_ADMINISTRATOR.password);
		await administrator.getByLabel('Password again').fill(SECOND_ADMINISTRATOR.password);
		await administrator.getByRole('button', { name: 'Add' }).click();
		await expect(administrator.getByText('The administrator was added.')).toBeVisible({ timeout: 600_000 });
		await closeSettings(page);
	}
	expect(people(signInLive().users)).toEqual(people([...before.users, SECOND_ADMINISTRATOR.username]));
	{
		// Never given the AI
		const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
		expect(said).not.toContain(SECOND_ADMINISTRATOR.password);
	}
});

test('removes the application from AWS and from this computer, so the person starts again', async ({ page, request }) => {
	test.setTimeout(1_800_000);
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	expect((await projects(request)).active).toBe(NAMED);

	// Having learnt a lot, the person removes it all from AWS, to start again.
	// Only listed until they type the application's name.
	// Kept under Advanced, so never pressed by accident
	await page.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await expect(settings.getByRole('button', { name: 'Remove from AWS…' })).toBeHidden();
	await settings.getByText('Advanced', { exact: true }).click();
	await settings.getByRole('button', { name: 'Remove from AWS…' }).click();
	const removal = page.getByRole('dialog', { name: 'Remove from AWS' });
	await expect(removal.getByText('This is removed for good:')).toBeVisible({ timeout: 300_000 });
	await expect(removal.getByRole('alert')).toContainText('This removes your application from AWS for good.');
	await expect(removal.getByRole('alert')).toContainText('Your code is deleted too, both in AWS and on this computer');
	await expect(removal.getByRole('alert')).toContainText('Check in the AWS console yourself that everything is gone.');
	const application: string = (await (await request.get(`${ASSISTANT}/api/aws/removal`)).json()).application;
	await expect(removal.getByText(`Part of your application: ${application} in`)).toBeVisible();
	await expect(removal.getByText(/^Your code kept in AWS: /)).toBeVisible();
	await expect(removal.getByText(`Your code on this computer: ${application}`)).toBeVisible();
	const remove = removal.getByRole('button', { name: 'Remove from AWS for good' });
	await expect(remove).toBeDisabled();
	await removal.getByLabel('Name of the application to remove').fill(application.slice(1));
	await expect(remove).toBeDisabled();
	expect(await releaseState(request)).toMatchObject({ outcome: 'live' });
	await removal.getByLabel('Name of the application to remove').fill(application);
	await remove.click();
	await expect(removal.getByText(`Removed ${application} from AWS and from this computer. You start again with a new project.`))
		.toBeVisible({ timeout: 1_200_000 });
	await removal.getByRole('button', { name: 'Close' }).click();
	await expect(removal).toHaveCount(0);

	// Gone from this computer, with the AWS profile taking its narrow role, so
	// the person starts again with a new project, asked its first question
	await expect.poll(async () => (await projects(request)).active, { timeout: 180_000 }).toBe(PROJECT);
	expect((await projects(request)).projects).toEqual([PROJECT]);
	if (DEV) {
		expect(existsSync(join(DEV, NAMED))).toBe(false);
	}
	expect(execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', 'cat "$HOME/.aws/config" 2>/dev/null || true'], { encoding: 'utf8' }))
		.not.toContain('officeassistant-narrow');
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	expect((await request.get(`${ASSISTANT}/api/release/live`)).status()).toBe(404);
});

test('asks the person to sign in while the AI is signed out', async ({ page, request }) => {
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
	try {
		await control(request, '/ready', { ready: false });
		await expect(page.getByText('Requires sign in')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
		await expect(page.getByText('Nothing can be built until you are signed in.')).toBeVisible();
	} finally {
		await control(request, '/ready', { ready: true });
	}
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
});

test('starts a new project, named by the person, from the projects menu', async ({ page, request }) => {
	test.skip(!DEV, 'Needs the folder of the projects');
	const dev = DEV as string;

	// A second project, so the projects are listed
	const other = join(dev, 'flower-shop');
	mkdirSync(other, { recursive: true });
	writeFileSync(join(other, 'pom.xml'), '<project/>');

	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
	// The project started again, with its default name
	await page.getByRole('button', { name: PROJECT, exact: true }).click({ timeout: 30_000 });
	const menu = page.getByRole('dialog', { name: 'Your projects' });
	await expect(menu.getByRole('button', { name: PROJECT, exact: true })).toHaveAttribute('aria-current', 'true');
	await expect(menu.getByRole('button', { name: 'flower-shop', exact: true })).toBeVisible();

	// The person names it in their own words
	await menu.getByRole('button', { name: 'Start new project' }).click();
	await menu.getByLabel('Name of the new project').fill('Cake Orders');
	await expect(menu.getByText('It will be named cake-orders.')).toBeVisible();
	await menu.getByRole('button', { name: 'Start', exact: true }).click();

	// Set up from the template, then worked on in a new conversation
	await expect(page.getByRole('button', { name: 'cake-orders', exact: true })).toBeVisible({ timeout: 180_000 });
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	const speak = page.getByRole('button', { name: 'Speak' });
	const sendButton = page.getByRole('button', { name: 'Send' });
	const cancel = page.getByRole('button', { name: 'Cancel' });
	await expect(prompt).toBeVisible();
	await expect(speak).toBeEnabled();
	expect(readFileSync(join(dev, 'cake-orders', 'app', 'pom.xml'), 'utf8')).toContain('<application>cake-orders</application>');

	// One big button to the right of the box, as tall as it: Speak while the
	// box is empty, Send once something is typed, and Speak again once emptied
	const box = (await prompt.boundingBox())!;
	const place = (await speak.boundingBox())!;
	expect(place.x).toBeGreaterThanOrEqual(box.x + box.width);
	expect(place.height).toBeCloseTo(box.height, 0);
	await expect(sendButton).toHaveCount(0);
	await prompt.fill('A cake');
	await expect(speak).toHaveCount(0);
	await expect(sendButton).toBeEnabled();
	await prompt.fill('');
	await expect(sendButton).toHaveCount(0);
	await expect(speak).toBeEnabled();

	// Speaking turns it into Send, right where Speak was pressed, with a Cancel
	// as big to its left
	await speak.click();
	await expect(page.getByText(/^Listening\./)).toBeVisible();
	await expect(sendButton).toBeEnabled();
	const sending = (await sendButton.boundingBox())!;
	expect([sending.x, sending.y, sending.width, sending.height].map(Math.round))
		.toEqual([place.x, place.y, place.width, place.height].map(Math.round));
	const cancelling = (await cancel.boundingBox())!;
	expect(cancelling.x + cancelling.width).toBeLessThanOrEqual(sending.x);
	expect([cancelling.width, cancelling.height].map(Math.round)).toEqual([sending.width, sending.height].map(Math.round));

	// Thinking better of it: Cancel throws it away, sending nothing, and Speak is back
	await cancel.click();
	await expect(cancel).toHaveCount(0);
	await expect(sendButton).toHaveCount(0);
	await expect(speak).toBeEnabled();
	await expect(prompt).toHaveValue('');
	await expect(page.getByRole('progressbar')).toHaveCount(0);

	// The AI's conversation is in the new project
	await control(request, '/write', { files: [{ path: 'from-the-ai.txt', content: 'cake' }] });
	expect(readFileSync(join(dev, 'cake-orders', 'from-the-ai.txt'), 'utf8')).toBe('cake');
});

test('answers a question in the person\'s own words', async ({ page, request }) => {
	await page.goto(ASSISTANT);
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect(prompt).toBeEnabled();

	await send(page, 'Ask me what colour the page should be');
	await expect(page.locator('.ai-question')).toContainText('Which colour would you like for the page?');

	// Beside the options, the box, Speak and Send take the person's own answer
	await expect(prompt).toBeEnabled();
	await expect(prompt).toHaveValue('');
	await expect(prompt).toHaveAttribute('placeholder', 'Type your own answer.');
	await expect(page.getByRole('button', { name: 'Speak' })).toBeEnabled();
	await expect(page.getByText('Choose one above, or type or say your own below.')).toBeVisible();
	await prompt.fill('Purple, like our logo');
	await page.getByRole('button', { name: 'Send' }).click();
	await expect(page.locator('.ai-question')).toHaveCount(0);
	await answered(page, request, 'I will make the page Purple, like our logo.');

	// As in a messaging app: the AI on the left, the person on the right, each
	// in their own shade
	const asked = page.locator('.ai-asked').last();
	const said = page.locator('.person-said').last();
	await expect(asked).toHaveText('Which colour would you like for the page?');
	await expect(said).toHaveText('Purple, like our logo');
	const left = (await asked.boundingBox())!;
	const right = (await said.boundingBox())!;
	const column = (await page.locator('.answers').boundingBox())!;
	expect(left.x).toBeCloseTo(column.x, 0);
	expect(right.x + right.width).toBeCloseTo(column.x + column.width, 0);
	expect(left.width).toBeLessThan(column.width);
	expect(right.width).toBeLessThan(column.width / 2);
	const shade = (bubble: typeof asked) => bubble.evaluate((shown) => getComputedStyle(shown).backgroundColor);
	expect(await shade(asked)).toBe(await shade(page.locator('.ai-answer').last()));
	expect(await shade(said)).not.toBe(await shade(asked));
	expect(await shade(said)).not.toBe('rgba(0, 0, 0, 0)');
});

test('reads a long answer aloud down the page, then shows the box to answer in', async ({ page, request }) => {
	// A voice that says where it is, word by word, over a few seconds
	await page.addInitScript(() => {
		window.localStorage.removeItem('officeassistant.readAloud');
		const synthesis = window.speechSynthesis;
		const voice = { name: 'Stand in', lang: 'en-US', voiceURI: 'stand-in', localService: false, default: true };
		synthesis.getVoices = () => [voice as SpeechSynthesisVoice];
		const queue: SpeechSynthesisUtterance[] = [];
		let current: SpeechSynthesisUtterance | null = null;
		Object.defineProperty(synthesis, 'speaking', { get: () => current !== null });
		Object.defineProperty(synthesis, 'pending', { get: () => queue.length > 0 });
		const next = () => {
			current = queue.shift() ?? null;
			if (!current) {
				return;
			}
			const utterance = current;
			utterance.onstart?.({} as SpeechSynthesisEvent);
			const words = [...utterance.text.matchAll(/\S+/g)].map((word) => word.index ?? 0);
			const step = Math.max(1, Math.ceil(words.length / 40));
			let at = 0;
			const timer = setInterval(() => {
				if (current !== utterance) {
					clearInterval(timer);
				} else if (at < words.length) {
					utterance.onboundary?.({ charIndex: words[at] } as SpeechSynthesisEvent);
					at += step;
				} else {
					clearInterval(timer);
					current = null;
					utterance.onend?.({} as SpeechSynthesisEvent);
					next();
				}
			}, 100);
		};
		synthesis.speak = (utterance: SpeechSynthesisUtterance) => {
			queue.push(utterance);
			if (!current) {
				next();
			}
		};
		synthesis.cancel = () => {
			queue.length = 0;
			const stopped = current;
			current = null;
			stopped?.onerror?.({ error: 'canceled' } as SpeechSynthesisErrorEvent);
		};
	});
	const story = Array.from({ length: 30 }, (_, part) => `Part ${part + 1} of what we will build, in plain words.`);
	await control(request, '/rules', { rules: [{ name: 'story', match: 'tell me everything', reply: story.join('\n\n') }, ...RULES] });

	await page.goto(ASSISTANT);
	const prompt = page.getByRole('textbox', { name: 'Your prompt' });
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect(prompt).toBeEnabled();

	// Reading aloud is chosen in the settings menu, not on the page
	await page.getByRole('button', { name: 'Settings' }).click();
	const reading = page.getByRole('dialog', { name: 'Settings' }).getByRole('switch', { name: 'Read answers aloud' });
	await expect(reading).not.toBeChecked();
	await reading.check();
	await page.getByRole('button', { name: 'Settings' }).click();
	await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
	expect(await page.evaluate(() => window.localStorage.getItem('officeassistant.readAloud'))).toBe('on');

	await send(page, 'Tell me everything');
	await expect(page.locator('.ai-answer').last()).toContainText('Part 30 of what we will build');

	// The page follows the reading down, a little at a time, until the box shows
	const positions: number[] = [];
	const until = Date.now() + 30_000;
	while (Date.now() < until && !(await prompt.evaluate((shown) => shown.getBoundingClientRect().bottom <= window.innerHeight))) {
		positions.push(await page.evaluate(() => Math.round(window.scrollY)));
		await page.waitForTimeout(200);
	}
	expect(new Set(positions).size, 'Scrolled bit by bit as it was read').toBeGreaterThan(3);
	expect(positions).toEqual([...positions].sort((a, b) => a - b));
	await expect(prompt).toBeInViewport();
	await expect(page.getByRole('button', { name: 'Speak' })).toBeInViewport();
	await expect(prompt).toBeEnabled({ timeout: 60_000 });
});

test('ends its AI session as the page goes, so the AI keeps nothing running for it', async ({ page, request }) => {
	const open = async () => ((await (await request.get(`${CONTROL}/record`)).json()).sessions ?? []) as string[];
	const before = await open();
	await page.goto(ASSISTANT);
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect.poll(async () => (await open()).filter((id) => !before.includes(id))).toHaveLength(1);
	const first = (await open()).find((id) => !before.includes(id))!;

	// Reloading ends the page's session, and starts another
	await page.reload();
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect.poll(async () => (await open()).includes(first), { timeout: 10_000 }).toBe(false);
	await expect.poll(async () => (await open()).filter((id) => !before.includes(id))).toHaveLength(1);
});

/** The person's own site, and another site it links to, as run.sh serves them in place of the internet. */
const SITE = 'http://bloom.test:8080';
const REVIEWS = 'http://reviews.test:8080';
const SITE_ACCOUNT = `${SITE}/account`;
const SITE_USER = 'sam';
const SITE_PASSWORD = 'grow-something';
const LOGO = readFileSync(join(here, 'site', 'logo.png'));

/** A call of one of the web window's tools, on OfficeAssistant's own MCP server. */
function web(name: string, args: Record<string, unknown> = {}) {
	return { name: `web.${name}`, arguments: args, server: 'officeassistant' };
}

/** Says the person sent Done, as the page does once they have done their part in the web window. */
const WEB_DONE = 'I have done my part in the web window.';

const WEB_RULES = [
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
		// Goes to the sign in, but only looks, so the person signs in
		name: 'account',
		match: 'sign in to our shop',
		reply: 'Signing in is yours to do. Please press Browse the web, sign in, then press Done.',
		mcp: [
			web('browser_navigate', { url: SITE_ACCOUNT }),
			web('browser_press_key', { key: 'Enter' }),
			web('browser_click', { element: 'Sign in', target: 'role=button[name="Sign in"]' })
		]
	},
	{
		// The person has the window, so it is only seen
		name: 'see',
		match: 'what do you see',
		reply: 'I see your shop\'s sign in.',
		mcp: [
			web('browser_snapshot'),
			web('browser_take_screenshot'),
			web('browser_click', { element: 'Read our reviews', target: 'role=link[name="Home"]' })
		]
	},
	{
		name: 'carry on',
		match: WEB_DONE,
		mode: 'exact',
		reply: 'Thank you. You are signed in, so I can carry on.',
		mcp: [web('browser_wait_for', { text: `Signed in as ${SITE_USER}` }), web('browser_snapshot')]
	},
	{
		name: 'still',
		match: 'still signed in',
		reply: 'Yes, you are still signed in.',
		mcp: [web('browser_navigate', { url: SITE_ACCOUNT }), web('browser_wait_for', { text: `Signed in as ${SITE_USER}` })]
	}
];

/** The pages open in the web window, as the person sees them. */
function webPages(): { url: string; title: string }[] {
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
function signInToSite(): { username: string; password: string; signedIn: boolean } {
	execFileSync('docker', ['cp', join(here, 'web-signin.cjs'), `${CONTAINER}:/tmp/web-signin.cjs`]);
	return JSON.parse(inContainer('node', '/tmp/web-signin.cjs', SITE_ACCOUNT, SITE_USER, SITE_PASSWORD));
}

/** What each of the last turn's calls of a rule answered: its status when it gives one, and whether it is an error. */
/** What a tool answered in the mock's last turn of a rule. */
async function mcpContent(request: APIRequestContext, rule: string, name: string): Promise<string> {
	const turns: { rule: string; mcp: { name: string; content?: string }[] }[] =
		(await (await request.get(`${CONTROL}/record`)).json()).turns;
	return turns.filter((each) => each.rule === rule).at(-1)?.mcp.find((call) => call.name === name)?.content ?? '';
}

async function calls(request: APIRequestContext, rule: string): Promise<[string, string | null, boolean][]> {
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
async function startedAgain(request: APIRequestContext) {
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

async function opened(page: Page) {
	await page.goto(ASSISTANT);
	await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled();
}

test('reads the person\'s site in the web window, saves its logo, and leaves signing in to the person', async ({ page, request }) => {
	// OfficeAssistant starts again part way
	test.setTimeout(600_000);
	await control(request, '/rules', { rules: [...WEB_RULES, ...RULES] });
	await opened(page);
	const { active, change } = await projects(request);

	// The person's site is read, its logo saved, its flyer refused, and its link followed
	await send(page, 'Please use the look of our site');
	await answered(page, request, 'I saved your logo, and read what your customers say.');
	expect(await calls(request, 'site')).toEqual([
		['web.browser_navigate', null, false],
		['web.browser_wait_for', null, false],
		['web.browser_snapshot', null, false],
		['web.save_image', 'saved', false],
		['web.save_image', 'not_image', true],
		['web.browser_click', null, false],
		['web.browser_wait_for', null, false]
	]);
	expect(webPages().map((open) => open.url)).toContain(`${REVIEWS}/`);
	if (DEV) {
		const folder = join(DEV, active);
		const images = join(folder, 'web', 'public', 'images');
		expect(readFileSync(join(images, 'logo.png'))).toEqual(LOGO);
		expect(readdirSync(images).filter((name) => name.startsWith('flyer'))).toEqual([]);
		// Where it came from is kept with the change
		expect(JSON.parse(readFileSync(join(folder, 'changes', change.id, 'images.json'), 'utf8')).images).toEqual([
			{ file: 'web/public/images/logo.png', from: `${SITE}/logo.png`, page: `${SITE}/`, saved: expect.any(String) }
		]);
	}

	// The AI goes to the sign in, but only looks, never typing nor pressing a
	// button, as it is not offered typing, so asks the person
	await send(page, 'Please sign in to our shop\'s account');
	await answered(page, request, 'Signing in is yours to do. Please press Browse the web, sign in, then press Done.');
	expect(await calls(request, 'account')).toEqual([
		['web.browser_navigate', null, false],
		['web.browser_press_key', 'only_looking', true],
		['web.browser_click', 'only_looking', true]
	]);
	expect(await (await request.get(`${ASSISTANT}/api/web`)).json()).toEqual({ open: true, takeOver: false });

	// The person presses Browse the web, so has the window, and the AI only sees it
	await page.getByRole('button', { name: 'Browse the web' }).click();
	await expect(page.getByText(/^The web window is yours/)).toBeVisible({ timeout: 10_000 });
	expect(await (await request.get(`${ASSISTANT}/api/web`)).json()).toEqual({ open: true, takeOver: true });
	await send(page, 'What do you see?');
	await answered(page, request, 'I see your shop\'s sign in.');
	expect(await calls(request, 'see')).toEqual([
		['web.browser_snapshot', null, false],
		['web.browser_take_screenshot', null, false],
		['web.browser_click', 'take_over', true]
	]);

	// The person signs in, the boxes left empty for them, and presses Done, so the AI carries on
	expect(signInToSite()).toEqual({ username: '', password: '', signedIn: true });
	await page.getByRole('button', { name: 'Done', exact: true }).click();
	await expect(page.locator('.person-said').last()).toHaveText(WEB_DONE);
	await expect(page.locator('.ai-answer').last()).toHaveText('Thank you. You are signed in, so I can carry on.', { timeout: 60_000 });
	await noMockFailures(request);
	expect(await calls(request, 'carry on')).toEqual([['web.browser_wait_for', null, false], ['web.browser_snapshot', null, false]]);
	await expect(page.getByText(/^The web window is yours/)).toBeHidden();
	expect(await (await request.get(`${ASSISTANT}/api/web`)).json()).toEqual({ open: true, takeOver: false });

	// Still signed in once OfficeAssistant starts again, as the person signs in once
	await startedAgain(request);
	await opened(page);
	await send(page, 'Are we still signed in to our shop?');
	await answered(page, request, 'Yes, you are still signed in.');
	expect(await calls(request, 'still')).toEqual([['web.browser_navigate', null, false], ['web.browser_wait_for', null, false]]);
	expect(webPages()).toContainEqual({ url: SITE_ACCOUNT, title: 'Your account' });
});

test('sends the person of an account from AWS\'s new sign up to AWS\'s Billing page for their costs', async ({ page, request }) => {
	await control(request, '/rules', { rules: [{
		name: 'costs',
		match: 'what does it cost',
		reply: 'Your costs are on AWS\'s Billing page. Open it from the menu, with See your costs.',
		mcp: [{ name: 'costs', arguments: {} }]
	}, ...RULES] });
	await opened(page);

	// Connected afresh, as the person of an account from AWS's new sign up, who
	// signs in as AccountFullAccessRole
	await request.delete(`${ASSISTANT}/api/aws`);
	await request.post(`${AWS_CONTROL}/control/reset`);
	await page.getByRole('button', { name: 'Settings' }).click();
	const settings = page.getByRole('dialog', { name: 'Settings' });
	await expect(settings.getByText('See your costs')).toHaveCount(0);
	await settings.getByRole('button', { name: 'Connect to AWS' }).click();
	await request.post(`${AWS_CONTROL}/control/sign-in`, { data: { as: 'new' } });
	await expect(settings.getByRole('heading', { name: 'AWS connected' })).toBeVisible({ timeout: 60_000 });

	// Its costs are only on AWS's Billing page, which opens in the web window,
	// where the person signed in
	await expect(settings.getByText("Your running costs are on AWS's Billing page, where you can also set a spend limit."))
		.toBeVisible({ timeout: 30_000 });
	expect(await (await request.get(`${ASSISTANT}/api/aws/costs`)).json())
		.toEqual({ status: 'billing_page', address: 'https://settings.aws.com/billing' });
	await settings.getByRole('button', { name: 'See your costs' }).click();
	await expect.poll(() => webPages().map((open) => open.url), { timeout: 30_000 })
		.toContainEqual(expect.stringMatching(/^https:\/\/settings\.aws\.com\/billing/));
	await page.getByRole('button', { name: 'Settings' }).click();

	// The AI is given the same, from what was kept, never asking AWS
	await send(page, 'What does it cost to run?');
	await answered(page, request, "Your costs are on AWS's Billing page. Open it from the menu, with See your costs.");
	expect(await calls(request, 'costs')).toEqual([['costs', 'billing_page', false]]);

	// Disconnected, the costs are forgotten, so another account's are never shown
	await request.delete(`${ASSISTANT}/api/aws`);
	expect(await (await request.get(`${ASSISTANT}/api/aws/costs`)).json()).toEqual({ status: 'not_read' });
	await request.post(`${AWS_CONTROL}/control/reset`);
});
