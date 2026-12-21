// The stage gift-card-live: the gift card given its own id, and live.

import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	DEV,
	HAMPER,
	LOOKED_INTO,
	NAMED,
	SEED_NO_NOTE,
	control,
	git,
	keptLive,
	liveDatabase,
	liveMigrations,
	localProducts,
	madeAgain,
	nextRunEnded,
	onMain,
	pipelineControl,
	pressReleaseOf,
	productsTest,
	projects,
	releaseRules,
	releaseState,
	startChange,
	testsProducts
} from './support';

stage('gift-card-live', () => {
	test('pauses as its deploy fails after migrating, then on Try again goes live migrating nothing again', async ({ page, request }) => {
		allow(2_400_000);
		const named = join(DEV as string, NAMED);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		// The next change adds a gift hamper. Its deploy migrates the live
		// database, then fails in AWS before any stack changes, so the code that is
		// live keeps running on what migrated, and going live pauses for the person
		const id = await startChange(page, request, 'Please sell gift hampers', {
			reply: 'I added the gift hamper.',
			files: [HAMPER],
			mcp: [{ name: 'build', arguments: {} }]
		});
		expect(localProducts().map((product) => product.name)).toEqual(['Bread', 'Cake', 'Gift card', 'Gift hamper']);
		await control(request, '/rules', {
			rules: releaseRules(id, [productsTest(['Bread', 'Cake', 'Gift card', 'Gift hamper']), testsProducts(SEED_NO_NOTE.content)],
				madeAgain(NAMED, id), 'Gift hampers are sold.')
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		const wentLive = git(named, 'rev-parse', 'main')[0];
		pipelineControl('fail-after-migrating-next');
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
			.toBe('in_aws');
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused' });
		await expect(page.locator('.ai-answer', { hasText: LOOKED_INTO }).last()).toBeVisible({ timeout: 30_000 });
		const migrated = ['V1__create_product.sql', 'V2__add_product_price.sql', 'V3__remove_product_note.sql',
			'V4__add_gift_card.sql', HAMPER.script];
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
});
