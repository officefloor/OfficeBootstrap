// Which of the statuses that reach the person the tests showed. OfficeAssistant's
// page gives every such status its words in WORDS, in web/src/failures.ts. Each
// page the tests and the steps open reports the words it shows, into the run's
// folder, so a full run can check every status was shown at least once. See
// "The coverage of the statuses" in e2e/README.md.

import { test, type Page } from '@playwright/test';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** A status, by where it is from and its key, such as <code>paused.free_account_plan</code>. */
export type Status = { status: string; words: string };

/** Where OfficeAssistant's page keeps its words. */
export function wordsSource(): string {
	return process.env.E2E_WORDS ?? join(homedir(), 'OfficeAssistant', 'web', 'src', 'failures.ts');
}

let loaded: Promise<Status[]> | null = null;

/** Every status that reaches the person, with its words. */
export function statuses(): Promise<Status[]> {
	loaded ??= import(pathToFileURL(wordsSource()).href).then((module: { WORDS: Record<string, Record<string, string>> }) =>
		Object.entries(module.WORDS).flatMap(([from, words]) =>
			Object.entries(words).map(([key, said]) => ({ status: `${from}.${key}`, words: said }))));
	return loaded;
}

/** The words the page shows for a status, such as <code>release.tests/no_tests</code>. */
export async function wordsOf(status: string): Promise<string> {
	const found = (await statuses()).find((each) => each.status === status);
	if (!found) {
		throw new Error(`No status ${status} in ${wordsSource()}`);
	}
	return found.words;
}

/** Where the statuses shown in this run are kept, one line for each. */
function shownFile(): string | null {
	return process.env.E2E_TMP ? join(process.env.E2E_TMP, 'statuses-shown.jsonl') : null;
}

/**
 * Reports each status the page shows, by its words, as it shows them. A status
 * whose words are shown is counted once for each page, however often shown.
 *
 * @param page Page of OfficeAssistant.
 * @param by   What showed it, such as the test's title.
 */
export async function watchStatuses(page: Page, by: string) {
	const file = shownFile();
	if (!file) {
		return;
	}
	const known = await statuses();
	await page.exposeBinding('__officeassistantShown', (_source, shown: string[]) => {
		for (const status of shown) {
			appendFileSync(file, JSON.stringify({ status, by }) + '\n');
		}
	});
	await page.addInitScript((all: Status[]) => {
		const seen = new Set<string>();
		const report = (window as unknown as { __officeassistantShown: (shown: string[]) => Promise<void> })
			.__officeassistantShown;
		const look = () => {
			const text = document.body?.innerText ?? '';
			const shown = all.filter((each) => !seen.has(each.status) && text.includes(each.words)).map((each) => each.status);
			if (shown.length > 0) {
				shown.forEach((status) => seen.add(status));
				void report(shown);
			}
		};
		// On every change, as words shown only a moment, such as one replaced by
		// the next at once, are still shown, and now and then as well
		let looking = false;
		const soon = () => {
			if (!looking) {
				looking = true;
				queueMicrotask(() => {
					looking = false;
					look();
				});
			}
		};
		const watch = () => new MutationObserver(soon)
			.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
		if (document.documentElement) {
			watch();
		} else {
			document.addEventListener('DOMContentLoaded', watch);
		}
		window.setInterval(look, 250);
	}, known);
}

/** The statuses shown in this run, with what showed each first. */
export function shown(): Map<string, string> {
	const file = shownFile();
	const found = new Map<string, string>();
	if (file && existsSync(file)) {
		for (const line of readFileSync(file, 'utf8').split('\n').filter((each) => each.length > 0)) {
			const { status, by } = JSON.parse(line) as { status: string; by: string };
			if (!found.has(status)) {
				found.set(status, by);
			}
		}
	}
	return found;
}

/** What shows the statuses of the test running, as its title. */
export function runningTest(): string {
	return test.info().titlePath.slice(1).join(' › ');
}
