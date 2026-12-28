// The stage providers-added: the first change live, then Google's and Facebook's
// plug ins added beside the password, sharing a domain, being tried.

import { expect, test } from '@playwright/test';
import { stage } from './stages';
import {
	APP_BROWSER,
	APP_WINDOW,
	ASSISTANT,
	CONTROL,
	GOOD_MORNING,
	NAMED,
	NEW_PASSWORD,
	RULES,
	WELCOME_EMAIL,
	answered,
	calls,
	control,
	sendLeavingRunning,
	sendWhileTrying,
	tried,
	windowAccount
} from './support';

stage('providers-added', () => {
	test('tries Google and Facebook through their stand ins in the window, and reads each message the application sends', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		{
			const made = await calls(request, 'made');
			expect(made.map(([name, , failed]) => [name, failed])).toEqual([['list_components', false], ['add_component', false],
				['add_component', false], ['provide', false], ['build', false]]);
			expect(made.slice(1, 4).map(([, status]) => status)).toEqual(['added', 'added', 'saved']);
		}
		{
			// Never a real secret while prototyping, nor one to give
			const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
			expect(said).not.toContain('typed-by-the-person');
		}

		// Tried in the application's window, through the page standing in for each
		// provider, offering the seed users, so nothing goes to Google or Facebook
		expect(windowAccount('provider', APP_BROWSER, APP_WINDOW, 'Google', 'alice', 'alice'))
			.toEqual({ offered: ['alice admin'], start: 'alice', email: 'alice@example.com', name: 'Alice Example', signedInAs: 'alice', at: APP_WINDOW });
		expect(windowAccount('provider', APP_BROWSER, APP_WINDOW, 'Facebook', 'alice', 'alice'))
			.toEqual({ offered: ['alice admin'], start: 'alice', email: 'alice@example.com', name: 'Alice Example', signedInAs: 'alice', at: APP_WINDOW });

		// Nothing sent yet, so the button says of nothing new
		const button = page.getByRole('button', { name: 'Show messages' });
		const messages = page.getByRole('dialog', { name: 'Messages' });
		await expect(button).toHaveText('Show messages');
		await button.click();
		await expect(messages).toContainText('nobody received them');
		await expect(messages.getByText('No messages yet.')).toBeVisible();
		await messages.getByRole('button', { name: 'Close' }).click();

		// The person forgot their password, so resets it with the code emailed,
		// read by pressing Show messages
		expect(windowAccount('forgot', APP_WINDOW, 'alice')).toEqual({ sent: true });
		await expect(button.getByLabel('1 new')).toBeVisible({ timeout: 30_000 });
		await button.click();
		await messages.getByRole('button', { name: /^Reset your password.*Email to alice@example\.com$/ }).click();
		const said = await messages.locator('.message-text').innerText();
		expect(said).toContain('To reset a forgotten password.');
		expect(said).toContain('User name: alice');
		await page.keyboard.press('Escape');
		await expect(messages).toHaveCount(0);
		await expect(button.getByLabel(/new/)).toHaveCount(0);
		expect(windowAccount('reset', APP_WINDOW, 'alice', /Code: (\S+)/.exec(said)![1], NEW_PASSWORD)).toEqual({ signedIn: true });

		// An email of the application's own, to someone SES would refuse until the
		// account leaves its sandbox, shown as the person it is to would see it,
		// with nothing in it run. Those from before the application started again are gone
		await control(request, '/rules', {
			rules: [{ name: 'emails', match: 'email a welcome', reply: 'I added a welcome email. {mcp}', writeFiles: WELCOME_EMAIL,
				mcp: [{ name: 'add_component', arguments: { name: 'email' } }, { name: 'build', arguments: {} }] },
			{ name: 'read', match: 'was the welcome sent', reply: '{mcp}', mcp: [{ name: 'messages', arguments: {} }] },
			...RULES]
		});
		await sendWhileTrying(page, request, 'Please email a welcome');
		await answered(page, request, new RegExp(`^I added a welcome email\\.[\\s\\S]*Built ${NAMED}$`));
		await tried(page, request, GOOD_MORNING);
		await expect(button).toHaveText('Show messages');
		expect(windowAccount('welcome', APP_WINDOW)).toBe('204');
		await expect(button.getByLabel('1 new')).toBeVisible({ timeout: 30_000 });
		await button.click();
		await expect(messages.getByRole('listitem')).toHaveCount(1);
		await messages.getByRole('button', { name: /^Welcome to the shop.*Email to bob@elsewhere\.example$/ }).click();
		await expect(messages).toContainText('From Welcome shop <hello@welcome-shop.example>');
		const email = messages.frameLocator('iframe');
		await expect(email.getByRole('heading', { name: 'Hello Bob' })).toHaveCSS('color', 'rgb(0, 128, 0)');
		await expect(email.getByText('Nothing ran')).toBeVisible();
		await messages.getByRole('button', { name: 'All messages' }).click();
		await messages.getByRole('button', { name: 'Close' }).click();

		// The AI reads it too, the application left running
		await sendLeavingRunning(page, request, 'Was the welcome sent?');
		await answered(page, request, /bob@elsewhere\.example[\s\S]*Welcome to the shop/);
		expect(await calls(request, 'read')).toEqual([['messages', 'read', false]]);
	});
});
