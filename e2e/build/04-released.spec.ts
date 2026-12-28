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
	AWS_CONTROL,
	BUDGET_EMAIL,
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
	awsSignIn,
	calls,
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
	test('shows what the account costs against its budget, and the AI explains what is growing', async ({ page, request }) => {
		await control(request, '/rules', { rules: [{
			name: 'costs', match: 'what their application costs to run',
			reply: 'You are spending more, as more people use your shop.', mcp: [{ name: 'costs', arguments: {} }]
		}, ...RULES] });
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled({ timeout: 60_000 });

		// Read again as the budget is set, as AWS is otherwise asked once a day
		const thisMonth = new Date(new Date().toISOString().slice(0, 7) + '-01T00:00:00Z');
		const lastMonth = new Date(thisMonth);
		lastMonth.setUTCMonth(lastMonth.getUTCMonth() - 1);
		await request.post(`${AWS_CONTROL}/control/state`, { data: {
			...(await awsSignIn(request)),
			spent: { actual: '3.22', forecast: '7' },
			history: [{ month: lastMonth.toISOString(), spent: '2.5' }],
			allowances: [
				{ service: 'AWS Lambda', description: 'Requests', actualUsageAmount: 500, forecastedUsageAmount: 860, limit: 1000, unit: 'Requests' },
				{ service: 'Amazon DynamoDB', description: 'Storage', actualUsageAmount: 1, forecastedUsageAmount: 2, limit: 25, unit: 'GB' }
			]
		} });
		expect(await (await request.post(`${ASSISTANT}/api/aws/costs/budget`, { data: { amount: '10', email: BUDGET_EMAIL } })).json())
			.toEqual({ status: 'set' });
		await expect(page.getByText('What your website costs to run is in Settings, with See your costs.')).toBeVisible({ timeout: 30_000 });
		await page.getByRole('button', { name: 'Settings' }).click();
		const costs = page.getByRole('dialog', { name: 'Settings' }).locator('.aws-costs');
		await costs.getByText('See your costs').click();
		await expect(costs.locator('.cost-spent')).toContainText('$3.22 billed since 1 ', { timeout: 30_000 });
		await expect(costs.getByText('Within your $10 budget')).toBeVisible();
		await expect(costs.locator('.cost-months tr')).toHaveCount(1);
		await expect(costs.locator('.cost-months')).toContainText('$2.50');
		await expect(costs.locator('.cost-allowances li')).toHaveText([
			'AWS Lambda: 86% of what is free expected to be used this month Getting close to the free limit',
			'Amazon DynamoDB: 8% of what is free expected to be used this month'
		]);

		// The amount changed, still emailing where it did
		await costs.getByRole('button', { name: 'Change your $10 budget' }).click();
		await costs.getByLabel('US dollars a month').fill('5');
		await costs.getByRole('button', { name: 'Set budget' }).click();
		await expect(costs.getByText('Expected to pass your $5 budget this month')).toBeVisible({ timeout: 60_000 });
		const aws = await awsSignIn(request) as unknown as { budget: { BudgetLimit: { Amount: string } }; emails: { Subscribers: { Address: string }[] }[] };
		expect(aws.budget.BudgetLimit.Amount).toBe('5');
		expect(aws.emails.map((each) => each.Subscribers.map((to) => to.Address))).toEqual([[BUDGET_EMAIL], [BUDGET_EMAIL]]);

		// The AI reads the same figures, never asking AWS, and starts no change
		await costs.getByRole('button', { name: 'Ask the AI about this' }).click();
		await expect(costs.locator('.cost-advice')).toHaveText('You are spending more, as more people use your shop.', { timeout: 60_000 });
		expect(await calls(request, 'costs')).toEqual([['costs', 'read', false]]);
		expect((await projects(request)).change.stage).toBe('released');
	});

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
		// A file given first is kept, and said with the request, as the change
		// it is for starts only then
		await page.locator('input[type="file"]').setInputFiles({ name: 'hours.csv', mimeType: 'text/csv',
			buffer: Buffer.from('day,open\nMonday,8\n') });
		await expect(page.locator('.example-file', { hasText: 'hours.csv' })).toBeVisible({ timeout: 30_000 });
		await expect(page.locator('.given-next')).toContainText('Your file is ready. Now ask for your next change');
		expect((await projects(request)).change.stage, 'Starts nothing').toBe('released');
		await sendLeavingRunning(page, request, 'Please show our opening hours',
			'Please show our opening hours. I gave you the file hours.csv.');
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
		expect(turns[turns.length - 1].text).toBe('Please show our opening hours. I gave you the file hours.csv.');
		// Greyed, with why, until its questions are answered and it is built
		await expect(page.getByRole('button', { name: 'Release', exact: true })).toBeDisabled();
		await expect(page.locator('.release-next')).toHaveText('Release your change once its questions are answered and it is built.');
		await expect(page.getByRole('button', { name: 'Give a file' })).toBeDisabled();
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
