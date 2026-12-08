// Signs in from the list of seed users in the application's window, as the
// person would: clicks into the user name box, chooses the user from the list
// under it, then presses Sign in. Run in OfficeAssistant's container, where
// the window's browser is, with the Playwright its image holds for its MCP
// server. The list is in a closed layer of its own, so it is found through the
// browser's DevTools, which sees into it.
//
// Usage: node window-signin.cjs <user>
// Writes what it saw as JSON.
const fs = require('node:fs');
const path = require('node:path');

const store = '/opt/playwright-mcp/node_modules/.pnpm';
const core = fs.readdirSync(store).find((name) => name.startsWith('playwright-core@'));
const { chromium } = require(path.join(store, core, 'node_modules', 'playwright-core'));

const user = process.argv[2];

function find(node, test, found = []) {
	if (test(node)) {
		found.push(node);
	}
	for (const child of [...(node.children ?? []), ...(node.shadowRoots ?? []), ...(node.contentDocument ? [node.contentDocument] : [])]) {
		find(child, test, found);
	}
	return found;
}

function text(node) {
	return find(node, (each) => each.nodeType === 3).map((each) => each.nodeValue).join('');
}

(async () => {
	const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
	const page = browser.contexts()[0].pages().find((open) => open.url().startsWith('https://localhost:8443'));
	const name = page.getByRole('textbox', { name: 'User name' });
	const password = page.getByRole('textbox', { name: 'Password' });
	await name.click();

	// The list under the box
	const devtools = await page.context().newCDPSession(page);
	let choices = [];
	for (let tries = 0; (choices.length === 0) && (tries < 50); tries++) {
		const { root } = await devtools.send('DOM.getDocument', { depth: -1, pierce: true });
		// Only those in a closed layer, as the list is, never the page's own
		choices = find(root, (node) => node.shadowRootType === 'closed')
			.flatMap((layer) => find(layer, (node) => node.nodeName === 'BUTTON'));
		if (choices.length === 0) {
			await page.waitForTimeout(100);
		}
	}
	const offered = choices.map(text);
	const chosen = choices.find((node) => text(node).split(',')[0] === user);
	const result = { offered, username: null, password: null, signedIn: false };
	if (chosen) {
		const { model } = await devtools.send('DOM.getBoxModel', { backendNodeId: chosen.backendNodeId });
		const [x1, y1, , , x3, y3] = model.content;
		await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
		result.username = await name.inputValue();
		result.password = await password.inputValue();
		await page.getByRole('button', { name: 'Sign in' }).click();
		await page.getByText(`Signed in as ${user}`).waitFor({ timeout: 30_000 });
		result.signedIn = true;

		// Signed out again, so the AI signs in itself after
		await page.context().clearCookies();
		await page.reload();
		await name.waitFor({ timeout: 30_000 });
	}
	process.stdout.write(JSON.stringify(result));
	// Leaves the window open, as closing would close the person's browser
	process.exit(0);
})().catch((error) => {
	process.stderr.write(String(error?.stack ?? error));
	process.exit(1);
});
