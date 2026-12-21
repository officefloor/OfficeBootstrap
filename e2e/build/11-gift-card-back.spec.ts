// The stage gift-card-back: the prices live, then a change removing the note
// and adding a gift card, whose migration failed in AWS on an id the shop
// already keeps, after the note's migration applied. It is back being tried.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { join } from 'node:path';
import { GIFT_CARD_TESTS, allow, stage } from './stages';
import {
	ASSISTANT,
	COLOUR,
	DEV,
	GIFT_CARD_ID,
	GOOD_MORNING,
	MIGRATIONS,
	NAMED,
	V3,
	V3_EDITED,
	application,
	changePrototype,
	cleanCodeTurns,
	control,
	flywayChecksum,
	giftCard,
	git,
	keptBranches,
	keptLive,
	liveColumns,
	liveDatabase,
	liveMigrations,
	looksGood,
	madeAgain,
	madeAgainWith,
	mcpContent,
	nextRunEnded,
	onMain,
	pressReleaseOf,
	projects,
	releaseRules,
	releaseState,
	tried
} from './support';

const BACK = 'Your change is back as it was, so you can keep trying it, then press Release again.';
const REVIEWED_BACK = 'Your change, made again cleanly with its fixes, is back to being tried, so you can keep trying it, then press Release again.';
const APPLIED = ['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql'];

/** Opens the page, the gift card's change being tried, answering its id. */
async function opened(page: Page, request: APIRequestContext): Promise<string> {
	await page.goto(ASSISTANT);
	await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
	return (await projects(request)).change.id;
}

stage('gift-card-back', () => {
	test('keeps on main only the migration the live database reached, letting go of the release branch', async ({ page, request }) => {
		const id = await opened(page, request);
		const named = join(DEV as string, NAMED);
		// A page opened since says again why it went back, until the next release
		expect(await releaseState(request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'deploy_failed' });
		await expect(page.locator('.ai-error').last())
			.toHaveText(`Your application could not be put on AWS, so it stays as it was. ${REVIEWED_BACK}`);
		// The live code keeps running on what applied, the note gone, the shop's products kept
		expect(liveMigrations()).toEqual(APPLIED);
		expect(liveColumns()).toEqual(['id', 'name', 'price']);
		expect(liveDatabase('SELECT name FROM product ORDER BY name')).toEqual(['Gift voucher', 'Scones']);
		// The release branch let go, so only the migration the database reached is
		// put on main, for the next release to follow
		expect(keptBranches().release).toBeUndefined();
		expect(onMain(V3.path)).toBe(V3.content);
		expect(onMain(`${MIGRATIONS}/V4__add_gift_card.sql`)).toBeNull();
		expect(git(named, 'log', '-2', '--format=%s', 'main')).toEqual(['The database that is live is at V3__remove_product_note.sql',
			`Keep the migration V3__remove_product_note.sql, applied by the release of the change ${id}`]);
		expect(keptLive().map((applied) => applied.script), 'So prototyping keeps it, without AWS').toEqual(APPLIED);
		await tried(page, request, GOOD_MORNING);
	});

	test('goes back when made again editing the migration the live database applied, though no live code has it', async ({ page, request }) => {
		allow(1_200_000);
		const id = await opened(page, request);
		// Made again cleanly with the note's migration edited. No code that went
		// live has it, but the live database applied it, so it can never change,
		// and the AI is told so, three times
		await control(request, '/rules', {
			rules: releaseRules(id, GIFT_CARD_TESTS, madeAgainWith(id, [V3_EDITED]), 'Gift cards are sold.', [],
				[{ name: 'live_migrations', arguments: {} }])
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request)))
			.toMatchObject({ outcome: 'went_back', stage: 'clean_code', status: 'migration_changed' });
		expect(await mcpContent(request, 'clean', 'live_migrations'), 'Read from AWS, though it never went live')
			.toContain('V3__remove_product_note.sql');
		await expect(page.locator('.ai-error').last())
			.toHaveText(`Your change would change how your live application's database was already set up. ${BACK}`);
		const cleaned = (await cleanCodeTurns(request, id)).slice(-3);
		expect(cleaned.map((turn) => turn.rule)).toEqual(['clean', 'clean', 'clean']);
		expect(cleaned.at(-1)!.text).toContain('The last try failed: migration_changed');
		expect(cleaned.at(-1)!.text).toContain('Migration V3__remove_product_note.sql was changed.');
		expect(liveMigrations(), 'Nothing applied').toEqual(APPLIED);
		expect(onMain(V3.path), 'As the database applied it').toBe(V3.content);
		await tried(page, request, GOOD_MORNING);
	});

	test('finds another computer\'s migration under the release branch lock, then goes live made again after it', async ({ page, request }) => {
		allow(2_400_000);
		const id = await opened(page, request);
		// The gift card gets its own id, which was never applied, so may change,
		// and the release checks through the note's migration already applied
		await changePrototype(page, request, 'Please give the gift card its own id', [giftCard('V4__add_gift_card.sql', GIFT_CARD_ID)]);
		await control(request, '/rules', { rules: releaseRules(id, GIFT_CARD_TESTS, madeAgain(NAMED, id), 'Gift cards are sold.') });
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });

		// Another computer releases a migration first, while this change is in
		// final review, so it is found under the release branch lock
		liveDatabase(COLOUR.content.split('\n').filter((line) => !line.startsWith('--')).join(' '));
		liveDatabase('INSERT INTO flyway_schema_history (installed_rank, version, description, type, script, checksum, installed_by,'
			+ ` execution_time, success) SELECT max(installed_rank) + 1, '5', '${COLOUR.description}', 'SQL', '${COLOUR.script}',`
			+ ` ${flywayChecksum(COLOUR.content)}, 'admin', 1, true FROM flyway_schema_history`);
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'migration_missing' });
		await expect(page.locator('.ai-error').last()).toHaveText('Another release changed your database since your change was checked, '
			+ `so it was not put live. ${REVIEWED_BACK}`);
		expect(liveDatabase(`SELECT count(*) FROM product WHERE id = '${GIFT_CARD_ID}'`), 'Never deployed').toEqual(['0']);
		await tried(page, request, GOOD_MORNING);

		// Made again cleanly with the other computer's migration, and the gift
		// card's after it, so it goes live
		await control(request, '/rules', {
			rules: releaseRules(id, GIFT_CARD_TESTS, madeAgainWith(id, [{ path: COLOUR.path, content: COLOUR.content },
				giftCard('V6__add_gift_card.sql', GIFT_CARD_ID)], [`${MIGRATIONS}/V4__add_gift_card.sql`]), 'Gift cards are sold.')
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
		expect(liveMigrations()).toEqual([...APPLIED, COLOUR.script, 'V6__add_gift_card.sql']);
		expect(liveDatabase('SELECT name FROM product ORDER BY name')).toEqual(['Gift card', 'Gift voucher', 'Scones']);
		expect(onMain(COLOUR.path)).toBe(COLOUR.content);
		expect(onMain(`${MIGRATIONS}/V4__add_gift_card.sql`)).toBeNull();
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });
	});
});
