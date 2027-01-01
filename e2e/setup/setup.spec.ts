// Confirms the native program follows a configuration on this system: Linux,
// Windows or Mac.
//
// Docker is not needed. The configuration installs and starts a stand in
// container engine, and shows windows with a stand in xpra, using every kind of
// step: tell, a download over HTTPS checked by its SHA 256, run (kept, detached
// and interactive), wait and mergeJson. The person's setup page is driven in a
// real browser, as a person would.

import { expect, type Page, test } from '@playwright/test';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCH, freePort, ProgramRun, signConfiguration, SYSTEM } from '../support/program';

const here = dirname(fileURLToPath(import.meta.url));
const standins = join(here, 'standins');

// LICENSE.txt at the commit the configuration downloads it from
const LICENSE_SHA256 = 'cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30';

// The program ends once no page asks for its state. On Windows and Mac the
// system's own browser also opened the page, and moves on in its own time.
const BROWSER_ENDS = 150_000;

// The first exchanges with a program just started wait longer, as it is still
// starting and checking what is installed, which is slow on a busy computer.
// Once it has asked its first question, the rest is only its logic, so keeps
// the shorter wait.
const STARTING = { timeout: 30_000 };

interface Ports {
	assistant: number;
	xpra: number;
	aiXpra: number;
}

/**
 * A home folder of its own, with the stand ins ready to install, xpra already
 * installed, and a configuration to follow.
 */
class Home {

	readonly folder = mkdtempSync(join(tmpdir(), 'officebootstrap-setup-'));

	readonly config = join(this.folder, 'configuration.json');

	constructor(readonly ports: Ports, sha256 = LICENSE_SHA256, firstStep?: object) {

		// The stand ins the configuration installs from
		mkdirSync(join(this.folder, 'standins'));
		for (const file of readdirSync(standins)) {
			copyFileSync(join(standins, file), join(this.folder, 'standins', file));
		}

		// xpra is already on this computer
		mkdirSync(join(this.folder, 'bin'));
		for (const file of ['xpra', 'xpra.cmd', 'xpra.mjs']) {
			copyFileSync(join(standins, file), join(this.folder, 'bin', file));
		}

		// Linux CI has no desktop for xdg-open, so the test's browser opens the page
		mkdirSync(join(this.folder, 'path'));
		copyFileSync(join(standins, 'xdg-open'), join(this.folder, 'path', 'xdg-open'));

		if (process.platform !== 'win32') {
			for (const file of ['install', 'engine', 'xpra', 'xdg-open']) {
				chmodSync(join(this.folder, 'standins', file), 0o755);
			}
			chmodSync(join(this.folder, 'bin', 'xpra'), 0o755);
			chmodSync(join(this.folder, 'path', 'xdg-open'), 0o755);
		}

		// A settings file the configuration merges into, keeping what is there
		writeFileSync(join(this.folder, 'standin-settings.json'), JSON.stringify({ kept: 'yes' }));

		const template = readFileSync(join(here, 'configuration.template.json'), 'utf8');
		writeFileSync(this.config, template
			.replaceAll('__ASSISTANT_PORT__', String(ports.assistant))
			.replaceAll('__XPRA_PORT__', String(ports.xpra))
			.replaceAll('__AI_XPRA_PORT__', String(ports.aiXpra))
			.replaceAll('__SHA256__', sha256));
		if (firstStep) {
			const configuration = JSON.parse(readFileSync(this.config, 'utf8'));
			for (const steps of Object.values(configuration.tools[0].options[0].install) as object[][]) {
				steps.unshift(firstStep);
			}
			writeFileSync(this.config, JSON.stringify(configuration));
		}
		signConfiguration(this.config);
	}

	/** Runs the program in this home, following this home's configuration. */
	run(args: string[] = [], input?: string): ProgramRun {
		const env = { ...process.env };
		if (process.platform === 'linux') {
			env.PATH = join(this.folder, 'path') + delimiter + (env.PATH ?? '');
		}
		return new ProgramRun({ home: this.folder, args: ['--config', this.config, ...args], input, env });
	}

