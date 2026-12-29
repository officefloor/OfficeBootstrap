// The stage changing: the first change live, and the next asked for and being
// tried, kinder words when the shop can not be reached and a field added to
// the key value store. Each test presses Release, and the release goes back,
// leaving the change as it was.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	CONTAINER,
	CONTROL,
	DEV,
	ENDPOINTS,
	GOOD_MORNING,
	GOOD_MORNING_GREETING,
	BROKEN_ASSISTANT,
	HOME_TEST,
	GREETING,
	KINDER,
	NAMED,
	RULES,
	SIGN_IN_PAGE,
	STORE,
	STORE_ADDED,
	STORE_LIVE,
	STORE_RENAMED,
	UNCHANGED_TEST,
	attackRule,
	control,
	git,
	inContainer,
	looksGood,
	keptBranches,
	madeAgain,
	pipelineControl,
	projects,
	releaseEnded,
	releaseState,
	releaseSummary,
	pinAssistant,
	pinnedAssistant,
	startedAgainByProgram,
	tried
} from './support';

const named = () => join(DEV as string, NAMED);

/** Opens the page, the change being tried, answering its id. */
async function opened(page: Page, request: APIRequestContext): Promise<string> {
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	const id = (await projects(request)).change.id;
	expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
	expect(git(named(), 'show', `main:${STORE}`).join('\n') + '\n', 'Live with sign in').toBe(STORE_LIVE);
	return id;
}

/**
 * Waits until OfficeAssistant took in what is live, which it does once by itself
 * after it starts, so what another computer pushes next is found by the release.
 */
async function tookInLive() {
	const started = Date.parse(execFileSync('docker', ['inspect', '--format', '{{.State.StartedAt}}', CONTAINER],
		{ encoding: 'utf8' }).trim());
	const fetched = join(named(), '.git', 'FETCH_HEAD');
	await expect.poll(() => existsSync(fetched) && statSync(fetched).size > 0 && statSync(fetched).mtimeMs > started,
		{ message: 'OfficeAssistant took in what is live', timeout: 120_000 }).toBe(true);
}

/** Presses Release, answering what the change holds as it is pressed. */
async function pressRelease(page: Page, request: APIRequestContext): Promise<string> {
	const prototype = git(named(), 'rev-parse', 'HEAD')[0];
	const before = (await releaseState(request)).run;
	await clickRelease(page);
	// Until it starts, the release read is still the one before, already ended
	await expect.poll(async () => (await releaseState(request)).run, { timeout: 120_000, intervals: [500] })
		.toBeGreaterThan(before);
	return prototype;
}

/** Presses Release, when it is refused or asks the person first, so nothing starts. */
async function clickRelease(page: Page) {
	await page.getByRole('button', { name: 'Release', exact: true }).click();
}

/**
 * The change back as it was, to be tried. What the person did in the window
 * since Release was pressed is kept first, in the change's history, so its
 * commit moves on.
 */
async function asItWas(page: Page, request: APIRequestContext, id: string, prototype: string) {
	await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeVisible({ timeout: 600_000 });
	expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
	expect(git(named(), 'branch', '--show-current')).toEqual([`change/${id}`]);
	expect(git(named(), 'diff', '--name-only', prototype, 'HEAD', '--', '.', ':!changes')).toEqual([]);
	expect(git(named(), 'merge-base', '--is-ancestor', prototype, 'HEAD')).toEqual([]);
	expect(git(named(), 'status', '--porcelain', '--untracked-files=all', '--', '.', ':!.release')).toEqual([]);
	expect(git(named(), 'branch', '--list', 'release')).toEqual([]);
	await tried(page, request, GOOD_MORNING);
}

/** Only how it looks changed, so the tests stage writes none. */
const looksOnly = (id: string) => ({
	name: 'looks only',
	match: 'the tests stage',
	reply: 'Only how it looks changed, so no test is needed.',
	writeFiles: [{ path: `changes/${id}/tests.json`, content: JSON.stringify({ version: 1, reason: 'looks_only' }) }]
});

