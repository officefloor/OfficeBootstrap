// The stage change-review: the second change in final review, only its words
// changed, so with no test, and a field added to the key value store.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	CONTROL,
	DEV,
	GOOD_MORNING,
	GOOD_MORNING_GREETING,
	GREETING,
	KINDER,
	NAMED,
	OPENING_HOURS,
	READY,
	RULES,
	SIGN_IN_PAGE,
	STORE,
	STORE_ADDED,
	STORE_RENAMED,
	UNCHANGED_TEST,
	answered,
	answeredThenChecked,
	attackRule,
	control,
	git,
	keptBranches,
	looksGood,
	madeAgain,
	nextRunEnded,
	pipelineControl,
	pressReleaseOf,
	projects,
	releaseState,
	releaseSummary,
	send,
	tried
} from './support';

const named = () => join(DEV as string, NAMED);

/** Opens the page, the change in final review, answering its id. */
async function opened(page: Page, request: APIRequestContext): Promise<string> {
	await page.goto(ASSISTANT);
	await expect(page.getByText(READY)).toBeVisible({ timeout: 60_000 });
	return (await projects(request)).change.id;
}

/** Released again, only its words changed, to final review. */
async function releasedAgain(page: Page, request: APIRequestContext, id: string, summary: string) {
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
				writeFiles: [...madeAgain(NAMED, id), releaseSummary(id, summary)]
			},
			attackRule(id, [], []),
			...RULES
		]
	});
	expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
}

/** The greeting changed, so the greeting's test no longer passes. */
const EVENING = { path: GREETING, content: GOOD_MORNING_GREETING.replace(GOOD_MORNING, 'Good evening, welcome to the shop') };

/** The application's class, as the change left it, each fix a few lines of it within final review's limit. */
const APPLICATION = 'app/src/main/java/app/Application.java';
const application = () => readFileSync(join(named(), APPLICATION), 'utf8');

