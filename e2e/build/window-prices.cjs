// Reads the table of prices on the application's page in its window, as the
// person sees it. Run in OfficeAssistant's container, where the window's
// browser is, with the Playwright its image holds for its MCP server.
//
// Usage: node window-prices.cjs
// Writes each row of the table, as the text of each cell, as JSON.
const fs = require('node:fs');
const path = require('node:path');

const store = '/opt/playwright-mcp/node_modules/.pnpm';
const core = fs.readdirSync(store).find((name) => name.startsWith('playwright-core@'));
const { chromium } = require(path.join(store, core, 'node_modules', 'playwright-core'));

(async () => {
	const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
	const page = browser.contexts()[0].pages().find((open) => open.url().startsWith('https://localhost:8443'));
	const table = page.getByRole('table', { name: 'Prices' });
	await table.waitFor({ timeout: 30_000 });
	const rows = await table.locator('tr').evaluateAll((all) =>
		all.map((row) => [...row.querySelectorAll('th, td')].map((cell) => cell.textContent.trim())));
	process.stdout.write(JSON.stringify(rows));
	// Leaves the window open, as closing would close the person's browser
	process.exit(0);
})().catch((error) => {
	process.stderr.write(String(error?.stack ?? error));
	process.exit(1);
});
