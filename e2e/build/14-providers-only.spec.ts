// The stage providers-only: Google and Facebook added, then signing in by
// password taken away, being tried. Releasing it attacks as a seed user signed
// in through a provider's stand in, as there is no password.

import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	AWS_CONTROL,
	CONTROL,
	DEV,
	LIVE,
	LIVE_ADDRESS,
	NAMED,
	PROVIDERS_TEST,
	PROVIDER_SECRETS,
	SECRETS_GUIDE,
	WEB_BROWSER,
	calls,
	closeSettings,
	control,
	madeAgain,
	nextRunEnded,
	pressReleaseOf,
	projects,
	releaseRules,
	releaseState,
	signInLive,
	windowAccount
} from './support';

stage('providers-only', () => {
	test('pauses going live for each provider\'s secrets, attacks as a seed user signed in through a provider, and adds an administrator by Google', async ({ page, request }) => {
		allow(2_400_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		const id = (await projects(request)).change.id;
		expect((await calls(request, 'providers')).map(([name, status, failed]) => [name, name === 'build' ? null : status, failed]))
			.toEqual([['remove_component', 'removed', false], ['build', null, false]]);
		// Released, going live waits for each provider's secrets, which the AI
		// guides the person to set up, and the person types on the page, straight
		// to their AWS account
		await control(request, '/rules', {
			rules: releaseRules(id, [PROVIDERS_TEST], madeAgain(NAMED, id), 'People sign in with Google or Facebook.',
				[{ name: 'secrets', match: 'Going live paused, as the application needs a secret', reply: SECRETS_GUIDE }])
		});
		expect(await nextRunEnded(request, await pressReleaseOf(page, request))).toMatchObject({ outcome: 'ready', stage: 'review' });
		const reviewedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Looks good, release' }).click();
		await expect.poll(async () => (await releaseState(request)).status, { timeout: 1_200_000, intervals: [2_000] })
			.toBe('secrets_needed');
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused' });
		await expect(page.locator('.ai-answer', { hasText: SECRETS_GUIDE })).toHaveCount(1, { timeout: 60_000 });
		const fields = page.locator('.secret-field');
		await expect(fields).toHaveCount(PROVIDER_SECRETS.length, { timeout: 30_000 });
		for (const [said, secret] of PROVIDER_SECRETS) {
			const field = fields.filter({ hasText: said });
			await field.locator('input').fill(secret);
			await field.getByRole('button', { name: 'Save' }).click();
			await expect(field).toHaveCount(0, { timeout: 120_000 });
		}
		await expect(page.getByText('Everything is set up. Press Continue release.')).toBeVisible();
		await page.getByRole('button', { name: 'Continue release', exact: true }).click();
		expect(await nextRunEnded(request, reviewedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		{
			// Never seen by the AI, nor kept on this computer
			const said = JSON.stringify((await (await request.get(`${CONTROL}/record`)).json()).turns);
			for (const [, secret] of PROVIDER_SECRETS) {
				expect(said).not.toContain(secret);
				// git grep finds nothing, so ends with 1
				expect(() => execFileSync('git', ['-c', 'safe.directory=*', 'grep', '--quiet', secret, 'main', '--', '.'],
					{ cwd: join(DEV as string, NAMED), stdio: 'ignore', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' } }),
					'Not in the code').toThrow();
			}
		}
		const live = signInLive();
		expect(live.providers).toEqual(['Facebook', 'Google']);
		expect(live.secrets).toEqual(expect.arrayContaining(['cognito.provider.facebook.client_id', 'cognito.provider.facebook.client_secret',
			'cognito.provider.google.client_id', 'cognito.provider.google.client_secret']));

		// Its administrator signed in by password, which is taken away, so a first
		// administrator is asked for again, offered only Google and Facebook
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toMatchObject({ address: LIVE_ADDRESS, administratorNeeded: true });
		const administrators = page.locator('.administrators');
		await expect(administrators.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 60_000 });
		await expect(administrators.getByRole('button', { name: 'Sign in with Facebook' })).toBeVisible();
		await expect(administrators.getByLabel('User name')).toHaveCount(0);

		// Disconnected from AWS, so the administrator waits until connected again
		await page.getByRole('button', { name: 'Settings' }).click();
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await settings.getByRole('button', { name: 'Disconnect' }).click();
		await expect(settings.getByRole('button', { name: 'Connect to AWS' })).toBeVisible({ timeout: 60_000 });
		await closeSettings(page);
		await page.reload();
		await expect(administrators.getByText('Your AWS sign in ended. Connect to AWS from the menu, then try again.'))
			.toBeVisible({ timeout: 120_000 });
		await page.getByRole('button', { name: 'Settings' }).click();
		await settings.getByRole('button', { name: 'Connect to AWS' }).click();
		await request.post(`${AWS_CONTROL}/control/sign-in`);
		await expect(settings.getByRole('heading', { name: 'AWS connected' })).toBeVisible({ timeout: 120_000 });
		await closeSettings(page);
		await page.reload();
		await expect(administrators.getByRole('button', { name: 'Sign in with Google' })).toBeVisible({ timeout: 120_000 });

		// Added by signing in with Google, in the web window, on the application that is live
		await administrators.getByRole('button', { name: 'Sign in with Google' }).click();
		await expect(administrators.getByRole('button', { name: 'Add me' })).toBeVisible();
		// Pressed before signing in, so they are asked to sign in first
		await administrators.getByRole('button', { name: 'Add me' }).click();
		await expect(administrators.getByText('You are not signed in to your application in the web window yet. '
			+ 'Sign in there, then press Add me again.')).toBeVisible({ timeout: 120_000 });
		expect(windowAccount('choose', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice')).toEqual({ offered: ['alice admin'], start: 'alice', at: LIVE_ADDRESS });
		await administrators.getByRole('button', { name: 'Add me' }).click();
		await expect(administrators).toHaveCount(0, { timeout: 600_000 });
		expect(await (await request.get(`${ASSISTANT}/api/release/live`)).json()).toMatchObject({ address: LIVE_ADDRESS, administratorNeeded: false });

		// People sign in through each provider on the application that is live,
		// each made the first time, named by the provider, as in Cognito
		expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Google', 'alice', 'Google_alice'))
			.toEqual({ offered: ['alice admin'], start: 'alice', email: 'alice@example.com', name: 'Alice Example', signedInAs: 'google_alice', at: LIVE_ADDRESS });
		expect(windowAccount('provider', WEB_BROWSER, LIVE_ADDRESS, 'Facebook', 'alice', 'Facebook_alice'))
			.toEqual({ offered: ['alice admin'], start: 'alice', email: 'alice@example.com', name: 'Alice Example', signedInAs: 'facebook_alice', at: LIVE_ADDRESS });

	});
});
