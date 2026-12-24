// The stage released: the first change live, with its first administrator,
// and nothing yet asked of the next change.

import { expect, test } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { wordsOf } from './coverage';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	CHANGE_ID,
	CONTAINER,
	CONTROL,
	DEV,
	FIRST_QUESTION,
	GOOD_MORNING,
	NAMED,
	PROJECT,
	RULES,
	STORE,
	STORE_LIVE,
	addAdministrator,
	answered,
	application,
	control,
	git,
	pipelineControl,
	projects,
	releaseState,
	sendLeavingRunning,
	tried,
	usageLines
} from './support';

stage('released', () => {
	test('starts the next change, with the lighter questions, in a new conversation', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		const named = join(DEV as string, NAMED);
		const released = git(named, 'log', '--format=%s', '--grep=^Go live with the change ', '-1')[0];
		const releasedId = released.replace('Go live with the change ', '');
		expect(git(named, 'show', `main:${STORE}`).join('\n') + '\n', 'Live with sign in').toBe(STORE_LIVE);
		const liveShown = page.getByRole('region', { name: 'Your change is live' });
		await expect(liveShown).toBeVisible();

		// Started again for the person as it went live
		await tried(page, request, GOOD_MORNING);
		// The released change's last prompt, from its history
		const lastPrompt = readdirSync(join(named, 'changes', releasedId)).filter((file) => /^\d{4}\.json$/.test(file))
			.sort().at(-1)!.replace('.json', '');
		const keptBefore = usageLines(NAMED, releasedId, lastPrompt).length;

		// Asking for more starts a change, with the lighter questions, in a new
		// conversation the request is carried into
		await control(request, '/rules', {
			rules: [{ name: 'more', match: 'opening hours', reply: 'Which days should the opening hours show?' }, ...RULES]
		});
		// Nothing is built, so it keeps running through the turn, then starts again
		// as the change's questions are written into the project
		await sendLeavingRunning(page, request, 'Please show our opening hours');
		await answered(page, request, 'Which days should the opening hours show?');
		await expect(liveShown, 'Gone, as the next change started').toHaveCount(0);
		// Shown once, though carried into the new conversation
		await expect(page.locator('.person-said', { hasText: 'Please show our opening hours' })).toHaveCount(1);

		// Tried again, as released, so what the person does before the next
		// change's first prompt belongs to the released change's last prompt
		await tried(page, request, GOOD_MORNING);
		await expect.poll(() => usageLines(NAMED, releasedId, lastPrompt).length, { timeout: 120_000 })
			.toBeGreaterThan(keptBefore);
		const line = usageLines(NAMED, releasedId, lastPrompt).at(-1)!;
		expect([line.change, line.prompt]).toEqual([releasedId, lastPrompt]);
		const next = (await projects(request)).change;
		expect(next).toEqual({ stage: 'gathering', id: expect.stringMatching(CHANGE_ID), building: false, joining: false });
		expect(next.id).not.toBe(releasedId);
		expect(git(named, 'branch', '--show-current')).toEqual([`change/${next.id}`]);
		expect(JSON.parse(readFileSync(join(named, 'changes', next.id, 'questions.json'), 'utf8')).set).toBe('change');
		const turns = (await (await request.get(`${CONTROL}/record`)).json()).turns;
		expect(turns[turns.length - 1].text).toBe('Please show our opening hours');
		expect(turns[turns.length - 1].session, 'In the new change\'s conversation').not.toBe(turns[turns.length - 2].session);
	});

	test('removes the application from AWS and from this computer, so the person starts again', async ({ page, request }) => {
		allow(1_800_000);
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });
		expect((await projects(request)).active).toBe(NAMED);

		// Having learnt a lot, the person removes it all from AWS, to start again.
		// Only listed until they type the application's name.
		// Kept under Advanced, so never pressed by accident
		await page.getByRole('button', { name: 'Settings' }).click();
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await expect(settings.getByRole('button', { name: 'Remove from AWS…' })).toBeHidden();
		await settings.getByText('Advanced', { exact: true }).click();
		await settings.getByRole('button', { name: 'Remove from AWS…' }).click();
		const removal = page.getByRole('dialog', { name: 'Remove from AWS' });
		await expect(removal.getByText('This is removed for good:')).toBeVisible({ timeout: 300_000 });
		await expect(removal.getByRole('alert')).toContainText('This removes your application from AWS for good.');
		await expect(removal.getByRole('alert')).toContainText('Your code is deleted too, both in AWS and on this computer');
		await expect(removal.getByRole('alert')).toContainText('Check in the AWS console yourself that everything is gone.');
		const application: string = (await (await request.get(`${ASSISTANT}/api/aws/removal`)).json()).application;
		await expect(removal.getByText(`Part of your application: ${application} in`)).toBeVisible();
		await expect(removal.getByText(/^Your code kept in AWS: /)).toBeVisible();
		await expect(removal.getByText(`Your code on this computer: ${application}`)).toBeVisible();
		const remove = removal.getByRole('button', { name: 'Remove from AWS for good' });
		await expect(remove).toBeDisabled();
		await removal.getByLabel('Name of the application to remove').fill(application.slice(1));
		await expect(remove).toBeDisabled();
		expect(await releaseState(request)).toMatchObject({ outcome: 'live' });
		await removal.getByLabel('Name of the application to remove').fill(application);
		await remove.click();
		await expect(removal.getByText(`Removed ${application} from AWS and from this computer. You start again with a new project.`))
			.toBeVisible({ timeout: 1_200_000 });
		await removal.getByRole('button', { name: 'Close' }).click();
		await expect(removal).toHaveCount(0);

		// Gone from this computer, with the AWS profile taking its narrow role, so
		// the person starts again with a new project, asked its first question
		await expect.poll(async () => (await projects(request)).active, { timeout: 180_000 }).toBe(PROJECT);
		expect((await projects(request)).projects).toEqual([PROJECT]);
		expect(existsSync(join(DEV as string, NAMED))).toBe(false);
		expect(execFileSync('docker', ['exec', CONTAINER, 'sh', '-c', 'cat "$HOME/.aws/config" 2>/dev/null || true'], { encoding: 'utf8' }))
			.not.toContain('officeassistant-narrow');
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		expect((await request.get(`${ASSISTANT}/api/release/live`)).status()).toBe(404);
	});

	test('says an administrator is added once the application is live again, as the person deleted it in AWS', async ({ page }) => {
		allow(900_000);
		// Deleted by the person in AWS, which OfficeAssistant learns of only on asking it
		expect(JSON.parse(pipelineControl('delete-application')).status).toMatch(/^DELETE_(COMPLETE|FAILED)$/);
		await page.goto(ASSISTANT);
		const settings = await addAdministrator(page);
		await expect(settings.locator('.administrators').getByText(await wordsOf('administrator.not_deployed')))
			.toBeVisible({ timeout: 300_000 });
	});
});
