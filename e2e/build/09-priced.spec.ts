// The stage priced: the database live, then the next change adds a price in a
// second migration, keeping the seed data matching, and stops mapping the
// note, which stays in the table. It is being tried.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	DEV,
	GOOD_MORNING,
	NAMED,
	ORDER_FORM,
	PRICES_TEST,
	PRICE_LIST,
	SEED_PRICED,
	SUMMARIES,
	V1_CHANGED,
	V3,
	application,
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
});