	/** Each command given to the stand in engine, newest last. */
	engineCommands(): string[][] {
		return lines(join(this.folder, 'standin', 'engine.log'));
	}

	/** Each command given to the stand in xpra, newest last. */
	xpraCommands(): string[][] {
		return lines(join(this.folder, 'standin', 'xpra.log'));
	}

	/** The images the stand in engine was asked to run, in order. */
	started(): string[] {
		return this.engineCommands().filter((command) => command[0] === 'run').map((command) => command[command.length - 1]);
	}

	/** Stops the stand in containers, then removes the home. */
	remove(): void {
		const containers = join(this.folder, 'standin', 'containers');
		if (existsSync(containers)) {
			for (const file of readdirSync(containers)) {
				try {
					process.kill(JSON.parse(readFileSync(join(containers, file), 'utf8')).pid);
				} catch {
					// Already stopped
				}
			}
		}
		try {
			rmSync(this.folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
		} catch {
			// Windows may still hold a file of a stopped process. It is in the temporary folder.
		}
	}
}

function lines(file: string): string[][] {
	if (!existsSync(file)) {
		return [];
	}
	return readFileSync(file, 'utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));
}

/** A question is all the person sees under OfficeAssistant's name, so they are not distracted from it. */
async function onlyTheQuestion(page: Page) {
	await expect(page.locator('#question')).toBeVisible();
	await expect(page.locator('.bar-title')).toBeVisible();
	await expect(page.locator('header button:visible, main > :visible:not(#question)')).toHaveCount(0);
}

async function ports(): Promise<Ports> {
	return { assistant: await freePort(), xpra: await freePort(), aiXpra: await freePort() };
}

test.describe('starting three times in one home', () => {
	test.describe.configure({ mode: 'serial' });

	let home: Home;

	test.beforeAll(async () => {
		home = new Home(await ports());
	});

	test.afterAll(() => home?.remove());

	test('first start installs the engine, asks which AI, then opens OfficeAssistant', async ({ page }) => {
		const run = home.run();
		const setup = await run.setupPage();
		const opened = Date.now();
		await page.goto(setup);

		// The terms, agreed to before anything else, with a link to the full terms
		await expect(page.locator('#question-text')).toHaveText('Stand in terms for the setup test.', STARTING);
		await expect(page.getByRole('link', { name: 'Read the full terms' })).toHaveAttribute('href', 'https://example.com/terms');
		await onlyTheQuestion(page);
		await page.getByRole('button', { name: 'I agree' }).click();

		// Which AI, asked before anything starts, once what is installed is checked
		await expect(page.locator('#question-text')).toHaveText('Which AI would you like to use?', STARTING);
		// Those free to try come first, whatever their order in the configuration
		await expect(page.locator('#choices > *')).toHaveText([
			'Free to try',
			'Second AI The second stand in AI. Costs nothing.',
			'Needs payment before you start',
			'First AI The first stand in AI.',
		]);
		await onlyTheQuestion(page);
		await page.locator('#choices button', { hasText: 'Second AI' }).click();

		// Installing needs the person's approval
		await expect(page.locator('#question-text')).toContainText('Install Stand in engine now?');
		await expect(page.locator('#question-text a')).toHaveAttribute('href', 'https://example.com/terms');
		await onlyTheQuestion(page);
		await page.getByRole('button', { name: 'Yes' }).click();

		// What is happening while it works, with a progress bar and Set up again
		await expect(page.getByRole('progressbar', { name: 'Setup progress' })).toBeVisible();
		await expect(page.getByRole('progressbar', { name: 'Progress of this step' })).toBeVisible();
		await expect(page.locator('#heading')).toBeVisible();
		await expect(page.locator('#activity')).not.toBeEmpty();
		await expect(page.getByRole('button', { name: 'Set up again' })).toBeVisible();
		await expect(page.locator('#question')).toBeHidden();

		// Handed over to OfficeAssistant, after the page was shown at least 3 seconds
		await page.waitForURL(`http://localhost:${home.ports.assistant}/**`, { timeout: 120_000 });
		await expect(page.locator('h1')).toHaveText('Stand in standin-officeassistant');
		expect(Date.now() - opened).toBeGreaterThanOrEqual(3_000);
		expect(await run.ended(BROWSER_ENDS)).toBe(0);

		// Downloaded over HTTPS, checked, and given to the installer
		const download = JSON.parse(readFileSync(join(home.folder, 'standin', 'install.log'), 'utf8')).download;
		expect(existsSync(download)).toBe(true);

		// Merged into the settings file, keeping what was there
		expect(JSON.parse(readFileSync(join(home.folder, 'standin-settings.json'), 'utf8')))
			.toEqual({ kept: 'yes', engine: { installedFor: `${SYSTEM}-${ARCH}` } });

		// The folders
		for (const folder of ['user', 'dev', 'ai/first/home', 'ai/second/home']) {
			expect(existsSync(join(home.folder, 'officefloor', folder)), folder).toBe(true);
		}

		// The network, then OfficeAssistant, then only the chosen AI
		const commands = home.engineCommands();
		expect(commands).toContainEqual(['network', 'create', 'standin-network']);
		expect(home.started()).toEqual(['standin/officeassistant:1', 'standin/second-ai:1']);
		const assistant = commands.find((command) => command[0] === 'run' && command.includes('standin/officeassistant:1'))!;
		expect(assistant).toEqual(expect.arrayContaining([
			'--network', 'standin-network',
			'--publish', `127.0.0.1:${home.ports.assistant}:7878`,
			'--env', `STANDIN_SYSTEM=${SYSTEM}-${ARCH}`
		]));
		const slashed = (path: string) => path.replaceAll('\\', '/');
		const volumes = assistant.filter((argument) => /:\/(home\/assistant|work)$/.test(argument)).map(slashed);
		expect(volumes).toEqual([
			`${slashed(home.folder)}/officefloor/user:/home/assistant`,
			`${slashed(home.folder)}/officefloor/dev:/work`
		]);

		// Both windows shown with xpra: OfficeAssistant's with the command for this
		// system, through XWayland on Linux, and the AI's with one for every system
		expect(home.xpraCommands()).toEqual(expect.arrayContaining([
			[...(SYSTEM === 'linux' ? ['attach', '--env=GDK_BACKEND=x11'] : ['attach']), `tcp://127.0.0.1:${home.ports.xpra}`],
			['attach', `tcp://127.0.0.1:${home.ports.aiXpra}`]
		]));

		// The choice is remembered
		const settings = JSON.parse(readFileSync(join(home.folder, '.officeassistant', 'settings.json'), 'utf8'));
		expect(JSON.stringify(settings)).toContain('second');

		// On Linux the stand in opened the page
		if (process.platform === 'linux') {
			expect(readFileSync(join(home.folder, 'standin', 'opened.log'), 'utf8')).toContain(setup);
		}
	});

	test('next start asks nothing, using what was chosen', async () => {
		const run = home.run(['--console']);
		expect(await run.ended()).toBe(0);
		expect(run.output).not.toContain('Which AI would you like to use?');
		expect(run.output).not.toContain('(yes or no)');
		expect(run.output).toContain('Not yet published is not available yet, so carrying on without it.');
		expect(run.output).toContain(`Office Assistant is ready at http://localhost:${home.ports.assistant}`);
		expect(home.started()).not.toContain('standin/first-ai:1');
	});

	test('set up again shows every choice, marking the current one', async ({ page }) => {
		const run = home.run();
		await page.goto(await run.setupPage());
		await page.getByRole('button', { name: 'Set up again' }).click();

		await expect(page.locator('#question-text')).toHaveText('Which AI would you like to use?', STARTING);
		await expect(page.locator('#choices button .badge')).toHaveText(['Currently selected']);
		await expect(page.locator('#choices button', { hasText: 'Second AI' }).locator('.badge')).toBeVisible();
		await page.screenshot({ path: process.env.LOOK_SELECTED ?? test.info().outputPath('selected.png') });
		// Only the current one is green, as no AI is favoured
		await expect(page.locator('#choices button.selected .name')).toHaveText(['Second AI']);
		await expect(page.locator('#choices button', { hasText: 'Second AI' })).toHaveCSS('background-color', 'rgb(30, 122, 60)');
		await expect(page.locator('#choices button', { hasText: 'First AI' })).toHaveCSS('background-color', 'rgb(31, 95, 191)');
		await page.locator('#choices button', { hasText: 'First AI' }).click();

		// What is installed comes first, whatever its order in the configuration
		await expect(page.locator('#question-text')).toHaveText('A stand in xpra', STARTING);
		await expect(page.locator('#choices button .name')).toHaveText(['Stand in xpra', 'Another stand in xpra']);
		await expect(page.locator('#choices button').first()).toHaveClass('installed');
		await expect(page.locator('#choices button').last()).not.toHaveClass('installed');
		// Said on the button too, not only by its colour
		await expect(page.locator('#choices button .badge')).toHaveText(['Already installed']);
		await page.locator('#choices button', { hasText: 'Already installed' }).click();

		await page.waitForURL(`http://localhost:${home.ports.assistant}/**`, { timeout: 120_000 });
		expect(await run.ended(BROWSER_ENDS)).toBe(0);
		expect(home.started().at(-1)).toBe('standin/first-ai:1');
	});
});

test.describe('changing a setting of the computer first', () => {

	let home: Home | undefined;

	test.afterEach(() => home?.remove());

	// The published guide, for each make. Restart is never pressed, as it would restart this computer
	for (const { said, make, setting } of [
		{ said: 'HP\nGenuineIntel', make: 'On an HP computer', setting: 'Virtualization Technology (VTx)' },
		{ said: 'System manufacturer\nAuthenticAMD', make: 'On your computer', setting: 'SVM Mode' }
	]) {
		test(`${make.toLowerCase()} the person is shown how`, async ({ page }) => {
			const published = JSON.parse(readFileSync(join(here, '..', '..', 'site', 'configuration.json'), 'utf8'));
			const guide = published.tools.flatMap((group: any) => group.options)
				.flatMap((option: any) => option.install?.['windows-x64'] ?? []).find((step: any) => step.guides).guides['2'];
			home = new Home(await ports(), undefined, {
				run: ['node', '-e', 'process.exit(2)'],
				guides: { 2: { ...guide, computer: ['node', '-e', `console.log(${JSON.stringify(said).replaceAll('"', "'")})`] } }
			});
			const run = home.run();
			await page.goto(await run.setupPage());
			await page.getByRole('button', { name: 'I agree' }).click(STARTING);
			await page.locator('#choices button', { hasText: 'Second AI' }).click(STARTING);
			await page.getByRole('button', { name: 'Yes', exact: true }).click(STARTING);

			await expect(page.locator('#question-text')).toHaveText(guide.title, STARTING);
			await onlyTheQuestion(page);
			await expect(page.locator('#guide-text')).toContainText('Take a photo of this page');
			await expect(page.locator('#guide-make')).toHaveText(make);
			await expect(page.locator('#guide-steps')).toContainText(setting);
			await expect(page.locator('#guide-link')).toHaveAttribute('href', /^https:/);
			await expect(page.locator('#guide-notice')).toBeHidden();
			await expect(page.getByRole('button', { name: 'Restart and open the settings' })).toBeVisible();
			await page.screenshot({ path: test.info().outputPath('guide.png'), fullPage: true });
			await page.getByRole('button', { name: 'Not now' }).click();
			await expect(page.locator('#activity')).toContainText('Change the setting when you are ready.');
			await page.close();
			expect(await run.ended(BROWSER_ENDS)).toBe(2);
			expect(existsSync(join(home.folder, 'bin', 'engine.mjs'))).toBe(false);
		});
	}
});

test.describe('when a step fails', () => {

	let home: Home | undefined;

	test.afterEach(() => home?.remove());

	test('the AI chosen helps, in its own chat, with the message copied', async ({ page, context }) => {
		await context.grantPermissions(['clipboard-read', 'clipboard-write']);
		await context.route('https://chat.example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<h1>Chat</h1>' }));
		home = new Home(await ports(), undefined, {
			run: ['node', '-e', 'process.exit(5)'], problems: { 5: 'The stand in engine is there, but does not start.' }
		});
		const run = home.run();
		await page.goto(await run.setupPage());
		await page.getByRole('button', { name: 'I agree' }).click(STARTING);
		await page.locator('#choices button', { hasText: 'Second AI' }).click(STARTING);
		await page.getByRole('button', { name: 'Yes', exact: true }).click(STARTING);

		await expect(page.locator('#failed-detail')).toHaveText('The stand in engine is there, but does not start.', STARTING);
		await page.screenshot({ path: test.info().outputPath('failed.png'), fullPage: true });
		const opening = context.waitForEvent('page');
		await page.getByRole('button', { name: 'Get help from Second AI' }).click();
		const chat = await opening;
		// Nothing of the message is in the address, as only the person sends it
		await expect(chat).toHaveURL('https://chat.example.com/new');
		await page.bringToFront();
		const copied = await page.evaluate(() => navigator.clipboard.readText());
		expect(copied).toContain('The stand in engine is there, but does not start.');
		expect(copied).not.toContain(home.folder);
		await expect(page.locator('#copied')).toContainText('The message is copied.');

		// Elsewhere the program also opens this computer's own browser, which keeps
		// the page, so the program rightly stays for it
		if (process.platform === 'linux') {
			await page.close();
			expect(await run.ended(BROWSER_ENDS)).toBe(1);
		} else {
			run.child.kill();
			await run.exit;
		}
	});
});

