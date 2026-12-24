// The stage priced: the database live, then the next change adds a price in a
// second migration, keeping the seed data matching, and stops mapping the
// note, which stays in the table. It is being tried.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	DATABASE,
	DEV,
	GOOD_MORNING,
	MIGRATIONS,
	NAMED,
	ORDER_FORM,
	PRICES_TEST,
	PRODUCT_ENDPOINTS,
	PRICE_LIST,
	RULES,
	SEED_PRICED,
	SUMMARIES,
	V1,
	V1_CHANGED,
	V3,
	type Written,
	application,
	attackRule,
	calls,
	cleanCodeTurns,
	commitsOf,
	control,
	giveExamples,
	liveMigrations,
	localProducts,
	looksGood,
	madeAgain,
	madeAgainWith,
	mcpContent,
	nextRunEnded,
	onMain,
	pressReleaseOf,
	releaseSummary,
	projects,
	releaseRules,
	requirements,
	startChange,
	testsProducts,
	tried
} from './support';

const BACK = 'Your change is back as it was, so you can keep trying it, then press Release again.';

const TESTS = [PRICES_TEST, testsProducts(SEED_PRICED.content)];

/** Opens the page, the prices being tried, answering the change's id. */
async function opened(page: Page, request: APIRequestContext): Promise<string> {
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	return (await projects(request)).change.id;
}

/** A new migration older than the one the live database applied, so never applied. */
const V0 = { path: `${MIGRATIONS}/V0__add_product_size.sql`,
	content: '-- The size of each product\nALTER TABLE product ADD COLUMN size VARCHAR(255);\n' };
/** Two changes of the schema in one migration, which DSQL refuses. */
const TWO_CHANGES = { path: `${MIGRATIONS}/V3__add_product_size_and_colour.sql`,
	content: '-- The size and colour of each product\nALTER TABLE product ADD COLUMN size VARCHAR(255);\n'
		+ 'ALTER TABLE product ADD COLUMN colour VARCHAR(255);\n' };
/** A migration of a table there is not, so it can not be applied to check it. */
const NO_TABLE = { path: `${MIGRATIONS}/V3__add_shelf_size.sql`,
	content: '-- The size of each shelf\nALTER TABLE shelf ADD COLUMN size VARCHAR(255);\n' };
/** The first migration deleted, though the live database applied it. */
const V1_GONE: Written = { path: V1, delete: true };

/** Why a release of the prices goes back, by what the AI writes making it again cleanly, or attacking it. */
const GOES_BACK: { stage: 'clean_code' | 'security'; status: string; files: (id: string) => Written[] }[] = [
	{ stage: 'clean_code', status: 'migration_missing', files: () => [V1_GONE] },
	{ stage: 'clean_code', status: 'migration_out_of_order', files: () => [V0] },
	{ stage: 'clean_code', status: 'migration_refused', files: () => [TWO_CHANGES] },
	{ stage: 'clean_code', status: 'schema_not_checked', files: () => [NO_TABLE] },
	{ stage: 'security', status: 'migration_changed', files: () => [V1_CHANGED] },
	{ stage: 'security', status: 'migration_missing', files: () => [V1_GONE] },
	{ stage: 'security', status: 'migration_out_of_order', files: () => [V0] },
	{ stage: 'security', status: 'migration_refused', files: () => [TWO_CHANGES] },
	{ stage: 'security', status: 'schema_cleaned_too_soon', files: () => [V3] },
	{ stage: 'security', status: 'schema_not_checked', files: () => [NO_TABLE] }
];

