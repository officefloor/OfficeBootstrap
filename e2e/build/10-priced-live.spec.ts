// The stage priced-live: the prices live, the note kept in the table though
// the code no longer maps it.

import { expect, test } from '@playwright/test';
import { stage } from './stages';
import {
	ASSISTANT,
	V1,
	V1_CONTENT,
	V2,
	keptLive,
	liveColumns,
	liveDatabase,
	liveMigrations,
	onMain
} from './support';

stage('priced-live', () => {
	test('migrates the live database, keeping the note and the shop\'s own product', async ({ page }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		expect(liveMigrations()).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql']);
		expect(liveColumns()).toEqual(['id', 'name', 'note', 'price']);
		expect(liveDatabase("SELECT name, note FROM product WHERE name = 'Scones'")).toEqual(['Scones|With jam']);
		expect(onMain(V1), 'The first migration as it went live').toBe(V1_CONTENT);
		expect(onMain(V2.path)).toBe(V2.content);
		expect(keptLive().map((applied) => applied.script)).toEqual(['V1__create_product.sql', 'V2__add_product_price.sql']);
	});
});
