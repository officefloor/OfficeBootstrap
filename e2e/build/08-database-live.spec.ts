// The stage database-live: the first change live, then the database added,
// with the shop's products, its first migration and its seed data, and put
// live, where the shop keeps a product of its own, with a note.

import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { stage } from './stages';
import {
	ASSISTANT,
	DEV,
	LIVE,
	NAMED,
	V1,
	V1_CONTENT,
	application,
	calls,
	flywayChecksum,
	git,
	keptLive,
	liveDatabase,
	liveMigrations,
	localProducts,
	onMain
} from './support';

stage('database-live', () => {
	test('migrates the live database without its seed data, keeping its administrator', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		// Nothing was live, so every migration was its own
		expect((await calls(request, 'made'))[0], 'Nothing live yet, so every migration is its own')
			.toEqual(['live_migrations', 'no_database', false]);
		// Started again for the person once live, so waited for
		await expect.poll(() => application(request), { timeout: 300_000 }).toEqual({ state: 'running', reason: null });
		expect(localProducts().map((product) => product.name), 'Seeded when run locally').toEqual(['Bread', 'Cake']);
		// Live, as the release's card says on a page opened since, and its
		// administrator kept, so none is asked for
		await expect(page.getByText(LIVE, { exact: true })).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('.first-administrator')).toHaveCount(0);
		// Migrated in AWS, where the seed data never goes, and the history kept
		// with the checksum Flyway gave it. The shop's own product only.
		expect(liveMigrations()).toEqual(['V1__create_product.sql']);
		expect(liveDatabase('SELECT name FROM product'), 'No seed data').toEqual(['Scones']);
		expect(keptLive()).toEqual([expect.objectContaining({ script: 'V1__create_product.sql', checksum: flywayChecksum(V1_CONTENT) })]);
		expect(onMain(V1)).toBe(V1_CONTENT);
		expect(git(join(DEV as string, NAMED), 'branch', '--show-current')).toEqual(['main']);
	});
});
