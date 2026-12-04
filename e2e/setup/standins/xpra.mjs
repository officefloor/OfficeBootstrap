// A stand in for xpra, recording each window it is asked to show in xpra.log.

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const state = join(dirname(fileURLToPath(import.meta.url)), '..', 'standin');
mkdirSync(state, { recursive: true });

const args = process.argv.slice(2);
appendFileSync(join(state, 'xpra.log'), JSON.stringify(args) + '\n');
if (args[0] === '--version') {
	console.log('xpra v7.0-standin');
}
