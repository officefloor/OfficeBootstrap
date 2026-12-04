// A stand in installer, run by the configuration's install steps.
//
//   node install.mjs <downloaded file> <folder to install into>
//
// Confirms the download arrived, then installs the stand in engine.

import { appendFileSync, copyFileSync, chmodSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [download, folder] = process.argv.slice(2);

if (!readFileSync(download, 'utf8').includes('Apache License')) {
	process.stderr.write('The download is not what was expected: ' + download + '\n');
	process.exit(1);
}

mkdirSync(folder, { recursive: true });
for (const file of ['engine.mjs', 'engine', 'engine.cmd', 'container.mjs']) {
	copyFileSync(join(here, file), join(folder, file));
}
chmodSync(join(folder, 'engine'), 0o755);

const state = join(folder, '..', 'standin');
mkdirSync(state, { recursive: true });
appendFileSync(join(state, 'install.log'), JSON.stringify({ download }) + '\n');
console.log('Installed the stand in engine');
