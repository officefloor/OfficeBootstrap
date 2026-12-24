// End to end tests, driven by Playwright.
//
//   setup  The native program follows a configuration on this system, with stand
//          ins for Docker and xpra. Runs on Linux, Windows and Mac.
//   build  The whole solution: OfficeAssistant and the mock AI started by the
//          native program, building an application through OfficeAssistant's
//          page. Needs Docker, so runs on Linux. Started by run.sh.
//   verify An AI image meets OfficeAssistant's AI interface, called directly
//          with a stand in OfficeBuild. Run by hand with verify.sh.

import { defineConfig } from '@playwright/test';

export default defineConfig({
	// One at a time, as each run of the program is a whole setup
	workers: 1,
	forbidOnly: !!process.env.CI,
	reporter: [['list'], ['html', { open: 'never' }]],
	use: {
		trace: 'retain-on-failure',
		screenshot: 'only-on-failure',
		video: 'retain-on-failure'
	},
	projects: [
		{
			name: 'setup',
			testDir: './setup',
			timeout: 300_000
		},
		{
			name: 'build',
			testDir: './build',
			// One file for each stage, numbered in the order of the tree in build/stages.ts
			testMatch: /\/\d{2}-[a-z-]+\.spec\.ts$/,
			// Maven downloads what the application needs the first time
			timeout: 900_000,
			expect: { timeout: 30_000 },
			// A stand in microphone, so speaking can be tried
			use: {
				// An action waits at most this, failing fast on a box never shown or enabled
				actionTimeout: 300_000,
				permissions: ['microphone'],
				launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] }
			}
		},
		{
			// Run by hand with verify.sh, as a real AI needs a person to sign in
			name: 'verify',
			testDir: './verify',
			timeout: 600_000
		}
	]
});
