// The stage providers-live: people sign in only with Google or Facebook, live,
// its first administrator added by Google, and alice signed in through each on
// the live application.

import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { join } from 'node:path';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ADDRESS_GUIDE,
	ADMINISTRATOR,
	ASSISTANT,
	CONTROL,
	DEV,
	GOOGLE_ONLY,
	GOOGLE_ONLY_TEST,
	HOSTING_SETTINGS,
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
	WEB_BROWSER,
	addAdministrator,
	calls,
	closeSettings,
	control,
	domainAsked,
	git,
	looksGood,
	madeAgain,
	nextRunEnded,
	people,
	pipelineControl,
	pressReleaseOf,
	projects,
	releaseRules,
	releaseState,
	signInLive,
	startChange,
	windowAccount,
	RECAPTCHA_KEYS,
	typeSecrets
} from './support';

/** The next change, taking away signing in with Facebook, being tried. */
async function facebookTakenAway(page: Page, request: APIRequestContext): Promise<string> {
	await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
		.toEqual({ stage: 'released', id: null, building: false, joining: false });
	const id = await startChange(page, request, 'Please take away signing in with Facebook', {
		reply: 'I took away signing in with Facebook.',
		files: GOOGLE_ONLY,
		mcp: [{ name: 'remove_component', arguments: { name: 'facebook' } }, { name: 'build', arguments: {} }]
	});
	expect((await calls(request, 'made')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
		.toEqual([['remove_component', 'removed', false], ['build', null, false]]);
	return id;
}

stage('providers-live', () => {
	test('takes away Facebook, removing its provider and secrets from AWS', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		// A later change takes away Facebook, which goes live with nothing asked,
		// Facebook's provider gone from Cognito and its secrets from Parameter Store
		const id = await facebookTakenAway(page, request);
		await control(request, '/rules', {
			rules: releaseRules(id, [GOOGLE_ONLY_TEST], madeAgain(NAMED, id), 'People sign in with Google.')
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		expect(await looksGood(page, request)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		await expect(page.locator('.first-administrator')).toHaveCount(0);
		const kept = signInLive();
		expect(kept.providers).toEqual(['Google']);
		expect(kept.secrets).toEqual(expect.arrayContaining(['cognito.provider.google.client_id', 'cognito.provider.google.client_secret']));
		expect(kept.secrets.filter((name) => name.startsWith('cognito.provider.facebook.'))).toEqual([]);
		// Only Google is offered an administrator, which opens the web window at the live application
		const settings = await addAdministrator(page);
		await expect(settings.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 120_000 });
		await expect(settings.getByRole('button', { name: 'Sign in with Facebook' })).toHaveCount(0);
		await settings.getByRole('button', { name: 'Sign in with Google' }).click();
		await expect(settings.getByRole('button', { name: 'Add me' })).toBeVisible({ timeout: 60_000 });
		await closeSettings(page);
		expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice', 'Google_alice'))
			.toEqual({ offered: ['alice admin'], start: 'alice', email: 'alice@example.com', name: 'Alice Example', signedInAs: 'google_alice', at: LIVE_ADDRESS });
	});

	test('changes where the application is found, guiding the person through giving Google the new address', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		// Asked for in the menu, for the next release
		await page.getByRole('button', { name: 'Settings' }).click();
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await settings.getByText('Advanced').click();
		await settings.getByRole('button', { name: 'Change where your application is found' }).click();
		await expect(settings.getByText('Your next release will ask where your application is found, before it goes live.')).toBeVisible();
		await closeSettings(page);

		const id = await facebookTakenAway(page, request);
		await control(request, '/rules', {
			rules: releaseRules(id, [GOOGLE_ONLY_TEST], madeAgain(NAMED, id), 'People sign in with Google.',
				[{ name: 'address', match: 'services outside AWS were given its address before: google', reply: ADDRESS_GUIDE }])
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		const reviewed = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		await domainAsked(page, request);

		// The one it has may be kept, but they bought one
		const choice = page.locator('.domain-choice');
		await expect(choice.getByRole('button', { name: `Keep ${new URL(LIVE_ADDRESS).host}` })).toBeVisible();
		pipelineControl('buy-domain', { domain: 'petal-shop.com' });
		await choice.getByRole('button', { name: 'Buy a domain through AWS' }).click();
		await choice.getByLabel('Domain name').fill('petal-shop.com');
		await choice.getByRole('button', { name: 'Use it' }).click();
		await expect(choice.locator('.domain-chosen'))
			.toHaveText('Your application will be found at https://petal-shop.com. Press Continue release.', { timeout: 120_000 });
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();

		// Google was given the old address, so the AI guides them through the new
		await expect.poll(async () => (await releaseState(request)).status, { timeout: 300_000 }).toBe('address_changed');
		await expect(page.locator('.ai-answer', { hasText: ADDRESS_GUIDE })).toHaveCount(1, { timeout: 60_000 });
		await expect(page.getByText('Your AI is guiding you through adding the new one in the web window.')).toBeVisible();
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();
		expect(await nextRunEnded(request, reviewed)).toMatchObject({ outcome: 'live', stage: 'ready' });
		expect(git(join(DEV as string, NAMED), 'show', `main:${HOSTING_SETTINGS}`))
			.toEqual([expect.stringMatching(/^domain\.zone=[A-Z0-9]+$/), 'domain=petal-shop.com']);

		// Asked once, so the next release does not ask again
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toMatchObject({ domainAsked: false });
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
		// reCAPTCHA's keys went with the password, so are asked for again
		const passwordRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		expect(await nextRunEnded(request, passwordRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toMatchObject({ address: LIVE_ADDRESS, administratorNeeded: false });
		await expect(page.locator('.first-administrator')).toHaveCount(0);
		const back = signInLive();
		expect(back.pools).toEqual(before.pools);
		expect(back.users).toEqual(before.users);
		expect(back.secrets).toEqual(expect.arrayContaining(['recaptcha.secret_key', 'recaptcha.site_key']));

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
