// The coverage of the statuses: every status that reaches the person, as
// OfficeAssistant's page gives its words, was shown by at least one test in this
// run. Run only after every stage, as run.sh does with no stage named. A status
// not yet tested is listed in coverage-pending.json, with why, so the list of
// what is left is kept true: a status shown must be taken off it. A status the
// page never lets happen, by waiting or hiding a button, is listed as guarded,
// naming the test proving it, and must never be shown.

import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shown, statuses, wordsSource } from './coverage';
import { here } from './support';

/** The statuses not yet tested, each with why. */
const LISTED = JSON.parse(readFileSync(join(here, 'coverage-pending.json'), 'utf8'));
const PENDING: Record<string, string> = LISTED.pending;

/** The statuses the page never lets happen, each with the test proving it. */
const GUARDED: Record<string, string> = LISTED.guarded;

test('shows every status that reaches the person in at least one test', async () => {
	test.skip(!process.env.E2E_COVERAGE, 'Only after every stage, as run.sh runs it with no stage named');
	const all = await statuses();
	expect(all.length, `The statuses from ${wordsSource()}`).toBeGreaterThan(0);
	const found = shown();
	const known = new Set(all.map((each) => each.status));

	const untested = all.filter((each) => !found.has(each.status) && !(each.status in PENDING) && !(each.status in GUARDED))
		.map((each) => `  ${each.status}: ${each.words}`);
	const tested = Object.keys(PENDING).filter((status) => found.has(status))
		.map((status) => `  ${status}, shown by ${found.get(status)}`);
	const unguarded = Object.keys(GUARDED).filter((status) => found.has(status))
		.map((status) => `  ${status}, shown by ${found.get(status)}`);
	const gone = [...Object.keys(PENDING), ...Object.keys(GUARDED)].filter((status) => !known.has(status))
		.map((status) => `  ${status}`);
	console.log(`Statuses shown: ${all.filter((each) => found.has(each.status)).length} of ${all.length}, `
		+ `${Object.keys(PENDING).length} pending, ${Object.keys(GUARDED).length} guarded by the page`);

	expect(untested, 'Shown by no test, so test each, or list it in coverage-pending.json with why').toEqual([]);
	expect(tested, 'Shown now, so take each off coverage-pending.json').toEqual([]);
	expect(unguarded, 'Guarded by the page, yet shown, so the page let it happen').toEqual([]);
	expect(gone, 'No longer a status, so take each off coverage-pending.json').toEqual([]);
});
