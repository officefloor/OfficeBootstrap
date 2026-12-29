// The stage deploy-paused: the second change going live, after the person
// deleted the code's repository in AWS, its first deploy failed there, and the
// AI found something in the account for the person to change.

import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	AWS_CONTROL,
	DEV,
	LIVE,
	NAMED,
	RECAPTCHA_KEYS,
	STORE,
	STORE_ADDED,
	awsSessionEnded,
	awsSignIn,
	git,
	keptBranches,
	nextRunEnded,
	pipelineControl,
	projects,
	releaseState,
	startedAgain,
	typeSecrets
} from './support';

stage('deploy-paused', () => {
	test('stays paused as OfficeAssistant starts again, then goes live on Try again with nothing asked', async ({ page, request }) => {
		allow(1_800_000);
		const named = join(DEV as string, NAMED);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		const lock = keptBranches().release;
		expect(lock, 'Held in AWS, by this change').toBe(git(named, 'rev-parse', 'release')[0]);
		const signIns = await awsSignIn(request);

		// OfficeAssistant starts again while paused, so the release is still paused
		// where it was. AWS Emulator starts again empty with it, unlike AWS, so the
		// code is kept again from this computer as it goes live.
		await startedAgain(request);
		await page.goto(ASSISTANT);
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', status: 'in_aws' });
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toHaveCount(0);

		// Changed in AWS, so tried again, still the first try
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		// reCAPTCHA's keys are asked for again only as AWS Emulator started again
		// empty. AWS keeps them.
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		// Still signed in to AWS, and live before, so it went live with nothing
		// else asked, the account not checked again. The session may have been
		// refreshed by itself, which asks nothing of the person.
		const { sessions: _before, ...asked } = signIns;
		const { sessions: _after, ...askedNow } = await awsSignIn(request);
		expect(askedNow).toEqual(asked);
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
		// The first administrator was added as the change before went live, so is
		// not asked for again, as on AWS its users are kept. AWS Emulator started
		// again empty, so here they were made again with none, but nothing asks.
		await expect(page.locator('.first-administrator')).toHaveCount(0);
		await expect.poll(async () => (await projects(request)).change, { timeout: 30_000 })
			.toEqual({ stage: 'released', id: null, building: false, joining: false });
		// The field added went live, keeping what was there
		expect(git(named, 'show', `main:${STORE}`).join('\n') + '\n').toBe(STORE_ADDED);
		expect(readFileSync(join(named, STORE), 'utf8')).toBe(STORE_ADDED);
		// Kept again from this computer, with what went live, and the release branch let go
		const kept = keptBranches();
		expect(kept.main).toBe(git(named, 'rev-parse', 'main')[0]);
		expect(kept.release).toBeUndefined();
	});

	test('pauses going live as the AWS sign in ends part way, carrying on by itself once signed in again', async ({ page, request }) => {
		allow(1_800_000);
		// Tried again the next day, when AWS's sign in has ended, so it waits for
		// the person to sign in first
		await awsSessionEnded(request);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 300_000 }).toBe('needs_aws');

		// Signed in, with keys lasting only a moment, and the deploy slow, so the
		// session ending is found part way through going live
		await request.post(`${AWS_CONTROL}/control/state`, { data: { sessionSeconds: 30 } });
		pipelineControl('hold-next');
		await request.post(`${AWS_CONTROL}/control/sign-in`);
		// Asked for again only as AWS Emulator started again empty. AWS keeps them.
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		await expect.poll(() => JSON.parse(pipelineControl('held')).held, { timeout: 600_000 }).toBe(true);
		await request.post(`${AWS_CONTROL}/control/end-session`);
		await expect(page.getByText('Your AWS sign in ended. A window has opened for you to sign in to AWS again. '
			+ 'Going live carries on by itself once you are signed in.')).toBeVisible({ timeout: 600_000 });
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', status: 'not_connected' });

		// Signed in again in the AWS window, so it carries on, and goes live
		await request.post(`${AWS_CONTROL}/control/sign-in`);
		pipelineControl('let-run');
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		await expect(page.locator('.ai-answer').last()).toHaveText(LIVE, { timeout: 30_000 });
	});

	test('goes back as the AWS sign in ends on every try of going live', async ({ page, request }) => {
		allow(2_400_000);
		// Ended first, so the keys given once signed in last only a moment
		await awsSessionEnded(request);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 300_000 }).toBe('needs_aws');

		// The deploy slow, so each sign in ends part way through going live
		await request.post(`${AWS_CONTROL}/control/state`, { data: { sessionSeconds: 30 } });
		pipelineControl('hold-next');
		await request.post(`${AWS_CONTROL}/control/sign-in`);
		// Asked for again only as AWS Emulator started again empty. AWS keeps them.
		await typeSecrets(page, request, RECAPTCHA_KEYS);
		await expect.poll(() => JSON.parse(pipelineControl('held')).held, { timeout: 600_000 }).toBe(true);

		// Ended on the first two tries, so paused each time for the person to sign in again.
		// Each is ended only once the run is followed, so within a try, as an ending
		// before going live tries, such as reading the secrets, pauses with no try used.
		const following = async () => {
			const read = JSON.parse(pipelineControl('runs-read')).read;
			await expect.poll(() => JSON.parse(pipelineControl('runs-read')).read, { timeout: 600_000 })
				.toBeGreaterThan(read + 1);
		};
		for (let tries = 1; tries < 3; tries++) {
			await following();
			await request.post(`${AWS_CONTROL}/control/end-session`);
			await expect.poll(async () => {
				const state = await releaseState(request);
				return { stage: state.stage, outcome: state.outcome, status: state.status };
			}, { timeout: 600_000 }).toEqual({ stage: 'going_live', outcome: 'paused', status: 'not_connected' });
			await expect(page.getByText(await wordsOf('paused.not_connected'))).toBeVisible({ timeout: 60_000 });
			await request.post(`${AWS_CONTROL}/control/sign-in`);
			await expect.poll(async () => (await releaseState(request)).outcome, { timeout: 300_000 }).not.toBe('paused');
		}

		// Ended on the last try too, so it goes back, as signing in keeps failing
		await following();
		await request.post(`${AWS_CONTROL}/control/end-session`);
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'not_connected' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.going_live/not_connected'));
		pipelineControl('let-run');
	});

	test('goes back as another computer took the release branch while paused', async ({ page, request }) => {
		allow(900_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		pipelineControl('hold-release', { change: '2026-12-01T12-00-00Z' });
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'went_back', stage: 'going_live', status: 'release_taken' });
		await expect(page.locator('.ai-error').last()).toHaveText(await wordsOf('release.going_live/release_taken'));
		await expect.poll(async () => (await projects(request)).change.stage, { timeout: 60_000 }).toBe('prototyping');
	});

	test('pauses as a newer OfficeAssistant set up the release pipeline, leaving it, then carries on', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		// Set up again by a newer OfficeAssistant on another computer
		expect(JSON.parse(pipelineControl('operations-version', { version: 99 }))).toEqual({ version: '99' });
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		await expect(page.getByText(await wordsOf('paused.operations_newer'))).toBeVisible({ timeout: 600_000 });
		expect(await releaseState(request)).toMatchObject({ stage: 'going_live', outcome: 'paused', status: 'operations_newer' });

		// That computer's OfficeAssistant is the same version again, so it carries on
		pipelineControl('operations-version', { version: 1 });
		await page.getByRole('button', { name: 'Carry on', exact: true }).click();
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
	});

	test('pauses as the person deleted the release pipeline in AWS, as it can not be read, the AI looking into why', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByText(/something in your AWS account needs changing/)).toBeVisible({ timeout: 60_000 });
		// Deleted in AWS by the person, which AWS can do only in part, as the
		// application's stack still uses some of it
		expect(JSON.parse(pipelineControl('delete-operations'))).toEqual({ status: 'DELETE_FAILED' });
		const pausedRun = (await releaseState(request)).run;
		await page.getByRole('button', { name: 'Try again', exact: true }).click();
		// Releasing again can not mend it, so paused, with no try used, for the person to change it in AWS
		await expect.poll(async () => {
			const state = await releaseState(request);
			return state.run !== pausedRun && { stage: state.stage, outcome: state.outcome, status: state.status };
		}, { timeout: 600_000 }).toEqual({ stage: 'going_live', outcome: 'paused', status: 'set_up_failed' });
		await expect(page.getByText(await wordsOf('paused.set_up_failed'))).toBeVisible({ timeout: 60_000 });
		expect((await projects(request)).change.stage).not.toBe('prototyping');
	});
});
