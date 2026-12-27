// The stage providers-added: the first change live, then Google's and Facebook's
// plug ins added beside the password, sharing a domain, being tried.

import { expect, test } from '@playwright/test';
import { stage } from './stages';
import {
	APP_BROWSER,
	APP_WINDOW,
	ASSISTANT,
	CONTROL,
	NEW_PASSWORD,
	calls,
	windowAccount
} from './support';

stage('providers-added', () => {
	test('tries Google and Facebook through their stand ins in the window, and resets a forgotten password', async ({ page, request }) => {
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

		// The person forgot their password, so resets it with the code emailed,
		// read on the page standing in for email
		expect(windowAccount('reset', APP_WINDOW, 'alice', NEW_PASSWORD)).toEqual({ mailbox: 'Email', codeRead: true, signedIn: true });
	});
});
