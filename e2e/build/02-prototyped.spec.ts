// The stage prototyped: the questions answered, and the first change built in
// one prompt, saying good morning, with sign in, being tried. Nothing is
// connected to AWS yet.

import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	AWS_ADMINISTRATOR,
	AWS_CONTROL,
	CONTAINER,
	CONTROL,
	DEV,
	FINAL_REVIEW,
	GOOD_MORNING,
	GREETING,
	GREETING_DATA,
	LOGIN,
	NAMED,
	READY,
	RULES,
	SEEDED,
	SIGN_IN_IN_THE_WINDOW,
	STORE,
	STORE_LIVE,
	USAGE_QUERY,
	WELCOME_TEST,
	answered,
	application,
	awsSignIn,
	control,
	git,
	inContainer,
	madeAgain,
	opened,
	projects,
	releaseEnded,
	releaseState,
	releaseSummary,
	send,
	sendLeavingRunning,
	sendWhileTrying,
	signInFromList,
	tried,
	usageLines,
	windowShown
} from './support';

/** A greeting the tests do not yet expect, then the tests' data fixed to it. */
const EVENING = 'Good evening, welcome to the shop';

stage('prototyped', () => {
	test('builds a change its tests do not yet match, asks a question, then fixes it once the AI looks at the window', async ({ page, request }) => {
		allow(900_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		const greeting = readFileSync(join(DEV as string, NAMED, GREETING), 'utf8');
		const data = readFileSync(join(DEV as string, NAMED, GREETING_DATA), 'utf8');
		await control(request, '/rules', {
			rules: [
				{
					// The AI changes the greeting but not the tests' data, which no test finds
					// while prototyping, as the tests run only at the release
					name: 'evening',
					match: 'say good evening',
					reply: 'I changed the welcome. {mcp}',
					writeFiles: [{ path: GREETING, content: greeting.replace(GOOD_MORNING, EVENING) }],
					mcp: [{ name: 'build', arguments: {} }]
				},
				{
					// The person says something is wrong, so the AI looks at the window first
					name: 'fix',
					match: 'fix it',
					reply: 'I looked at your page and fixed it. {mcp}',
					writeFiles: [{ path: GREETING_DATA, content: data.replace(GOOD_MORNING, EVENING) }],
					// Then runs it, and looks at it again, its window opening as it runs
					mcp: [{ name: 'window.browser_snapshot', arguments: {} }, { name: 'build', arguments: { tests: true } },
						{ name: 'run', arguments: {} }, { name: 'window.browser_wait_for', arguments: { text: EVENING } },
						{ name: 'window.browser_snapshot', arguments: {} }]
				},
				...RULES
			]
		});

		// A change its tests do not yet match is still built and tried at once, as
		// the tests run only at the release
		await sendWhileTrying(page, request, 'Please say good evening');
		await answered(page, request, `I changed the welcome. Built ${NAMED}`);
		await tried(page, request, EVENING);

		// A question waits for the person
		await sendLeavingRunning(page, request, 'Ask me what colour the page should be');
		await expect(page.locator('.ai-question')).toContainText('Which colour would you like for the page?');
		await expect(page.getByText('Office Assistant is waiting for your answer.')).toBeVisible();
		await page.locator('.ai-question').getByRole('button', { name: 'Blue' }).click();
		await answered(page, request, 'I will make the page Blue.');
		// The question stays in the conversation, with the person's answer to it
		await expect(page.locator('.ai-asked').last()).toHaveText('Which colour would you like for the page?');
		await expect(page.locator('.person-said').last()).toHaveText('Blue');

		// The person says something is wrong, so the AI looks at the application in
		// its window, then fixes it, seeing the page fixed, once run, in its window
		await sendWhileTrying(page, request, 'Please fix it');
		await answered(page, request, new RegExp(`^I looked at your page and fixed it\\.[\\s\\S]*Built ${NAMED}[\\s\\S]*${EVENING}`));
		await tried(page, request, EVENING);
		await expect(page.locator('.ai-error')).toHaveCount(0);

		// What the mock did, each answered
		const turns: { rule: string; mcp: { name: string; isError: boolean }[] }[] =
			(await (await request.get(`${CONTROL}/record`)).json()).turns;
		expect(turns.filter((turn) => ['evening', 'colour', 'fix'].includes(turn.rule))
			.flatMap((turn) => turn.mcp.map((call) => [call.name, call.isError]))).toEqual([
			['build', false], ['window.browser_snapshot', false], ['build', false], ['run', false],
			['window.browser_wait_for', false], ['window.browser_snapshot', false]
		]);
		const named = join(DEV as string, NAMED);
		expect(readFileSync(join(named, GREETING), 'utf8')).toContain(EVENING);
		// Every prompt kept in order
		const id = (await projects(request)).change.id;
		expect(git(named, 'log', '--format=%s', `--grep=^Prompt`).reverse())
			.toEqual(['0001', '0002', '0003', '0004'].map((number) => `Prompt ${number} of the change ${id}`));
		expect(JSON.parse(readFileSync(join(named, 'changes', id, '0003.json'), 'utf8')).response)
			.toBe('I will make the page Blue.');
	});

	test('signs the person in from the list of seed users, shows them signed in, and says what they tried', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		await tried(page, request, GOOD_MORNING);
		const named = join(DEV as string, NAMED);
		const id = (await projects(request)).change.id;

		// Sign in from the catalogue, with the password and the key value store
		for (const artifact of ['officecloud_cognito', 'officeauthentication_password', 'officecloud_dynamodb']) {
			expect(readFileSync(join(named, 'app', 'pom.xml'), 'utf8')).toContain(`<artifactId>${artifact}</artifactId>`);
		}
		// Kept as the change's first prompt, committed with only what the AI changed
		expect(git(named, 'log', '-1', '--format=%s|%ae')).toEqual([`Prompt 0001 of the change ${id}|${LOGIN}-mock@officefloor`]);
		expect(git(named, 'show', '--name-only', '--format=', 'HEAD').filter((path) => path.startsWith('app/target'))).toEqual([]);

		// The person signs in from the list of seed users in the window, as a
		// password manager offers them, rather than typing
		expect(signInFromList(SEEDED.username)).toEqual({
			offered: [`${SEEDED.username}, admin`], username: SEEDED.username, password: SEEDED.password, signedIn: true
		});

		// The AI signs in as the seeded user in the window the person sees, which
		// stays open, as nothing is changed, so the person sees them signed in
		await control(request, '/rules', {
			rules: [
				{ name: 'show', match: 'show me signed in', reply: 'I signed you in as alice. {mcp}', mcp: SIGN_IN_IN_THE_WINDOW },
				{ name: 'usage', match: 'what did i try', reply: '{mcp}', mcp: [{ name: 'usage', arguments: { query: USAGE_QUERY } }] },
				...RULES
			]
		});
		await sendLeavingRunning(page, request, 'Show me signed in');
		await answered(page, request, /^I signed you in as alice\.[\s\S]*Waited for Signed in as alice[\s\S]*Signed in as alice/);
		expect(await application(request)).toEqual({ state: 'running', reason: null });
		expect(windowShown()).toBe(true);

		// The AI asks what the person tried, from the usage lines in the emulator's
		// log group, as the application runs
		await sendLeavingRunning(page, request, 'What did I try?');
		await answered(page, request, /"usage":"page"[^}]*"prompt":"0001"|"prompt":"0001"[^}]*"usage":"page"/);
		await tried(page, request, GOOD_MORNING);
		// What was done in the window is kept with its prompt, as it still runs
		expect(usageLines(NAMED, id, '0001').map((line) => [line.usage, line.prompt])).toContainEqual(['page', '0001']);
	});

	test('asks the person to sign in to AWS first, as its root user then as their own administrator, then releases to final review', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		await tried(page, request, GOOD_MORNING);
		const named = join(DEV as string, NAMED);
		const id = (await projects(request)).change.id;

		// Released: tests written for the change, the change made again cleanly,
		// each by the AI as told, each judged by OfficeAssistant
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
				...RULES
			]
		});
		const prototype = git(named, 'rev-parse', 'HEAD')[0];

		// Releasing first reads what is live in AWS, so AWS's sign in opens, and the
		// page says why, with AWS's sign in below it, and nothing started
		await page.getByRole('button', { name: 'Release', exact: true }).click();
		await expect(page.getByText('Releasing first reads what is live in your AWS account, so nothing already there is changed. '
			+ 'A window has opened for you to sign in to AWS, or to create an account. Once you are signed in, press Sign in complete, continue.'))
			.toBeVisible({ timeout: 30_000 });
		await expect(page.getByRole('button', { name: "Open AWS's sign in again" })).toBeVisible();
		// Release was pressed already, so it stays greyed, and the release continues
		// from beside AWS's sign in, once signed in
		const signedIn = page.getByRole('button', { name: 'Sign in complete, continue' });
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeDisabled();
		await expect(signedIn).toBeDisabled();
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

		// Signed in, so continued. A large change, with sign in added, is warned of first
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeDisabled();
		await signedIn.click();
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
		// The tests, on the change's branch after all that was tried
		expect(git(named, 'log', '-1', '--format=%s|%(trailers:key=Release-Stage,valueonly)', `change/${id}`))
			.toEqual([`Write the tests of the change ${id}|tests`]);
		// Written on the prototype as Release was pressed, after what the person did
		// in the window since, which is kept first, in the change's history
		expect(git(named, 'merge-base', '--is-ancestor', prototype, `change/${id}~1`)).toEqual([]);
		expect(git(named, 'diff', '--name-only', prototype, `change/${id}~1`, '--', '.', ':!changes')).toEqual([]);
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
	});
	test('says in plain words why a file was not given', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		const give = page.getByRole('button', { name: 'Give a file' });
		await expect(give).toBeEnabled({ timeout: 60_000 });
		const input = page.locator('input[type="file"]');
		const text = (size: number) => Buffer.alloc(size, 'a');

		// Larger than 10 MB, so never sent
		await input.setInputFiles({ name: 'Every order.csv', mimeType: 'text/csv', buffer: text(10 * 1024 * 1024 + 1) });
		await expect(page.getByText('Every order.csv: That file is larger than 10 MB, so it can not be given. '
			+ 'Give a smaller one, or only part of it.')).toBeVisible();

		// A name of only dots, which OfficeAssistant can not keep
		await input.setInputFiles({ name: '...', mimeType: 'text/plain', buffer: text(10) });
		await expect(page.getByText('...: That file has no name Office Assistant can keep. Rename it, then give it '
			+ 'again.')).toBeVisible();

		// Its second part sent for an upload OfficeAssistant no longer has, as
		// when OfficeAssistant started again part way
		await page.route('**/api/examples?*', async (route) => {
			const url = new URL(route.request().url());
			if (url.searchParams.has('upload')) {
				url.searchParams.set('upload', 'gone');
			}
			await route.continue({ url: url.href });
		});
		await input.setInputFiles({ name: 'Stock.csv', mimeType: 'text/csv', buffer: text(600 * 1024) });
		await expect(page.getByText('Stock.csv: That file was not given in full. Give it again.')).toBeVisible();
		await page.unroute('**/api/examples?*');

		// So many files being given at once that no more is taken, the one above
		// among them
		const waiting: string[] = [];
		for (let i = 0; ; i++) {
			const started = await request.post(`${ASSISTANT}/api/examples?name=Waiting+${i}.txt&last=false`,
				{ data: Buffer.from('a') });
			if (started.status() === 503) {
				break;
			}
			expect(started.ok(), `Upload ${i} started`).toBe(true);
			expect(i, 'At most 8 at once').toBeLessThan(8);
			waiting.push((await started.json()).id);
		}
		try {
			await input.setInputFiles({ name: 'Notes.txt', mimeType: 'text/plain', buffer: text(10) });
			await expect(page.getByText('Notes.txt: That file could not be given. Try again.')).toBeVisible();
		} finally {
			for (const id of waiting) {
				await request.post(`${ASSISTANT}/api/examples?upload=${id}&last=true`, { data: Buffer.from('') });
			}
		}
	});

	test('says the application could not be built, or its sample data loaded, until the AI mends it', async ({ page, request }) => {
		allow(900_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		const broken = 'app/src/main/java/app/Broken.java';
		await control(request, '/rules', {
			rules: [{
				name: 'broken', match: 'Please add the opening hours', mode: 'exact', reply: 'I added them. {mcp}',
				writeFiles: [{ path: broken, content: 'package app;\n\nfinal class Broken {\n' }],
				mcp: [{ name: 'build', arguments: {} }]
			}, {
				name: 'mended', match: 'Please fix the build', mode: 'exact', reply: 'I fixed it. {mcp}',
				writeFiles: [{ path: broken, content: 'package app;\n\n/**\n * Opening hours, still to come.\n */\n'
					+ 'final class Broken {\n\n\tprivate Broken() {\n\t}\n}\n' }],
				mcp: [{ name: 'build', arguments: {} }]
			}, {
				name: 'unread', match: 'Please add a note to the shop', mode: 'exact', reply: 'I added it. {mcp}',
				writeFiles: [{ path: STORE, content: '{ "shop": ' }], mcp: [{ name: 'build', arguments: {} }]
			}, {
				name: 'read', match: 'Please fix the data', mode: 'exact', reply: 'I fixed it. {mcp}',
				writeFiles: [{ path: STORE, content: STORE_LIVE }], mcp: [{ name: 'build', arguments: {} }]
			}, ...RULES]
		});
		const state = page.locator('.application-state');
		await send(page, 'Please add the opening hours');
		await expect(state).toHaveText('Your application could not be built, so it can not be tried yet. '
			+ 'Ask Office Assistant to fix it.', { timeout: 600_000 });
		await send(page, 'Please fix the build');
		await expect(state).toHaveCount(0, { timeout: 600_000 });
		await expect.poll(async () => (await application(request)).state, { timeout: 600_000 }).toBe('running');

		// Its sample data written so it can not be read
		await send(page, 'Please add a note to the shop');
		await expect(state).toHaveText("Your application's sample data could not be loaded, so it can not be tried yet. "
			+ 'Ask Office Assistant to fix it.', { timeout: 600_000 });
		await send(page, 'Please fix the data');
		await expect(state).toHaveCount(0, { timeout: 600_000 });
		await expect.poll(async () => (await application(request)).state, { timeout: 600_000 }).toBe('running');
	});

	test('says the tools running the application are not answering, or where it runs could not be started', async ({ page, request }) => {
		allow(900_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		const state = page.locator('.application-state');
		const changed = (name: string, match: string) => ({
			name, match, mode: 'exact', reply: 'I changed it.',
			writeFiles: [{ path: 'web/src/note.txt', content: `${name}\n` }]
		});
		await control(request, '/rules', {
			rules: [changed('no emulator', 'Please change the note'), changed('no tools', 'Please change the note again'), ...RULES]
		});

		// Where it runs stopped, and can not be started again, as when it is broken.
		// The stage is restored for the next test in a container made again.
		const asRoot = (...command: string[]) => execFileSync('docker', ['exec', '--user', '0', CONTAINER, ...command],
			{ encoding: 'utf8' });
		asRoot('chmod', 'a-x', '/opt/aws-emulator/bin/aws-emulator');
		inContainer('sh', '-c', "pkill -f '[a]ws-emulator -p 9497' || true");
		await send(page, 'Please change the note');
		await expect(state).toHaveText('The place your application runs could not be started. '
			+ 'Close Office Assistant, then start it again.', { timeout: 600_000 });
		asRoot('chmod', 'a+x', '/opt/aws-emulator/bin/aws-emulator');

		// OfficeBuild's tools stopped, so the application can not be run
		inContainer('sh', '-c', "pkill -f 'net.officefloor.build.mcp.OfficeBuild[M]cp' || true");
		await send(page, 'Please change the note again');
		await expect(state).toHaveText('The tools that run your application are not answering. '
			+ 'Close Office Assistant, then start it again.', { timeout: 600_000 });
	});
});
