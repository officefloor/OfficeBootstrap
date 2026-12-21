// The stage changing: the first change live, and the next asked for and being
// tried, kinder words when the shop can not be reached and a field added to
// the key value store. Each test presses Release, and the release goes back,
// leaving the change as it was.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	CONTROL,
	DEV,
	GOOD_MORNING,
	NAMED,
	RULES,
	STORE,
	STORE_ADDED,
	STORE_LIVE,
	STORE_RENAMED,
	UNCHANGED_TEST,
	control,
	git,
	keptBranches,
	madeAgain,
	pipelineControl,
	projects,
	releaseEnded,
	releaseState,
	releaseSummary,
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

/** Presses Release, answering what the change holds as it is pressed. */
async function pressRelease(page: Page): Promise<string> {
	const prototype = git(named(), 'rev-parse', 'HEAD')[0];
	await page.getByRole('button', { name: 'Release', exact: true }).click();
	return prototype;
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
		const prototype = await pressRelease(page);
		await expect(page.getByText(/^Another change is being released, from this computer or another/))
			.toBeVisible({ timeout: 60_000 });
		expect((await releaseState(request)).outcome, 'Nothing started').not.toBe('running');
		expect(keptBranches().release, 'Left as it was').toBe(held);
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

	test('pauses as the AI is signed out, then is cancelled, after a warning', async ({ page, request }) => {
		allow(900_000);
		const id = await opened(page, request);
		await control(request, '/rules', { rules: [{ name: 'signed out', match: 'the tests stage', error: 'signed_out' }, ...RULES] });
		const prototype = await pressRelease(page);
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
		const prototype = await pressRelease(page);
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
});
