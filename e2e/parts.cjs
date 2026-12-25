// The parts the build test is split into on GitHub, in parts.json, as GitHub
// stops any job at six hours, and a whole run takes longer. Each part reaches
// its own stages, so they run at the same time, each on its own runner. On a
// person's computer the whole run is one, as its containers' names are fixed.
//
//   node e2e/parts.cjs matrix   The parts, as GitHub's matrix takes them
//   node e2e/parts.cjs args 3   What run.sh is given for a part, a line for each
//   node e2e/parts.cjs check    Fails unless every test is in one part, and only one

const { execFileSync } = require('node:child_process');
const parts = require('./parts.json');

// The check of the statuses needs every part, so runs after them all
const AFTER = '99-coverage.spec.ts';

function filters(part) {
	return [...(part.only ? ['--grep', part.only] : []), ...(part.without ? ['--grep-invert', part.without] : [])];
}

function list(args) {
	const listed = execFileSync('pnpm', ['exec', 'playwright', 'test', '--project=build', '--list', '--reporter=json', ...args],
		{ cwd: __dirname, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
	const found = [];
	const walk = (suite, titles) => {
		for (const spec of suite.specs ?? []) {
			found.push([spec.file, ...titles, spec.title].join(' › '));
		}
		for (const inner of suite.suites ?? []) {
			walk(inner, [...titles, inner.title]);
		}
	};
	JSON.parse(listed).suites.forEach((suite) => walk(suite, []));
	return found;
}

const [action, given] = process.argv.slice(2);
if (action === 'matrix') {
	console.log(JSON.stringify(parts.map(({ part, name }) => ({ part, name }))));
} else if (action === 'args') {
	const part = parts.find((each) => String(each.part) === given);
	if (!part) {
		console.error(`No part ${given}. There are parts 1 to ${parts.length}`);
		process.exit(1);
	}
	console.log([...part.stages.flatMap((stage) => ['--stage', stage]), ...filters(part)].join('\n'));
} else if (action === 'check') {
	const all = list([]).filter((test) => !test.includes(AFTER));
	const times = new Map(all.map((test) => [test, []]));
	for (const part of parts) {
		const files = part.stages.map((stage) => `[0-9]{2}-${stage}\\.spec\\.ts`);
		const tests = list([...files, ...filters(part)]);
		console.log(`Part ${part.part}, ${part.name}: ${tests.length} tests`);
		tests.forEach((test) => times.get(test)?.push(part.part));
	}
	const wrong = [...times].filter(([, run]) => run.length !== 1);
	wrong.forEach(([test, run]) => console.error(`In ${run.length ? `parts ${run.join(' and ')}` : 'no part'}: ${test}`));
	if (all.length === 0 || wrong.length > 0) {
		console.error('Each test must be in one part, and only one. Change e2e/parts.json');
		process.exit(1);
	}
	console.log(`Every one of the ${all.length} tests is in one part`);
} else {
	console.error('Give matrix, args or check');
	process.exit(1);
}