/** Made again cleanly, with its summary, and anything more given. */
const cleaned = (id: string, more: { path: string; content: string }[] = [], summary = true) => ({
	name: 'clean',
	match: 'the clean code stage',
	reply: 'I made the change again cleanly.',
	writeFiles: [...madeAgain(NAMED, id), ...more, ...(summary ? [releaseSummary(id, 'Kinder words when the shop can not be reached.')] : [])]
});

/** The greeting changed, so the greeting's test no longer passes. */
const EVENING = { path: GREETING, content: GOOD_MORNING_GREETING.replace(GOOD_MORNING, 'Good evening, welcome to the shop') };

/** A rule of the code's quality turned off, which the quality rules refuse. */
const RULE_OFF = {
	path: 'app/src/main/java/app/Hours.java',
	content: 'package app;\n\n/**\n * Opening hours, still to come.\n */\nfinal class Hours {\n\n'
		+ '\t@SuppressWarnings("PMD")\n\tprivate int unused;\n\n\tprivate Hours() {\n\t}\n}\n'
};

/** A test failing whatever the code, as nothing says it. */
const FAILING_TEST = {
	path: 'tests/web/hours.spec.ts',
	content: `import { expect, test } from '../fixtures';

test('shows the opening hours', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Open 9 to 5, every day but Sunday')).toBeVisible();
});
`
};

/** Why a release goes back, by what the AI does in each stage. */
const GOES_BACK: { stage: string; status: string; rules: (id: string) => object[] }[] = [
	{ stage: 'tests', status: 'no_tests', rules: () => [{ name: 'tests', match: 'the tests stage', reply: 'There is nothing to test.' }] },
	{ stage: 'tests', status: 'check_failed', rules: () => [{ name: 'tests', match: 'the tests stage', reply: 'I wrote a test.', writeFiles: [FAILING_TEST] }] },
	{ stage: 'clean_code', status: 'tests_changed', rules: (id) => [looksOnly(id), cleaned(id, [UNCHANGED_TEST])] },
	{ stage: 'clean_code', status: 'no_summary', rules: (id) => [looksOnly(id), cleaned(id, [], false)] },
	{ stage: 'clean_code', status: 'check_failed', rules: (id) => [looksOnly(id), cleaned(id, [EVENING])] },
	{ stage: 'clean_code', status: 'quality_failed', rules: (id) => [looksOnly(id), cleaned(id, [RULE_OFF])] },
	{ stage: 'security', status: 'no_report', rules: (id) => [looksOnly(id), cleaned(id),
		{ name: 'security', match: 'the security stage', reply: 'I attacked your application.' }] },
	// A test added while fixing is the fix's own, so only a test already there changed counts
	{ stage: 'security', status: 'tests_changed', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [], [{
		path: HOME_TEST, content: `${readFileSync(join(named(), HOME_TEST), 'utf8')}// Changed while attacking\n`
	}])] },
	{ stage: 'security', status: 'not_attacked', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [], [], ENDPOINTS.slice(1))] },
	{ stage: 'security', status: 'no_test', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [{
		severity: 'high', issue: 'Anyone could read the shop\'s name', where: 'GET /api/greeting', fixed: true,
		test: 'tests/web/never-written.spec.ts'
	}], [])] },
	{ stage: 'security', status: 'not_fixed', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [{
		severity: 'critical', issue: 'Anyone could change the shop\'s name', where: 'GET /api/greeting', fixed: false
	}], [])] },
	{ stage: 'security', status: 'check_failed', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [], [EVENING])] },
	{ stage: 'security', status: 'quality_failed', rules: (id) => [looksOnly(id), cleaned(id), attackRule(id, [], [RULE_OFF])] }
];

