// The stage deploy-paused: the second change going live, after the person
// deleted the code's repository in AWS, its first deploy failed there, and the
// AI found something in the account for the person to change.

import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	DEV,
	LIVE,
	NAMED,
	STORE,
	STORE_ADDED,
	awsSignIn,
	git,
	keptBranches,
	nextRunEnded,
	projects,
	releaseState,
	startedAgain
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
		expect(await nextRunEnded(request, pausedRun)).toMatchObject({ outcome: 'live', stage: 'ready' });
		// Still signed in to AWS, and live before, so it went live with nothing
		// asked, the account not checked again. The session may have been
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
});
