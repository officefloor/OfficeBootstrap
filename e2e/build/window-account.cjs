// Acts in a window as the person would, on the sign in the AI made, with the
// stand ins for email and for Google that serve the application on its own
// address while it is not on AWS. Run in OfficeAssistant's container, where the
// windows' browsers are, with the Playwright its image holds for its MCP server.
//
// Usage:
//   node window-account.cjs forgot <address> <user>
//     Forgets a password in the application's window: ticks reCAPTCHA's stand
//     in, and asks for a code.
//   node window-account.cjs reset <address> <user> <code> <new password>
//     Then resets it with the code the person read, and signs in.
//   node window-account.cjs welcome <address>
//     Has the application send its welcome email.
//   node window-account.cjs provider <port> <address> <provider> <user> <shown>
//     Signs in with a provider, such as Google, signed out first, choosing the
//     user on the page standing in for it, in the window whose browser debugs
//     on the port, then waits to be signed in as the user name shown.
//   node window-account.cjs choose <port> <address of the page> <provider> <user>
//     Chooses the user on the page standing in for the provider already open.
// Writes what it saw as JSON.
const fs = require('node:fs');
const path = require('node:path');

const store = '/opt/playwright-mcp/node_modules/.pnpm';
const core = fs.readdirSync(store).find((name) => name.startsWith('playwright-core@'));
const { chromium } = require(path.join(store, core, 'node_modules', 'playwright-core'));

const [action, ...args] = process.argv.slice(2);

/** The page of the window showing an address. */
async function opened(port, address) {
	const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
	for (let tries = 0; tries < 100; tries++) {
		const page = browser.contexts().flatMap((context) => context.pages())
			.find((open) => open.url().startsWith(address));
		if (page) {
			return page;
		}
		await new Promise((resolve) => setTimeout(resolve, 200));
	}
	throw new Error(`No window shows ${address}`);
}

/**
 * Chooses the user on the page standing in for the provider, by typing the name
 * in its drop down, naming who it offers, each with its roles, and who it has
 * chosen to start with.
 */
async function choose(page, provider, user) {
	await page.getByRole('heading', { name: `Sign in with ${provider}` }).waitFor({ timeout: 30_000 });
	const box = page.getByRole('combobox', { name: 'Test user to sign in as' });
	const start = await box.inputValue();
	await box.click();
	const offered = (await page.getByRole('option').allInnerTexts()).map((text) => text.trim().split(/\s+/).join(' '));
	await box.fill(user);
	await box.press('Enter');
	await page.getByRole('button', { name: `Continue as ${user}`, exact: true }).click();
	return { offered, start };
}

const actions = {

	async forgot(address, user) {
		const page = await opened(9222, address);
		await page.context().clearCookies();
		await page.goto(address);
		await page.getByRole('button', { name: 'Forgot your password?' }).click();
		const form = page.getByRole('form', { name: 'Reset your password' });
		await form.getByRole('textbox', { name: 'Your user name' }).fill(user);
		await form.getByRole('checkbox', { name: "I'm not a robot" }).check();
		await form.getByRole('button', { name: 'Send me a code' }).click();
		await form.getByText('A code is sent to your email.').waitFor({ timeout: 30_000 });
		return { sent: true };
	},

	async reset(address, user, code, newPassword) {
		const page = await opened(9222, address);
		const form = page.getByRole('form', { name: 'Reset your password' });
		await form.getByRole('textbox', { name: 'Code' }).fill(code);
		await form.getByLabel('New password').fill(newPassword);
		await form.getByRole('button', { name: 'Reset my password' }).click();
		await form.getByText('Your password is reset. Sign in with it.').waitFor({ timeout: 30_000 });

		// Signed in with the new password
		await page.getByRole('textbox', { name: 'User name', exact: true }).fill(user);
		await page.getByRole('textbox', { name: 'Password', exact: true }).fill(newPassword);
		await page.getByRole('button', { name: 'Sign in' }).click();
		await page.getByText(`Signed in as ${user}`).waitFor({ timeout: 30_000 });
		return { signedIn: true };
	},

	async welcome(address) {
		const page = await opened(9222, address);
		return page.evaluate(async () => {
			// With its body's SHA 256, as the application's api.ts sends, else refused
			const body = '{}';
			const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body));
			const sha256 = [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
			const response = await fetch('/api/welcome', {
				method: 'POST', body, headers: { 'content-type': 'application/json', 'x-amz-content-sha256': sha256 }
			});
			return `${response.status} ${await response.text()}`.trim();
		});
	},

	async provider(port, address, provider, user, shown) {
		const page = await opened(Number(port), address);
		await page.context().clearCookies();
		await page.goto(address);
		await page.getByRole('link', { name: `Sign in with ${provider}` }).click();
		const chosen = await choose(page, provider, user);
		// User names are not case sensitive, as in Cognito
		const signedIn = page.getByText(new RegExp(`^Signed in as ${shown}$`, 'i'));
		try {
			await signedIn.waitFor({ timeout: 30_000 });
		} catch (error) {
			// What the window shows in its place, and who the application says is signed in
			const me = await page.evaluate(async () => {
				const response = await fetch('/api/auth/me');
				return `${response.status} ${await response.text()}`;
			}).catch(String);
			throw new Error(`Not signed in, at ${page.url()}, showing "${await page.locator('body').innerText()}", `
				+ `/api/auth/me answering ${me}. ${error.message}`);
		}
		// What the provider gave of the person, as the application's page reads it
		const { email, name } = await page.evaluate(async () => (await fetch('/api/auth/me')).json());
		return { ...chosen, email, name, signedInAs: (await signedIn.textContent()).slice('Signed in as '.length).toLowerCase(),
			at: new URL(page.url()).origin };
	},

	async choose(port, address, provider, user) {
		const page = await opened(Number(port), address);
		const chosen = await choose(page, provider, user);
		await page.waitForURL((url) => !url.pathname.startsWith('/.local/signin/'), { timeout: 30_000 });
		return { ...chosen, at: new URL(page.url()).origin };
	}
};

(async () => {
	process.stdout.write(JSON.stringify(await actions[action](...args)));
	// Leaves the window open, as closing would close the person's browser
	process.exit(0);
})().catch((error) => {
	process.stderr.write(String(error?.stack ?? error));
	process.exit(1);
});
