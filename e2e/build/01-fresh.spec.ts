// The stage fresh: a project just set up from the template, its first question asked.
// Each test here starts with nothing yet built.

import { expect, test } from '@playwright/test';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { allow, stage } from './stages';
import {
	ASSISTANT,
	AWS_CONTROL,
	CHANGE_ID,
	CONTROL,
	DEV,
	FIRST_QUESTION,
	LOGIN,
	LOGO,
	NAMED,
	PROJECT,
	QUESTIONS,
	REVIEWS,
	RULES,
	SITE,
	SITE_ACCOUNT,
	WEB_ASKED,
	WEB_RULES,
	WELCOME,
	answered,
	application,
	applicationFiles,
	calls,
	closeWebWindow,
	control,
	git,
	inContainer,
	noMockFailures,
	opened,
	pageOpen,
	projects,
	requirements,
	send,
	signInToSite,
	startedAgain,
	tried,
	usageLines,
	web,
	webPages,
	windowPage,
	windowShown
} from './support';

stage('fresh', () => {
	// Those that leave the stage as it was first, so the next starts at once, then
	// those that change it, each reaching the stage again
	test('asks the person to sign in while the AI is signed out', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
		try {
			await control(request, '/ready', { ready: false });
			await expect(page.getByText('Requires sign in')).toBeVisible();
			await expect(page.getByRole('button', { name: 'Sign in' })).toBeVisible();
			await expect(page.getByText('Nothing can be built until you are signed in.')).toBeVisible();
		} finally {
			await control(request, '/ready', { ready: true });
		}
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
	});

	test('answers a question in the person\'s own words', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		const prompt = page.getByRole('textbox', { name: 'Your prompt' });
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		await expect(prompt).toBeEnabled();

		await send(page, 'Ask me what colour the page should be');
		await expect(page.locator('.ai-question')).toContainText('Which colour would you like for the page?');

		// Beside the options, the box, Speak and Send take the person's own answer
		await expect(prompt).toBeEnabled();
		await expect(prompt).toHaveValue('');
		await expect(prompt).toHaveAttribute('placeholder', 'Type your own answer.');
		await expect(page.getByRole('button', { name: 'Speak' })).toBeEnabled();
		await expect(page.getByText('Choose one above, or type or say your own below.')).toBeVisible();
		await prompt.fill('Purple, like our logo');
		await page.getByRole('button', { name: 'Send' }).click();
		await expect(page.locator('.ai-question')).toHaveCount(0);
		await answered(page, request, 'I will make the page Purple, like our logo.');

		// As in a messaging app: the AI on the left, the person on the right, each
		// in their own shade
		const asked = page.locator('.ai-asked').last();
		const said = page.locator('.person-said').last();
		await expect(asked).toHaveText('Which colour would you like for the page?');
		await expect(said).toHaveText('Purple, like our logo');
		const left = (await asked.boundingBox())!;
		const right = (await said.boundingBox())!;
		const column = (await page.locator('.answers').boundingBox())!;
		expect(left.x).toBeCloseTo(column.x, 0);
		expect(right.x + right.width).toBeCloseTo(column.x + column.width, 0);
		expect(left.width).toBeLessThan(column.width);
		expect(right.width).toBeLessThan(column.width / 2);
		const shade = (bubble: typeof asked) => bubble.evaluate((shown) => getComputedStyle(shown).backgroundColor);
		expect(await shade(asked)).toBe(await shade(page.locator('.ai-answer').last()));
		expect(await shade(said)).not.toBe(await shade(asked));
		expect(await shade(said)).not.toBe('rgba(0, 0, 0, 0)');
	});

	test('reads a long answer aloud down the page, then shows the box to answer in', async ({ page, request }) => {
		// A voice that says where it is, word by word, over a few seconds
		await page.addInitScript(() => {
			window.localStorage.removeItem('officeassistant.readAloud');
			const synthesis = window.speechSynthesis;
			const voice = { name: 'Stand in', lang: 'en-US', voiceURI: 'stand-in', localService: false, default: true };
			synthesis.getVoices = () => [voice as SpeechSynthesisVoice];
			const queue: SpeechSynthesisUtterance[] = [];
			let current: SpeechSynthesisUtterance | null = null;
			Object.defineProperty(synthesis, 'speaking', { get: () => current !== null });
			Object.defineProperty(synthesis, 'pending', { get: () => queue.length > 0 });
			const next = () => {
				current = queue.shift() ?? null;
				if (!current) {
					return;
				}
				const utterance = current;
				utterance.onstart?.({} as SpeechSynthesisEvent);
				const words = [...utterance.text.matchAll(/\S+/g)].map((word) => word.index ?? 0);
				const step = Math.max(1, Math.ceil(words.length / 40));
				let at = 0;
				const timer = setInterval(() => {
					if (current !== utterance) {
						clearInterval(timer);
					} else if (at < words.length) {
						utterance.onboundary?.({ charIndex: words[at] } as SpeechSynthesisEvent);
						at += step;
					} else {
						clearInterval(timer);
						current = null;
						utterance.onend?.({} as SpeechSynthesisEvent);
						next();
					}
				}, 100);
			};
			synthesis.speak = (utterance: SpeechSynthesisUtterance) => {
				queue.push(utterance);
				if (!current) {
					next();
				}
			};
			synthesis.cancel = () => {
				queue.length = 0;
				const stopped = current;
				current = null;
				stopped?.onerror?.({ error: 'canceled' } as SpeechSynthesisErrorEvent);
			};
		});
		const story = Array.from({ length: 30 }, (_, part) => `Part ${part + 1} of what we will build, in plain words.`);
		await control(request, '/rules', { rules: [{ name: 'story', match: 'tell me everything', reply: story.join('\n\n') }, ...RULES] });

		await page.goto(ASSISTANT);
		const prompt = page.getByRole('textbox', { name: 'Your prompt' });
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		await expect(prompt).toBeEnabled();

		// Reading aloud is chosen in the settings menu, not on the page
		await page.getByRole('button', { name: 'Settings' }).click();
		const reading = page.getByRole('dialog', { name: 'Settings' }).getByRole('switch', { name: 'Read answers aloud' });
		await expect(reading).not.toBeChecked();
		await reading.check();
		await page.getByRole('button', { name: 'Settings' }).click();
		await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
		expect(await page.evaluate(() => window.localStorage.getItem('officeassistant.readAloud'))).toBe('on');

		await send(page, 'Tell me everything');
		await expect(page.locator('.ai-answer').last()).toContainText('Part 30 of what we will build');

		// The page follows the reading down, a little at a time, until the box shows
		const positions: number[] = [];
		const until = Date.now() + 30_000;
		while (Date.now() < until && !(await prompt.evaluate((shown) => shown.getBoundingClientRect().bottom <= window.innerHeight))) {
			positions.push(await page.evaluate(() => Math.round(window.scrollY)));
			await page.waitForTimeout(200);
		}
		expect(new Set(positions).size, 'Scrolled bit by bit as it was read').toBeGreaterThan(3);
		expect(positions).toEqual([...positions].sort((a, b) => a - b));
		await expect(prompt).toBeInViewport();
		await expect(page.getByRole('button', { name: 'Speak' })).toBeInViewport();
		await expect(prompt).toBeEnabled({ timeout: 60_000 });
	});

	test('says in plain words why the AI stopped, for each reason it gives, then takes the next message', async ({ page, request }) => {
		await page.goto(ASSISTANT);
		const prompt = page.getByRole('textbox', { name: 'Your prompt' });
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		const reasons: Record<string, string> = {
			billing: "Your AI's account could not pay for this. Check your account with the AI's provider, then try again.",
			busy: 'Your AI is busy right now. Wait a moment, then send your message again.',
			too_many_steps: 'Your AI stopped, as the change took many steps. Send "Continue" to carry on.',
			not_understood: 'Your AI could not take that request. Try saying it another way.',
			unanswered: 'Your AI stopped, as its question was not answered. Send your message again when you are ready.',
			tools_unavailable:
				'Your AI could not reach the tools that build your application. Close Office Assistant, then start it again.',
			failed: 'Your AI could not finish. Try again.'
		};
		await control(request, '/rules', {
			rules: [...Object.keys(reasons).map((reason) => ({
				name: reason, match: `Stop with ${reason}`, mode: 'exact', delaySeconds: 1, error: reason
			})), ...RULES]
		});
		for (const [reason, words] of Object.entries(reasons)) {
			await send(page, `Stop with ${reason}`);
			await expect(page.locator('.ai-error').last()).toHaveText(words, { timeout: 60_000 });
			await expect(prompt, 'Ready for the next message').toBeEnabled();
		}
	});

	test('says files are given once a change is being tried, as one is dropped before', async ({ page }) => {
		await page.goto(ASSISTANT);
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		await expect(page.getByRole('button', { name: 'Give a file' })).toHaveCount(0);
		const dropped = await page.evaluateHandle(() => {
			const transfer = new DataTransfer();
			transfer.items.add(new File(['Bread, 4.50'], 'Prices.csv', { type: 'text/csv' }));
			return transfer;
		});
		await page.locator('section.workspace').dispatchEvent('drop', { dataTransfer: dropped });
		await expect(page.getByText('Your files: Files are given while your change is being tried, before you release it.'))
			.toBeVisible();
	});

	test('says it is not answering only while it is not, and misses nothing said meanwhile', async ({ page, request }) => {
		await control(request, '/rules', { rules: [{ name: 'colour', match: 'like blue', reply: 'Blue it is.' }, ...RULES] });
		await opened(page);
		const telling = page.getByText('Office Assistant is not answering. Trying again.');

		// One check missed says nothing, as the next is answered
		let missing = 1;
		let missed = 0;
		let answers = 0;
		await page.route('**/api/ai/events?*', async (route) => {
			if (missing > 0) {
				missing--;
				missed++;
				await route.abort();
			} else {
				answers++;
				await route.continue();
			}
		});
		await expect.poll(() => answers, { timeout: 15_000 }).toBeGreaterThan(1);
		expect(missed).toBe(1);
		await expect(telling).toBeHidden();

		// Not answering for a while is said, then taken away once it answers
		missing = Number.POSITIVE_INFINITY;
		await expect(telling).toBeVisible({ timeout: 15_000 });
		await send(page, 'I would like blue');
		await expect(telling).toBeVisible();
		missing = 0;
		await expect(telling).toBeHidden({ timeout: 15_000 });
		await answered(page, request, 'Blue it is.');
		await page.unroute('**/api/ai/events?*');
	});

	test('ends its AI session as the page goes, so the AI keeps nothing running for it', async ({ page, request }) => {
		const open = async () => ((await (await request.get(`${CONTROL}/record`)).json()).sessions ?? []) as string[];
		const before = await open();
		await page.goto(ASSISTANT);
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		await expect.poll(async () => (await open()).filter((id) => !before.includes(id))).toHaveLength(1);
		const first = (await open()).find((id) => !before.includes(id))!;

		// Reloading ends the page's session, and starts another
		await page.reload();
		await expect(page.locator('.ai-answer').last()).toHaveText(FIRST_QUESTION, { timeout: 60_000 });
		await expect.poll(async () => (await open()).includes(first), { timeout: 10_000 }).toBe(false);
		await expect.poll(async () => (await open()).filter((id) => !before.includes(id))).toHaveLength(1);
	});

	test('reads the person\'s site in the web window, saves its logo, and leaves signing in to the person', async ({ page, request }) => {
		// OfficeAssistant starts again part way
		allow(600_000);
		await control(request, '/rules', { rules: [...WEB_RULES, ...RULES] });
		await opened(page);
		const { active, change } = await projects(request);

		// The person's site is read, its logo saved, its flyer refused, and its link followed
		await send(page, 'Please use the look of our site');
		await answered(page, request, 'I saved your logo, and read what your customers say.');
		expect(await calls(request, 'site')).toEqual([
			['web.browser_navigate', null, false],
			['web.browser_wait_for', null, false],
			['web.browser_snapshot', null, false],
			['web.save_image', 'saved', false],
			['web.save_image', 'not_image', true],
			['web.browser_click', null, false],
			['web.browser_wait_for', null, false]
		]);
		expect(webPages().map((open) => open.url)).toContain(`${REVIEWS}/`);
		if (DEV) {
			const folder = join(DEV, active);
			const images = join(folder, 'web', 'public', 'images');
			expect(readFileSync(join(images, 'logo.png'))).toEqual(LOGO);
			expect(readdirSync(images).filter((name) => name.startsWith('flyer'))).toEqual([]);
			// Where it came from is kept with the change
			expect(JSON.parse(readFileSync(join(folder, 'changes', change.id, 'images.json'), 'utf8')).images).toEqual([
				{ file: 'web/public/images/logo.png', from: `${SITE}/logo.png`, page: `${SITE}/`, saved: expect.any(String) }
			]);
		}

		// The AI goes to the sign in, but only looks, never typing nor pressing a
		// button, as it is not offered typing, so asks the person
		await send(page, 'Please sign in to our shop\'s account');
		const question = page.locator('.ai-question');
		await expect(question).toContainText(WEB_ASKED, { timeout: 60_000 });
		expect(await (await request.get(`${ASSISTANT}/api/web`)).json()).toEqual({ open: true, takeOver: false });

		// The person presses Browse the web, so has the window, and signs in, the
		// boxes left empty for them
		const window = async () => (await request.get(`${ASSISTANT}/api/web`)).json();
		await page.getByRole('button', { name: 'Browse the web' }).click();
		await expect.poll(window).toEqual({ open: true, takeOver: true });
		expect(signInToSite()).toEqual({ username: '', password: '', signedIn: true });

		// The AI's own question has the only button to say so
		await expect(page.getByRole('button', { name: 'Done', exact: true })).toHaveCount(1);
		await question.getByRole('button', { name: 'Done', exact: true }).click();
		await answered(page, request, 'Thank you. You are signed in, so I can carry on.');
		// It only saw the window, until it took it back
		expect(await calls(request, 'account')).toEqual([
			['web.browser_navigate', null, false],
			['web.browser_press_key', 'only_looking', true],
			['web.browser_click', 'only_looking', true],
			['web.browser_snapshot', null, false],
			['web.browser_take_screenshot', null, false],
			['web.browser_click', 'take_over', true],
			['web.take_back', 'taken_back', false],
			['web.browser_wait_for', null, false]
		]);
		expect(await window()).toEqual({ open: true, takeOver: false });

		// The person looks around by themselves, and closing the window is enough
		await page.getByRole('button', { name: 'Browse the web' }).click();
		await expect.poll(window).toEqual({ open: true, takeOver: true });
		closeWebWindow();
		await expect.poll(window, { timeout: 15_000 }).toEqual({ open: false, takeOver: false });
		await send(page, 'Is the window yours?');
		await answered(page, request, 'I looked.');
		expect(await calls(request, 'whose')).toEqual([['web.browser_navigate', null, false]]);

		// Still signed in once OfficeAssistant starts again, as the person signs in once
		await startedAgain(request);
		await opened(page);
		await send(page, 'Are we still signed in to our shop?');
		await answered(page, request, 'Yes, you are still signed in.');
		expect(await calls(request, 'still')).toEqual([['web.browser_navigate', null, false], ['web.browser_wait_for', null, false]]);
		expect(webPages()).toContainEqual({ url: SITE_ACCOUNT, title: 'Your account' });
	});

	test('starts a new project, named by the person, from the projects menu', async ({ page, request }) => {
		test.skip(!DEV, 'Needs the folder of the projects');
		const dev = DEV as string;

		// A second project, so the projects are listed
		const other = join(dev, 'flower-shop');
		mkdirSync(other, { recursive: true });
		writeFileSync(join(other, 'pom.xml'), '<project/>');

		await page.goto(ASSISTANT);
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible();
		// The project started again, with its default name
		await page.getByRole('button', { name: PROJECT, exact: true }).click({ timeout: 30_000 });
		const menu = page.getByRole('dialog', { name: 'Your projects' });
		await expect(menu.getByRole('button', { name: PROJECT, exact: true })).toHaveAttribute('aria-current', 'true');
		await expect(menu.getByRole('button', { name: 'flower-shop', exact: true })).toBeVisible();

		// The person names it in their own words
		await menu.getByRole('button', { name: 'Start new project' }).click();
		await menu.getByLabel('Name of the new project').fill('Cake Orders');
		await expect(menu.getByText('It will be named cake-orders.')).toBeVisible();
		await menu.getByRole('button', { name: 'Start', exact: true }).click();

		// Set up from the template, then worked on in a new conversation
		await expect(page.getByRole('button', { name: 'cake-orders', exact: true })).toBeVisible({ timeout: 180_000 });
		const prompt = page.getByRole('textbox', { name: 'Your prompt' });
		const speak = page.getByRole('button', { name: 'Speak' });
		const sendButton = page.getByRole('button', { name: 'Send' });
		const cancel = page.getByRole('button', { name: 'Cancel' });
		await expect(prompt).toBeVisible();
		await expect(speak).toBeEnabled();
		expect(readFileSync(join(dev, 'cake-orders', 'app', 'pom.xml'), 'utf8')).toContain('<application>cake-orders</application>');

		// One big button to the right of the box, as tall as it: Speak while the
		// box is empty, Send once something is typed, and Speak again once emptied
		const box = (await prompt.boundingBox())!;
		const place = (await speak.boundingBox())!;
		expect(place.x).toBeGreaterThanOrEqual(box.x + box.width);
		expect(place.height).toBeCloseTo(box.height, 0);
		await expect(sendButton).toHaveCount(0);
		await prompt.fill('A cake');
		await expect(speak).toHaveCount(0);
		await expect(sendButton).toBeEnabled();
		await prompt.fill('');
		await expect(sendButton).toHaveCount(0);
		await expect(speak).toBeEnabled();

		// Speaking turns it into Send, right where Speak was pressed, with a Cancel
		// as big to its left
		await speak.click();
		await expect(page.getByText(/^Listening\./)).toBeVisible();
		await expect(sendButton).toBeEnabled();
		const sending = (await sendButton.boundingBox())!;
		expect([sending.x, sending.y, sending.width, sending.height].map(Math.round))
			.toEqual([place.x, place.y, place.width, place.height].map(Math.round));
		const cancelling = (await cancel.boundingBox())!;
		expect(cancelling.x + cancelling.width).toBeLessThanOrEqual(sending.x);
		expect([cancelling.width, cancelling.height].map(Math.round)).toEqual([sending.width, sending.height].map(Math.round));

		// Thinking better of it: Cancel throws it away, sending nothing, and Speak is back
		await cancel.click();
		await expect(cancel).toHaveCount(0);
		await expect(sendButton).toHaveCount(0);
		await expect(speak).toBeEnabled();
		await expect(prompt).toHaveValue('');
		await expect(page.getByRole('progressbar')).toHaveCount(0);

		// The AI's conversation is in the new project
		await control(request, '/write', { files: [{ path: 'from-the-ai.txt', content: 'cake' }] });
		expect(readFileSync(join(dev, 'cake-orders', 'from-the-ai.txt'), 'utf8')).toBe('cake');
	});

	test('sends the person of an account from AWS\'s new sign up to AWS\'s Billing page for their costs', async ({ page, request }) => {
		await control(request, '/rules', { rules: [{
			name: 'costs',
			match: 'what does it cost',
			reply: 'Your costs are on AWS\'s Billing page. Open it from the menu, with See your costs.',
			mcp: [{ name: 'costs', arguments: {} }]
		}, ...RULES] });
		await opened(page);

		// Connected afresh, as the person of an account from AWS's new sign up, who
		// signs in as AccountFullAccessRole
		await request.delete(`${ASSISTANT}/api/aws`);
		await request.post(`${AWS_CONTROL}/control/reset`);
		await page.getByRole('button', { name: 'Settings' }).click();
		const settings = page.getByRole('dialog', { name: 'Settings' });
		await expect(settings.getByText('See your costs')).toHaveCount(0);
		await settings.getByRole('button', { name: 'Connect to AWS' }).click();
		await request.post(`${AWS_CONTROL}/control/sign-in`, { data: { as: 'new' } });
		await expect(settings.getByRole('heading', { name: 'AWS connected' })).toBeVisible({ timeout: 60_000 });

		// Its costs are only on AWS's Billing page, which opens in the web window,
		// where the person signed in
		await expect(settings.getByText("Your running costs are on AWS's Billing page, where you can also set a spend limit."))
			.toBeVisible({ timeout: 30_000 });
		expect(await (await request.get(`${ASSISTANT}/api/aws/costs`)).json())
			.toMatchObject({ status: 'billing_page', address: 'https://settings.aws.com/billing' });
		await settings.getByRole('button', { name: 'See your costs' }).click();
		await expect.poll(() => webPages().map((open) => open.url), { timeout: 30_000 })
			.toContainEqual(expect.stringMatching(/^https:\/\/settings\.aws\.com\/billing/));
		await page.getByRole('button', { name: 'Settings' }).click();

		// The AI is given the same, from what was kept, never asking AWS
		await send(page, 'What does it cost to run?');
		await answered(page, request, "Your costs are on AWS's Billing page. Open it from the menu, with See your costs.");
		expect(await calls(request, 'costs')).toEqual([['costs', 'billing_page', false]]);

		// Disconnected, the costs are forgotten, so another account's are never shown
		await request.delete(`${ASSISTANT}/api/aws`);
		expect(await (await request.get(`${ASSISTANT}/api/aws/costs`)).json()).toEqual({ status: 'not_read' });
		await request.post(`${AWS_CONTROL}/control/reset`);
	});

	test('works through the questions, then builds the application, trying the template while it is built', async ({ page, request }) => {
		// The first build downloads what the application needs, and waits so the template is tried first
		allow(600_000);
		const turnsBefore = (await (await request.get(`${CONTROL}/record`)).json()).turns.length;
		// Reading aloud, as chosen before, with what is said recorded in place of the
		// browser's voice. A browser lets a page talk only once the person has pressed
		// or clicked on it, which Playwright's browser reports as done from the start,
		// so that is stood in for too.
		await page.addInitScript(() => {
			let active = false;
			for (const name of ['pointerdown', 'keydown']) {
				window.addEventListener(name, () => (active = true), true);
			}
			Object.defineProperty(navigator, 'userActivation', { get: () => ({ hasBeenActive: active, isActive: active }) });
			window.localStorage.setItem('officeassistant.readAloud', 'on');
			const said: string[] = [];
			(window as unknown as { said: string[] }).said = said;
			window.speechSynthesis.speak = (utterance: SpeechSynthesisUtterance) => {
				said.push(utterance.text);
			};
		});
		const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
		await page.goto(ASSISTANT);

		// Signed in, so straight to the workspace once the first project is set up from the template
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeVisible({ timeout: 180_000 });
		// The first question is asked at once, without the person saying anything
		await expect(page.locator('.ai-answer')).toHaveText([FIRST_QUESTION], { timeout: 60_000 });
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toBeEnabled();
		await expect(page.getByRole('textbox', { name: 'Your prompt' })).toHaveValue('');

		// The browser lets the page talk only once the person has clicked on it, so
		// a button at the top waits for that, then goes as the reading starts
		const start = page.getByRole('button', { name: 'Click to start' });
		await expect(start).toBeInViewport();
		expect(await said()).toEqual([]);
		await start.click();
		await expect.poll(said).toEqual([FIRST_QUESTION]);
		await expect(start).toHaveCount(0);
		const first = await projects(request);
		expect(first).toEqual({
			state: 'ready', reason: null, active: PROJECT, projects: [PROJECT], named: false,
			// Its first change started, with its questions
			change: { stage: 'new', id: expect.stringMatching(CHANGE_ID), building: false, joining: false }
		});
		if (DEV) {
			const seeded = join(DEV, PROJECT);
			expect(existsSync(join(seeded, 'AGENTS.md'))).toBe(true);
			expect(readFileSync(join(seeded, 'pom.xml'), 'utf8')).toMatch(/<officebuild-version>[0-9][^<]*<\/officebuild-version>/);
			expect(readFileSync(join(seeded, 'app', 'pom.xml'), 'utf8')).toContain(`<application>${PROJECT}</application>`);

			// A Git repository: the template on main, then the change on its own branch,
			// with its questions and their guidance, all made for the person
			expect(git(seeded, 'branch', '--show-current')).toEqual([`change/${first.change.id}`]);
			expect(git(seeded, 'log', '--format=%s')).toEqual([
				`Start the change ${first.change.id}, with its questions`,
				`Set up ${PROJECT} from the template`
			]);
			expect(new Set(git(seeded, 'log', '--format=%ae'))).toEqual(new Set([`${LOGIN}-officeassistant@officefloor`]));
			expect(readFileSync(join(seeded, 'changes', first.change.id, 'questions.json'), 'utf8'))
				.toContain('What would you like to call it?');
			// Written in the place the template marks for it, once
			const agents = readFileSync(join(seeded, 'AGENTS.md'), 'utf8');
			expect(agents).toContain(`changes/${first.change.id}/requirements.json`);
			expect(agents.split('<!-- officeassistant:change -->')).toHaveLength(2);
			expect(agents).not.toContain('OfficeAssistant writes this section when each change starts');
		}

		// Only the first project, with its default name, so no projects are listed yet
		await expect(page.getByRole('button', { name: PROJECT })).toHaveCount(0);
		// No release while the questions are worked through
		await expect(page.getByRole('button', { name: 'Release' })).toHaveCount(0);
		// Nothing to try yet, so the window says the application will be shown in it
		await expect.poll(windowPage, { timeout: 30_000 }).toBe('Your application will be shown here');
		expect(windowShown()).toBe(true);

		// The questions, worked through with the person, then the requirements written
		await control(request, '/rules', {
			rules: [
				{ name: 'business', match: 'we run a shop', reply: 'What would you like to call your application?' },
				{
					name: 'requirements',
					match: 'call it welcome shop',
					reply: 'Thank you. I have what I need to start building.',
					writeFiles: [{ path: `changes/${first.change.id}/requirements.json`, content: requirements() }]
				},
				...RULES
			]
		});
		await send(page, 'We run a shop, and want to welcome our customers');
		await answered(page, request, 'What would you like to call your application?');
		await send(page, 'Call it Welcome Shop');

		// Renamed from the answer, and building starts in a new conversation, with
		// what was said still shown, so the page reads as one conversation. The
		// first build starts at once, without the person saying anything.
		await expect(page.getByRole('button', { name: NAMED, exact: true })).toBeVisible({ timeout: 120_000 });
		await expect(page.locator('.ai-answer')).toHaveText([
			FIRST_QUESTION,
			'What would you like to call your application?',
			'Thank you. I have what I need to start building.'
		]);
		expect(await projects(request)).toEqual({
			state: 'ready', reason: null, active: NAMED, projects: [NAMED], named: true,
			change: { stage: 'prototyping', id: first.change.id, building: true, joining: false }
		});
		await expect(page.getByRole('progressbar', { name: 'Office Assistant is working' })).toBeVisible();
		// The release button is there, greyed while the AI builds
		await expect(page.getByRole('button', { name: 'Release' })).toBeDisabled();

		// The application, as the template made it, run for the person to try
		// while the first build is under way. The page shows the AI working, so
		// it is told from OfficeAssistant.
		await expect.poll(async () => (await application(request)).state, { timeout: 85_000 }).toBe('running');
		expect(JSON.parse(inContainer('curl', '--silent', '--insecure', 'https://localhost:8443/api/greeting')))
			.toEqual({ message: 'Hello, from your new application' });
		await expect.poll(windowShown, { timeout: 30_000 }).toBe(true);
		await expect.poll(pageOpen, { timeout: 30_000 }).toBe(true);
		if (DEV) {
			// What the person did in it is kept with the prompt being tried, naming it
			await expect.poll(() => usageLines(NAMED, first.change.id, '0000').map((line) => [line.usage, line.change, line.prompt]),
				{ timeout: 60_000 }).toContainEqual(['page', first.change.id, '0000']);
		}
		if (DEV) {
			const named = join(DEV, NAMED);
			expect(existsSync(join(DEV, PROJECT))).toBe(false);
			expect(git(named, 'branch', '--show-current')).toEqual([`change/${first.change.id}`]);
			// Made by the AI, for the person, then renamed by OfficeAssistant from the answer
			expect(git(named, 'log', '-3', '--first-parent', '--format=%s|%ae')).toEqual([
				`Take the application's name from main|${LOGIN}-officeassistant@officefloor`,
				`Rename the application to ${NAMED}|${LOGIN}-officeassistant@officefloor`,
				`Write the requirements of the change ${first.change.id}|${LOGIN}-mock@officefloor`
			]);
			// The name is the project's, so on main, where the change now leaves it
			expect(git(named, 'log', '-1', '--format=%s', 'main')).toEqual([`Rename the application to ${NAMED}`]);
			expect(git(named, 'merge-base', 'main', 'HEAD')).toEqual(git(named, 'rev-parse', 'main'));
			const written = JSON.parse(readFileSync(join(named, 'changes', first.change.id, 'requirements.json'), 'utf8'));
			expect(written.by.login).toBe(LOGIN);
			expect(written.answers).toHaveLength(QUESTIONS.sets.project.questions.length);
			expect(readFileSync(join(named, 'AGENTS.md'), 'utf8')).toContain('Build what they ask for');
		}

		// Made from the requirements: written, then built by OfficeBuild without
		// its tests, even when asked for them, then tried
		await expect.poll(async () => (await application(request)).state, { timeout: 120_000 }).not.toBe('running');
		// A long wait says what is happening
		await expect(page.locator('.ai-working')).toHaveText('Building your application. This can take a few minutes…');
		await answered(page, request, `I made your welcome page, then built it. Built ${NAMED}`);
		await expect(page.getByRole('button', { name: 'Release' })).toBeEnabled({ timeout: 120_000 });
		await tried(page, request, WELCOME);
		// Not the person's words, so not shown as said by them
		await expect(page.locator('.person-said', { hasText: 'Build what the requirements ask for.' })).toHaveCount(0);
		expect((await projects(request)).change).toEqual({ stage: 'prototyping', id: first.change.id, building: false, joining: false });
		if (DEV) {
			// Kept as the change's first prompt, committed with what the AI changed
			// for it, and with what the person did in the template before it
			const named = join(DEV, NAMED);
			expect(git(named, 'log', '-1', '--format=%s|%ae')).toEqual([
				`Prompt 0001 of the change ${first.change.id}|${LOGIN}-mock@officefloor`
			]);
			// Only what was changed, never what was built
			expect(git(named, 'show', '--name-only', '--format=', 'HEAD').sort()).toEqual([
				...applicationFiles().map((file) => file.path),
				`changes/${first.change.id}/0000.usage.jsonl`, `changes/${first.change.id}/0001.json`
			].sort());
			const kept = JSON.parse(readFileSync(join(named, 'changes', first.change.id, '0001.json'), 'utf8'));
			expect(kept).toEqual({
				version: 1, given: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/), by: { name: expect.any(String), login: LOGIN },
				prompt: 'Build what the requirements ask for.',
				response: `I made your welcome page, then built it. Built ${NAMED}`
			});
			// What the person does now belongs to it
			await expect.poll(() => usageLines(NAMED, first.change.id, '0001').map((line) => [line.usage, line.prompt]),
				{ timeout: 60_000 }).toContainEqual(['page', '0001']);
		}

		// The questions in one conversation, opened for the person, the building in another
		const turns: { text: string; session: string; rule: string }[] =
			(await (await request.get(`${CONTROL}/record`)).json()).turns.slice(turnsBefore);
		expect(turns.map((turn) => turn.rule)).toEqual(['opening', 'business', 'requirements', 'make']);
		expect(turns[1].session).toBe(turns[0].session);
		expect(turns[2].session).toBe(turns[1].session);
		expect(turns[3].session).not.toBe(turns[2].session);
		await expect(page.locator('.ai-error')).toHaveCount(0);
	});
});