stage('priced', () => {
	test('is told the first migration is live, from main, with no AWS sign in', async ({ page, request }) => {
		await opened(page, request);
		expect((await calls(request, 'made'))[0]).toEqual(['live_migrations', 'live', false]);
		expect(await mcpContent(request, 'made', 'live_migrations')).toContain('V1__create_product.sql');
		expect(localProducts().find((product) => product.name === 'Bread')?.price).toBe(4.5);
	});

	test('goes back when made again changing the first migration, which is live', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		// Made again cleanly with the first migration changed, which the live
		// database can not follow, three times, telling the AI which, before any
		// check runs
		await control(request, '/rules', {
			rules: releaseRules(id, TESTS, madeAgainWith(id, [V1_CHANGED]), 'Each product says what it costs.',
				[], [{ name: 'live_migrations', arguments: {} }])
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
			.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'migration_changed' });
		// Told what is live as read from AWS as the release started, so the AI
		// changing the first migration all the same is caught
		expect(await calls(request, 'clean')).toEqual([['live_migrations', 'live', false]]);
		expect(await mcpContent(request, 'clean', 'live_migrations')).toContain('V1__create_product.sql');
		await expect(page.locator('.ai-error').last())
			.toHaveText(`Your change would change how your live application's database was already set up. ${BACK}`);
		const cleaned = await cleanCodeTurns(request, id);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: migration_changed');
		expect(cleaned.at(-1)!.text).toContain('Migration V1__create_product.sql was changed.');
		await tried(page, request, GOOD_MORNING);
	});

	test('goes back when made again removing the note the live code still maps', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		// Made again cleanly with the note removed in the same release that stops
		// mapping it, so the code that is live would fail part way, three times
		await control(request, '/rules', {
			rules: releaseRules(id, TESTS, madeAgainWith(id, [V3]), 'Each product says what it costs.')
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
			.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'schema_cleaned_too_soon' });
		await expect(page.locator('.ai-error').last()).toHaveText('Your change would remove from your database what your live '
			+ `application still uses, while it is being replaced. ${BACK}`);
		const cleaned = await cleanCodeTurns(request, id);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: schema_cleaned_too_soon');
		expect(cleaned.at(-1)!.text).toContain('After migration V3__remove_product_note.sql, the code that is live no longer matches the database');
		expect(liveMigrations(), 'Nothing applied').toEqual(['V1__create_product.sql']);
		await tried(page, request, GOOD_MORNING);
	});

	test('goes back as the live database can not be read as it goes live, so the change is not checked against it', async ({ page, request }) => {
		allow(1_800_000);
		const id = await opened(page, request);
		await control(request, '/rules', { rules: releaseRules(id, TESTS, madeAgain(NAMED, id), 'Each product says what it costs.') });
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		// The live database stops answering after final review, so what it applied
		// is not read as the change goes live, and nothing is put live unchecked
		execFileSync('docker', ['stop', DATABASE]);
		try {
			expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'schema_not_checked' });
		} finally {
			execFileSync('docker', ['start', DATABASE]);
		}
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.going_live/schema_not_checked'));
	});

	test('reads the spreadsheet and PDF the person gives, building from them, and the change after finds their summaries on main', async ({ page, request }) => {
		allow(2_400_000);
		const id = await opened(page, request);
		const named = join(DEV as string, NAMED);
		// The person gives the price list and order form they already use, so what
		// is built matches how they work
		await giveExamples(page, request, id);

		// Released, the files stay on this computer
		await control(request, '/rules', { rules: releaseRules(id, TESTS, madeAgain(NAMED, id), 'Each product says what it costs.') });
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });

		// The files' summaries went live with the change that was given them, so
		// the next change's AI finds what each showed, without the files
		await startChange(page, request, 'Please sell gift cards', {
			reply: 'I added the gift card.', files: [], mcp: [{ name: 'build', arguments: {} }]
		});
		expect(JSON.parse(onMain(`changes/${id}/requirements.json`) ?? '{}').files.map((file: { name: string }) => file.name))
			.toEqual([PRICE_LIST, ORDER_FORM]);
		expect(JSON.parse(readFileSync(join(named, 'changes', id, 'requirements.json'), 'utf8')).files[0].holds)
			.toBe(SUMMARIES[PRICE_LIST].holds);
		expect(commitsOf(named, '.examples'), 'Never committed, nor released').toEqual([]);
	});

	for (const back of GOES_BACK) {
		test(`goes back as ${back.stage}'s try is ${back.status}, three times`, async ({ page, request }) => {
			allow(1_800_000);
			const id = await opened(page, request);
			const cleanCode = back.stage === 'clean_code' ? madeAgainWith(id, back.files(id)) : madeAgain(NAMED, id);
			await control(request, '/rules', {
				rules: [
					{ name: 'tests', match: 'the tests stage', reply: 'I wrote a test of the change.', writeFiles: TESTS },
					{ name: 'clean', match: 'the clean code stage', reply: 'I made the change again cleanly.',
						writeFiles: [...cleanCode, releaseSummary(id, 'Each product says what it costs.')] },
					attackRule(id, [], back.stage === 'security' ? back.files(id) : [], PRODUCT_ENDPOINTS),
					...RULES
				]
			});
			let ended = await nextRunEnded(request, await pressReleaseOf(page, request));
			if (back.stage === 'security') {
				// Attacked only once the person says it looks good in final review
				expect(ended).toMatchObject({ outcome: 'ready', stage: 'review' });
				ended = await looksGood(page, request);
			}
			expect(ended).toMatchObject({ outcome: 'went_back', stage: back.stage, status: back.status });
			await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf(`release.${back.stage}/${back.status}`));
			expect(liveMigrations(), 'Nothing applied').toEqual(['V1__create_product.sql']);
			await expect.poll(async () => (await projects(request)).change, { timeout: 60_000 })
				.toEqual({ stage: 'prototyping', id, building: false, joining: false });
		});
	}
});