/** A rule of the code's quality turned off, which the quality rules refuse. */
const ruleOff = () => ({
	path: APPLICATION,
	content: application().replace(/(public class Application implements[^{]*\{\n)/, '$1\n\t@SuppressWarnings("PMD")\n\tprivate int unused;\n')
});

const FIX_GOES_BACK: { status: string; files: () => { path: string; content: string }[] }[] = [
	{ status: 'check_failed', files: () => [EVENING] },
	{ status: 'quality_failed', files: () => [ruleOff()] }
];

stage('change-review', () => {
	test('is in final review with no test, as only how it looks changed', async ({ page, request }) => {
		const id = await opened(page, request);
		await expect(page.locator('.review-figures')).toHaveText(/^No test was needed, as only how it looks changed\./);
		expect(git(named(), 'log', '--format=%s', 'main..release'))
			.toEqual([`Make the change ${id} again cleanly`, `Release the change ${id}`]);
		expect(JSON.parse(readFileSync(join(named(), 'changes', id, 'tests.json'), 'utf8')).reason).toBe('looks_only');
		expect(readFileSync(join(named(), SIGN_IN_PAGE), 'utf8')).toContain(KINDER);
		expect(existsSync(join(named(), UNCHANGED_TEST.path))).toBe(false);
		await tried(page, request, GOOD_MORNING);
	});

	test('goes back when a fix renames a field of the key value store that is live, then is in final review again once put back', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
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
		const titledRun = (await releaseState(request)).run;
		await send(page, 'Please call the shop\'s name its title');
		await answeredThenChecked(page, request, /^I named the shop's title\./);
		expect(await nextRunEnded(request, titledRun))
			.toMatchObject({ outcome: 'went_back', stage: 'review', status: 'store_shape_changed' });
		await expect(page.locator('.ai-error').last()).toHaveText('Your change would stop your application reading what it already keeps. '
			+ 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.');
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'prototyping', id, building: false, joining: false });
		{
			const turns: { text: string }[] = (await (await request.get(`${CONTROL}/record`)).json()).turns;
			expect(turns.filter((turn) => turn.text.includes(`Release the change ${id}: final review`)), 'Not the AI\'s to fix')
				.toHaveLength(0);
		}
		expect(git(named(), 'branch', '--show-current')).toEqual([`change/${id}`]);
		expect(git(named(), 'log', '-1', '--format=%s')).toEqual([`Take the release candidate of the change ${id} back to prototyping`]);
		expect(readFileSync(join(named(), STORE), 'utf8'), 'The fix is kept').toBe(STORE_RENAMED);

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
		await releasedAgain(page, request, id, 'Kinder words when the shop can not be reached.');
		await expect(page.getByText(READY)).toBeVisible();
	});

	test('goes back with its fixes when they change too much, then is released again to final review', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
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
		expect(git(named(), 'branch', '--show-current')).toEqual([`change/${id}`]);
		expect(git(named(), 'branch', '--list', 'release')).toEqual([]);
		expect(git(named(), 'log', '-1', '--format=%s')).toEqual([`Take the release candidate of the change ${id} back to prototyping`]);
		expect(readFileSync(join(named(), OPENING_HOURS.path), 'utf8')).toBe(OPENING_HOURS.content);
		expect(readFileSync(join(named(), SIGN_IN_PAGE), 'utf8')).toContain(KINDER);

		// Released again, with its fixes kept
		await tried(page, request, GOOD_MORNING);
		await releasedAgain(page, request, id, 'Kinder words, and the opening hours.');
		await expect(page.locator('.review-figures')).toHaveText(/^No test was needed, as only how it looks changed\./);
		expect(readFileSync(join(named(), OPENING_HOURS.path), 'utf8')).toBe(OPENING_HOURS.content);
	});

	test('goes back as another computer took the release branch while a fix in final review was checked', async ({ page, request }) => {
		allow(900_000);
		const id = await opened(page, request);
		// A small fix asked for in final review, checked once another computer
		// took the release branch
		await control(request, '/rules', {
			rules: [{
				name: 'note', match: 'add a note', reply: 'I added the note. {mcp}',
				writeFiles: [{ path: 'web/src/note.txt', content: 'Open every day.\n' }],
				mcp: [{ name: 'build', arguments: {} }]
			}, ...RULES]
		});
		pipelineControl('hold-release', { change: '2026-12-01T11-00-00Z' });
		const readyRun = (await releaseState(request)).run;
		await send(page, 'Please add a note');
		expect(await nextRunEnded(request, readyRun)).toMatchObject({ outcome: 'went_back', stage: 'review', status: 'release_taken' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.review/release_taken'));
		await expect.poll(async () => (await projects(request)).change, { timeout: 60_000 })
			.toEqual({ stage: 'prototyping', id, building: false, joining: false });
	});

	test('goes back as another computer released a change while this one was in final review, so main in AWS moved on', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
		// Released from another computer meanwhile, which took the release branch,
		// went live, and let it go
		const theirs = JSON.parse(pipelineControl('push-main', { file: 'web/src/other.txt', content: 'Released on another computer.\n' })).commit;
		await control(request, '/rules', { rules: [attackRule(id, [], []), ...RULES] });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'release_taken' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.going_live/release_taken'));
		// main in AWS never moved from here, and this change's release branch is let go
		const kept = keptBranches();
		expect(kept.main).toBe(theirs);
		expect(kept.release).toBeUndefined();
		await expect.poll(async () => (await projects(request)).change, { timeout: 60_000 })
			.toEqual({ stage: 'prototyping', id, building: false, joining: false });
	});

	for (const back of FIX_GOES_BACK) {
		test(`goes back with its fixes as a fix is ${back.status}, three times`, async ({ page, request }) => {
			allow(1_800_000);
			const id = await opened(page, request);
			const fix = { reply: 'I added the opening hours. {mcp}', writeFiles: back.files(), mcp: [{ name: 'build', arguments: {} }] };
			await control(request, '/rules', {
				rules: [{ name: 'fix', match: 'opening hours to the page', ...fix },
					{ name: 'fixing', match: `Release the change ${id}: final review`, ...fix }, ...RULES]
			});
			const readyRun = (await releaseState(request)).run;
			await send(page, 'Please add the opening hours to the page');
			expect(await nextRunEnded(request, readyRun)).toMatchObject({ outcome: 'went_back', stage: 'review', status: back.status });
			await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf(`release.review/${back.status}`));
			await expect.poll(async () => (await projects(request)).change, { timeout: 60_000 })
				.toEqual({ stage: 'prototyping', id, building: false, joining: false });
		});
	}
});