stage('changing', () => {
	test('releases in place of another computer\'s change, waits for a busy AI, and goes back when the tests do not test the change', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
		// The AI is busy, so the release waits, then asks again by itself. Its
		// tests then pass without the change, so test nothing of it, three times,
		// and the change goes back to being tried, as it was
		await control(request, '/rules', { rules: [{ name: 'busy', match: 'the tests stage', error: 'busy' }, ...RULES] });

		// Another computer is releasing another change, so the person is asked
		// first, and releases theirs in its place, taking the release branch
		const other = '2026-12-01T08-00-00Z';
		pipelineControl('hold-release', { change: other });
		const held = keptBranches().release;
		const prototype = git(named(), 'rev-parse', 'HEAD')[0];
		await clickRelease(page);
		await expect(page.getByText(/^Another change is being released, from this computer or another/))
			.toBeVisible({ timeout: 60_000 });
		// Who started it, when, and how far it got, so the person can ask them first
		await expect(page.getByText(/It was started by Another on .+\. It is writing its tests\./)).toBeVisible();
		expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
		expect(keptBranches().release, 'Left as it was').toBe(held);

		// Taken by someone else before the person chose, so they are asked again, about theirs
		pipelineControl('hold-release', { change: '2026-12-01T08-30-00Z', person: 'Someone Else' });
		const later = keptBranches().release;
		await page.getByRole('button', { name: 'Release mine in its place' }).click();
		await expect(page.getByText(/It was started by Someone Else on .+\./)).toBeVisible({ timeout: 60_000 });
		expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
		expect(keptBranches().release, 'Not what the person chose to replace').toBe(later);
		await page.getByRole('button', { name: 'Release mine in its place' }).click();
		await expect(page.getByText('Your AI is busy, so waiting a moment, then trying again.')).toBeVisible({ timeout: 120_000 });
		expect(keptBranches().release, 'Taken by this change').toBe(git(named(), 'rev-parse', 'release')[0]);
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
			expect(tested.at(-1)!.text).toContain('The last try failed: not_testing_change');
		}
		await asItWas(page, request, id, prototype);
	});

	test('pauses as OfficeAssistant itself went wrong, the AI saying what it found, and carries on once started again newer', async ({ page, request }) => {
		allow(1_800_000);
		const good = pinnedAssistant();
		try {
			// An OfficeAssistant with a fault of its own: Git can not make the code
			// before the change, so the tests can not be run against it
			pinAssistant(BROKEN_ASSISTANT);
			await startedAgainByProgram(request);
			const id = await opened(page, request);
			await control(request, '/rules', {
				rules: [
					{ name: 'fault', match: 'Office Assistant itself failed checking the tests stage',
						reply: 'Office Assistant could not make your code as it was before this change, so your tests could not be run against it. This is not your change.' },
					{ name: 'tests', match: 'the tests stage', reply: 'I wrote a test.', writeFiles: [UNCHANGED_TEST] },
					...RULES
				]
			});
			const prototype = await pressRelease(page, request);

			// Paused at once, as trying again can not mend it, the AI saying what it found
			await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 600_000, intervals: [2_000] })
				.toBe('paused');
			expect(await releaseState(request)).toMatchObject({ stage: 'tests', status: 'officeassistant_fault' });
			await expect(page.getByText(await wordsOf('paused.officeassistant_fault'))).toBeVisible({ timeout: 60_000 });
			await expect(page.locator('.ai-answer').filter({ hasText: 'Office Assistant could not make your code' }))
				.toHaveCount(1, { timeout: 60_000 });
			await expect(page.getByText('No fix is out yet. Try again later, or start Office Assistant again.')).toBeVisible();
			{
				const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
				const tested = turns.filter((turn) => turn.text.includes(`Release the change ${id}`));
				expect(tested.map((turn) => turn.rule), 'Not tried again').toEqual(['tests', 'fault']);
			}

			// A fix is published, so the page says to start OfficeAssistant again
			pinAssistant(good);
			await expect(page.getByText('A newer Office Assistant is out, which may mend this. Start Office Assistant again, '
				+ 'as you did the first time, to get it, then press Try again.')).toBeVisible({ timeout: 120_000 });
			await startedAgainByProgram(request);
			await page.goto(ASSISTANT);
			expect(await releaseState(request)).toMatchObject({ stage: 'tests', outcome: 'paused', status: 'officeassistant_fault' });

			// Tried again, the tests are run against the code before the change,
			// which they pass, so test nothing of it
			await control(request, '/rules', {
				rules: [{ name: 'untested', match: 'the tests stage', reply: 'I wrote a test.', writeFiles: [UNCHANGED_TEST] }, ...RULES]
			});
			await page.getByRole('button', { name: 'Try again', exact: true }).click();
			await expect(page.getByText('The last try did not pass, so trying again, 2 of 3.')).toBeVisible({ timeout: 600_000 });
			await page.getByRole('button', { name: 'Cancel release' }).click();
			await page.getByRole('button', { name: 'Yes, cancel the release' }).click();
			expect(await releaseEnded(request)).toMatchObject({ outcome: 'cancelled' });
			await asItWas(page, request, id, prototype);
		} finally {
			// The stages after start from the OfficeAssistant tested
			pinAssistant(good);
		}
	});

	test('says another change is going live, so this one is released once it is live', async ({ page, request }) => {
		allow(600_000);
		const id = await opened(page, request);
		const held = keptBranches().release;
		pipelineControl('hold-release', { change: '2026-12-01T09-00-00Z', deploying: true });
		try {
			await clickRelease(page);
			await expect(page.getByText('Another change is going live right now. Press Release again once it is live.'))
				.toBeVisible({ timeout: 120_000 });
			expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
			expect(keptBranches().release, 'Never taken').not.toBe(held);
		} finally {
			pipelineControl('held-stopped');
		}
		expect((await projects(request)).change).toMatchObject({ stage: 'prototyping', id });
	});

	test('says the AI is still joining what went live, as a join is under way', async ({ page, request }) => {
		allow(600_000);
		const id = await opened(page, request);
		// A join left open, as when what went live is joined by hand
		const work = `/work/${NAMED}`;
		const asGit = (...args: string[]) => inContainer('git', '-C', work, '-c', 'user.name=Person',
			'-c', 'user.email=person@example.com', ...args).trim();
		const other = asGit('commit-tree', 'HEAD~1^{tree}', '-p', 'HEAD~1', '-m', 'Joined by hand');
		asGit('merge', '--no-ff', '--no-commit', other);
		try {
			await expect.poll(async () => (await projects(request)).change.joining, { timeout: 60_000 }).toBe(true);
			await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeVisible({ timeout: 300_000 });
			await clickRelease(page);
			await expect(page.getByText('Your AI is still joining your change with what went live. '
				+ 'Try it once it is done, then press Release again.')).toBeVisible({ timeout: 60_000 });
			expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
		} finally {
			asGit('merge', '--abort');
		}
		expect((await projects(request)).change).toMatchObject({ stage: 'prototyping', id, joining: false });
	});

	test('pauses as the AI can not pay, is busy, or stops answering, carrying on from where it paused', async ({ page, request }) => {
		allow(2_400_000);
		const id = await opened(page, request);
		const atTests = (rule: object) => control(request, '/rules', { rules: [{ name: 'tests', match: 'the tests stage', ...rule }, ...RULES] });
		const carryOn = page.getByRole('button', { name: 'Carry on', exact: true });

		// The AI's account can not pay
		await atTests({ error: 'billing' });
		const prototype = await pressRelease(page, request);
		await expect(page.getByText("Your AI's account could not pay for this. Check your account with the AI's provider, "
			+ 'then press Carry on.')).toBeVisible({ timeout: 120_000 });
		expect(await releaseState(request)).toMatchObject({ outcome: 'paused', stage: 'tests', status: 'billing' });

		// Busy, so waited for and asked once more, still busy
		await atTests({ error: 'busy' });
		await carryOn.click();
		await expect(page.getByText('Your AI is busy, so waiting a moment, then trying again.')).toBeVisible({ timeout: 120_000 });
		await expect(page.getByText('Your AI is busy. Press Carry on again in a moment, when it may be less busy.'))
			.toBeVisible({ timeout: 300_000 });

		// Saying nothing for longer than the release waits, twice
		await atTests({ reply: 'I am still thinking.', delaySeconds: 330 });
		await carryOn.click();
		await expect(page.getByText('Your AI stopped answering, twice. Press Carry on to ask it again.'))
			.toBeVisible({ timeout: 1_200_000 });
		expect(await releaseState(request)).toMatchObject({ outcome: 'paused', stage: 'tests', status: 'silent' });
		{
			const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
			const tested = turns.filter((turn) => turn.text.includes(`Release the change ${id}: the tests stage`));
			expect(tested.map((turn) => turn.rule)).toEqual(['tests', 'tests', 'tests', 'tests', 'tests']);
		}

		await page.getByRole('button', { name: 'Cancel release' }).click();
		await page.getByRole('button', { name: 'Yes, cancel the release' }).click();
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'cancelled' });
		await asItWas(page, request, id, prototype);
	});

	test('pauses as the AI is signed out, then is cancelled, after a warning', async ({ page, request }) => {
		allow(900_000);
		const id = await opened(page, request);
		await control(request, '/rules', { rules: [{ name: 'signed out', match: 'the tests stage', error: 'signed_out' }, ...RULES] });
		const prototype = await pressRelease(page, request);
		await expect(page.getByText(/^Your release is paused, with everything done so far kept\./)).toBeVisible({ timeout: 120_000 });
		await page.getByRole('button', { name: 'Cancel release' }).click();
		await expect(page.getByText('Cancel the release? Everything done so far is lost. Releasing again starts from the beginning, using your AI again for every step.'))
			.toBeVisible();
		await page.getByRole('button', { name: 'Yes, cancel the release' }).click();
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'cancelled' });
		await expect(page.locator('.ai-error').last()).toHaveText(
			'The release was cancelled. Your change is back as it was, so you can keep trying it, then press Release again.');
		await asItWas(page, request, id, prototype);
	});

	test('goes back when made again renaming a field of the key value store that is live', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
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
		const prototype = await pressRelease(page, request);
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'store_shape_changed' });
		await expect(page.locator('.ai-error').last()).toHaveText('Your change would stop your application reading what it already keeps.'
			+ ' Your change is back as it was, so you can keep trying it, then press Release again.');
		{
			const turns: { text: string; rule: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
			const cleaned = turns.filter((turn) => turn.text.includes(`Release the change ${id}: the clean code stage`));
			expect(cleaned.map((turn) => turn.rule)).toEqual(['renamed', 'renamed', 'renamed']);
			expect(cleaned.at(-1)!.text).toContain('The last try failed: store_shape_changed');
		}
		expect(readFileSync(join(named(), STORE), 'utf8'), 'The prototype keeps the field added').toBe(STORE_ADDED);
		await asItWas(page, request, id, prototype);
	});

	test('goes back as another computer takes the release branch while the tests are written', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		await control(request, '/rules', { rules: [{ ...looksOnly(id), delaySeconds: 90 }, ...RULES] });
		const prototype = await pressRelease(page, request);
		await expect.poll(async () => (await releaseState(request)).stage, { timeout: 120_000 }).toBe('tests');
		// Taken by this release in AWS first, then by the other computer
		await expect.poll(() => {
			const local = git(named(), 'branch', '--list', 'release').length > 0 ? git(named(), 'rev-parse', 'release')[0] : null;
			return local !== null && keptBranches().release === local;
		}, { timeout: 60_000 }).toBe(true);
		pipelineControl('hold-release', { change: '2026-12-01T10-00-00Z' });
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'tests', status: 'release_taken' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.tests/release_taken'));
		await asItWas(page, request, id, prototype);
	});

	test('goes back as main kept in AWS changed where main here did, so they can not be joined', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		await tookInLive();
		// main here has a change not yet kept in AWS, and another computer kept
		// another, to the same lines
		const page0 = git(named(), 'show', `main:${SIGN_IN_PAGE}`).join('\n') + '\n';
		inContainer('sh', '-c', `cd /work/${NAMED} && export GIT_INDEX_FILE=$(mktemp -u) && git read-tree main`
			+ ` && blob=$(printf '%s' "$0" | git hash-object -w --stdin)`
			+ ` && git update-index --cacheinfo 100644,$blob,${SIGN_IN_PAGE}`
			+ ` && commit=$(git -c user.name=Person -c user.email=person@example.com commit-tree $(git write-tree) -p main -m 'One way')`
			+ ' && git update-ref refs/heads/main $commit && rm -f "$GIT_INDEX_FILE"', page0 + '// One way\n');
		pipelineControl('push-main', { file: SIGN_IN_PAGE, content: page0 + '// Another way\n' });
		const prototype = await pressRelease(page, request);
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'tests', status: 'main_conflict' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.tests/main_conflict'));
		await asItWas(page, request, id, prototype);
	});

	test('goes back to join what went live on another computer, as it changed what the change did', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		await tookInLive();
		const page0 = git(named(), 'show', `main:${SIGN_IN_PAGE}`).join('\n') + '\n';
		const changed = readFileSync(join(named(), SIGN_IN_PAGE), 'utf8');
		expect(changed, 'The change changed the page').not.toBe(page0);
		pipelineControl('push-main', { file: SIGN_IN_PAGE, content: changed.replace(KINDER, 'The shop is closed just now.') });
		await pressRelease(page, request);
		expect(await releaseEnded(request)).toMatchObject({ outcome: 'went_back', stage: 'tests', status: 'joining_main' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.tests/joining_main'));
		await expect.poll(async () => (await projects(request)).change, { timeout: 60_000 })
			.toMatchObject({ stage: 'prototyping', id, joining: true });
	});

	for (const back of GOES_BACK) {
		test(`goes back as ${back.stage}'s try is ${back.status}, three times`, async ({ page, request }) => {
			allow(1_800_000);
			const id = await opened(page, request);
			// Each attack takes a few seconds, as the page reads the release once a
			// second, so sees each try, as it does an AI's
			const rules = back.rules(id).map((rule) => (rule as { match?: string }).match === 'the security stage'
				? { delaySeconds: 4, ...rule } : rule);
			await control(request, '/rules', { rules: [...rules, ...RULES] });
			const prototype = await pressRelease(page, request);
			let ended = await releaseEnded(request);
			if (back.stage === 'security') {
				// Attacked only once the person says it looks good in final review
				expect(ended).toMatchObject({ outcome: 'ready', stage: 'review' });
				ended = await looksGood(page, request);
			}
			expect(ended).toMatchObject({ outcome: 'went_back', stage: back.stage, status: back.status });
			await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf(`release.${back.stage}/${back.status}`));
			// The conversation says why the stage or its tests are done again, each time they are
			const oneOff = /^Not every test passed\. Running them once more/;
			const fixing = (failed: string, tries: number) => new RegExp(`^${failed}.+ Try ${tries} of 3\\.$`);
			// Its one follow up is said in the try, then again as the next try starts
			const others = back.status === 'not_fixed'
				? [/so your AI is fixing it\.$/, fixing('The security check found', 2), fixing('The security check found', 3)]
				: [/ Try 2 of 3\.$/, / Try 3 of 3\.$/];
			const notices: Record<string, RegExp[]> = {
				check_failed: [oneOff, fixing('The tests still did not pass', 2), oneOff, fixing('The tests still did not pass', 3), oneOff],
				quality_failed: [fixing('The tests passed, but the code', 2), fixing('The tests passed, but the code', 3)]
			};
			if (notices[back.status] || back.stage === 'security') {
				await expect(page.locator('.release-notice:not(.own-check)')).toHaveText(notices[back.status] ?? others);
			} // else the mock's try is over within the second the page reads it in
			if (back.status === 'check_failed') {
				// Office Assistant's own run of the tests is said to be its own
				await expect(page.locator('.own-check').first())
					.toHaveText('Your AI has finished this part. Office Assistant is now running the tests itself, to be sure they pass.');
			}
			if (back.stage === 'security') {
				// Made again cleanly before, so kept, to be tried
				await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeVisible({ timeout: 600_000 });
				expect((await projects(request)).change).toEqual({ stage: 'prototyping', id, building: false, joining: false });
			} else {
				await asItWas(page, request, id, prototype);
			}
		});
	}
});
