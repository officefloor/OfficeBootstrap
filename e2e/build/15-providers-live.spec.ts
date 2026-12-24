// The stage providers-live: people sign in only with Google or Facebook, live,
// its first administrator added by Google, and alice signed in through each on
// the live application.

import { expect, test } from '@playwright/test';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ADMINISTRATOR,
	ASSISTANT,
	CONTROL,
	LIVE,
	LIVE_ADDRESS,
	NAMED,
	NOBODY_SIGNED_IN_TEST,
	NO_SIGN_IN,
	NO_SIGN_IN_TEST,
	PASSWORD_AGAIN,
	PASSWORD_AGAIN_TEST,
	SECOND_ADMINISTRATOR,
	SECURITY_TEST,
	addAdministrator,
	calls,
	closeSettings,
	control,
	looksGood,
	madeAgain,
	nextRunEnded,
	people,
	pressReleaseOf,
	projects,
	releaseRules,
	signInLive,
	startChange
} from './support';

stage('providers-live', () => {
	test('takes away Facebook, removing its provider and secrets from AWS', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		// A later change takes away Facebook, which goes live with nothing asked,
		// Facebook's provider gone from Cognito and its secrets from Parameter Store
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
	});

	test('keeps the people as signing in is taken away, finding them as they were once it is added again', async ({ page, request }) => {
		allow(3_600_000);
		await page.goto(ASSISTANT);
		const before = signInLive();
		expect(before.pools).toHaveLength(1);
		expect(people(before.users)).toEqual(expect.arrayContaining(['facebook_alice', 'google_alice', ADMINISTRATOR.username]));

		// Signing in is taken away, each provider's plug in then the base, and goes
		// live with nothing asked
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });
		const removing = await startChange(page, request, 'Please take away signing in', {
			reply: 'I took away signing in.',
			files: [...NO_SIGN_IN, NOBODY_SIGNED_IN_TEST],
			mcp: [{ name: 'remove_component', arguments: { name: 'facebook' } },
				{ name: 'remove_component', arguments: { name: 'google' } },
				{ name: 'remove_component', arguments: { name: 'cognito' } }, { name: 'build', arguments: {} }]
		});
		expect((await calls(request, 'made')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
			.toEqual([['remove_component', 'removed', false], ['remove_component', 'removed', false],
				['remove_component', 'removed', false], ['build', null, false]]);
		await control(request, '/rules', {
			// Nobody can sign in, so it is attacked only signed out
			rules: releaseRules(removing, [NO_SIGN_IN_TEST], madeAgain(NAMED, removing), 'Nobody signs in.', [], [], ['signed_out'])
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		await expect(page.locator('.first-administrator')).toHaveCount(0);

		// Its people are kept, in the same user pool, which has no way of signing in
		const gone = signInLive();
		expect(gone.providers).toEqual([]);
		expect(gone.pools).toEqual(before.pools);
		expect(gone.users).toEqual(before.users);
		expect(gone.secrets.filter((name) => name.startsWith('cognito.provider.'))).toEqual([]);

		// So no administrator can be added, until it has one
		{
			const settings = await addAdministrator(page);
			await expect(settings.getByText('Your application has no way of signing in yet, so an administrator can be added once it has one.'))
				.toBeVisible({ timeout: 300_000 });
			await closeSettings(page);
		}

		// Signing in by password is added again, which finds the people as they
		// were, the first administrator among them, so none is asked for
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });
		const adding = await startChange(page, request, 'Please let people sign in with a password again', {
			reply: 'I added signing in with a password.',
			files: [...PASSWORD_AGAIN, SECURITY_TEST],
			mcp: [{ name: 'add_component', arguments: { name: 'password' } }, { name: 'build', arguments: {} }]
		});
		expect((await calls(request, 'made')).map(([name, , failed]) => [name, failed]))
			.toEqual([['add_component', false], ['build', false]]);
		await control(request, '/rules', {
			rules: releaseRules(adding, [PASSWORD_AGAIN_TEST], madeAgain(NAMED, adding), 'People sign in with a password.')
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toEqual({ address: LIVE_ADDRESS, administratorNeeded: false });
		await expect(page.locator('.first-administrator')).toHaveCount(0);
		const back = signInLive();
		expect(back.pools).toEqual(before.pools);
		expect(back.users).toEqual(before.users);

		// A second administrator, from Add an administrator under Advanced, by password
		{
			const settings = await addAdministrator(page);
			const administrator = settings.locator('.administrators');
			await administrator.getByLabel('User name', { exact: true }).fill(SECOND_ADMINISTRATOR.username);
			await administrator.getByLabel('Password, at least 12 characters').fill(SECOND_ADMINISTRATOR.password);
			await administrator.getByLabel('Password again').fill(SECOND_ADMINISTRATOR.password);
			// First as a page left open since Facebook was taken away would ask
			await page.route('**/api/release/administrator', (route) => route.continue({
				postData: JSON.stringify({ ...route.request().postDataJSON(), way: 'facebook' })
			}));
			await administrator.getByRole('button', { name: 'Add' }).click();
			await expect(administrator.getByText(await wordsOf('administrator.no_such_way'))).toBeVisible({ timeout: 600_000 });
			await page.unroute('**/api/release/administrator');
			await administrator.getByRole('button', { name: 'Add' }).click();
			await expect(administrator.getByText('The administrator was added.')).toBeVisible({ timeout: 600_000 });
			await closeSettings(page);
		}
		expect(people(signInLive().users)).toEqual(people([...before.users, SECOND_ADMINISTRATOR.username]));
		{
			// Never given the AI
			const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
			expect(said).not.toContain(SECOND_ADMINISTRATOR.password);
		}
	});
});