test.describe('setting up in the console', () => {

	let home: Home | undefined;

	test.afterEach(() => home?.remove());

	test('nothing is done without the person agreeing to the terms', async () => {
		home = new Home(await ports());
		const run = home.run(['--console'], 'no\n');
		expect(await run.ended()).toBe(2);
		expect(run.output).toContain('Stand in terms for the setup test.');
		expect(run.output).toContain('The full terms are at https://example.com/terms');
		expect(run.output).toContain("You did not agree to Office Assistant's terms.");
		expect(existsSync(join(home.folder, 'officefloor', 'user'))).toBe(false);
		expect(home.engineCommands()).toEqual([]);
	});

	test('nothing is installed without the person approving it', async () => {
		home = new Home(await ports());
		const run = home.run(['--console'], 'yes\n2\nno\n');
		expect(await run.ended()).toBe(2);
		expect(run.output).toContain('Install Stand in engine now?');
		expect(run.output).toContain('Office Assistant was not set up');
		expect(run.output).toContain('Stand in engine was not installed.');
		expect(existsSync(join(home.folder, 'bin', 'engine.mjs'))).toBe(false);
		expect(home.started()).toEqual([]);
	});

	test('a failed step gives a message for the AI, without personal details', async () => {
		home = new Home(await ports(), '0'.repeat(64));
		const run = home.run(['--console'], 'yes\n1\nyes\n');
		expect(await run.ended()).toBe(1);
		expect(run.output).toContain('Something went wrong while trying to install Stand in engine.');
		expect(run.output).toContain('Paste the message below into your AI');
		expect(run.output).toContain('its SHA 256 differs');
		expect(run.output).toContain('The stand in engine needs Node on the PATH.');
		expect(run.output).not.toContain(home.folder);
		expect(existsSync(join(home.folder, 'bin', 'engine.mjs'))).toBe(false);
	});
});
