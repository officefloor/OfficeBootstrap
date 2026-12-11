// Signs in to the person's own site in the web window, as the person does once
// the AI asks them to: types their user name and password, as the AI never
// types, then presses Sign in. Run in OfficeAssistant's container, where the web window's
// browser is, with the Playwright its image holds for its MCP server.
//
// Usage: node web-signin.cjs <address of the sign in page> <user name> <password>
// Writes what it saw as JSON: the user name and password boxes as the AI left
// them, and whether the site then says who is signed in.
const fs = require('node:fs');
const path = require('node:path');

const store = '/opt/playwright-mcp/node_modules/.pnpm';
const core = fs.readdirSync(store).find((name) => name.startsWith('playwright-core@'));
const { chromium } = require(path.join(store, core, 'node_modules', 'playwright-core'));

const [address, user, secret] = process.argv.slice(2);

(async () => {
	const browser = await chromium.connectOverCDP('http://127.0.0.1:9223');
	const page = browser.contexts().flatMap((context) => context.pages()).find((open) => open.url() === address);
	if (!page) {
		throw new Error(`The web window does not show ${address}`);
	}
	const name = page.getByRole('textbox', { name: 'User name' });
	const password = page.getByRole('textbox', { name: 'Password' });
	const result = { username: await name.inputValue(), password: await password.inputValue(), signedIn: false };
	await name.fill(user);
	await password.fill(secret);
	await page.getByRole('button', { name: 'Sign in' }).click();
	await page.getByText(`Signed in as ${user}`).waitFor({ timeout: 30_000 });
	result.signedIn = true;
	process.stdout.write(JSON.stringify(result));
	// Leaves the window open, as closing would close the person's browser
	process.exit(0);
})().catch((error) => {
	process.stderr.write(String(error?.stack ?? error));
	process.exit(1);
});
