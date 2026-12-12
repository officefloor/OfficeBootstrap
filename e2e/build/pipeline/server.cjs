// Stands in for CodePipeline, for going live in the build test, as AWS
// Emulator can not run the release pipeline: its CodeBuild runs no image.
// Everything else is AWS Emulator's: the operations stack, CodeCommit, the
// deploy project, and the application's stacks.
//
// run.sh runs it in a container of the release pipeline's own build image,
// sharing the network of OfficeAssistant's container, so it reaches AWS
// Emulator inside it on 127.0.0.1, with its keys and certificate from the
// person's folder, and OfficeAssistant reaches it on 127.0.0.1:17881, as
// OFFICEASSISTANT_PIPELINE_ENDPOINT tells it.
//
// It answers CodePipeline's calls OfficeBuild makes to follow a run, in CBOR,
// as AWS's Java SDK sends them, or in JSON, as AWS's command line does. As the
// pipeline's trigger would, it starts a run when main moves in CodeCommit,
// which it checks each time it is asked for the runs, and when asked to start
// one. A run takes main from CodeCommit, as the Source action does, then runs
// the deploy project's own buildspec, with its environment, as read from AWS
// Emulator's CodeBuild. Maven is pointed at AWS Emulator with MAVEN_ARGS, so
// the commands are run as written. Check version passes at once, as this is
// the image of the version.
//
// The test asks it, with POST /control/fail-next, to fail the next run's
// deploy, as a deploy failing in AWS would, so the AI looks into why.
//
// Usage: node server.cjs
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');

const PORT = 17881;
const EMULATOR_PORT = Number(process.env.EMULATOR_PORT || '9397');
const EMULATOR = path.join(process.env.HOME, '.aws', 'emulator', String(EMULATOR_PORT));
const WORK = '/tmp/pipeline';

/** Runs whose deploy is failed, as the test asked. */
let failing = 0;

/** The emulator's keys, read when first needed, as it writes them once started. */
function keys() {
	const ini = fs.readFileSync(path.join(EMULATOR, 'emulator_credentials'), 'utf8');
	const value = (name) => (ini.match(new RegExp(`^\\s*${name}\\s*=\\s*(.+)$`, 'm')) || [])[1].trim();
	return { accessKeyId: value('aws_access_key_id'), secretAccessKey: value('aws_secret_access_key') };
}

function ca() {
	return path.join(EMULATOR, 'ca.pem');
}

function hmac(key, value) {
	return crypto.createHmac('sha256', key).update(value, 'utf8').digest();
}

function sha256(value) {
	return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function signingKey(secret, date, region, service) {
	return hmac(hmac(hmac(hmac(`AWS4${secret}`, date), region), service), 'aws4_request');
}

/** Calls one of AWS Emulator's JSON services, signed with its keys. */
function call(service, target, region, body) {
	const { accessKeyId, secretAccessKey } = keys();
	const content = JSON.stringify(body);
	const time = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const date = time.slice(0, 8);
	const host = `127.0.0.1:${EMULATOR_PORT}`;
	const headers = { 'content-type': 'application/x-amz-json-1.1', host, 'x-amz-date': time, 'x-amz-target': target };
	const names = Object.keys(headers).sort();
	const canonical = ['POST', '/', '', ...names.map((name) => `${name}:${headers[name]}`), '', names.join(';'),
		sha256(content)].join('\n');
	const scope = `${date}/${region}/${service}/aws4_request`;
	const signature = hmac(signingKey(secretAccessKey, date, region, service),
		['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).toString('hex');
	headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, `
		+ `Signature=${signature}`;
	return new Promise((resolve, reject) => {
		const request = https.request({ host: '127.0.0.1', port: EMULATOR_PORT, method: 'POST', path: '/', headers,
			ca: fs.readFileSync(ca()) }, (response) => {
			const chunks = [];
			response.on('data', (chunk) => chunks.push(chunk));
			response.on('end', () => {
				const text = Buffer.concat(chunks).toString('utf8');
				if (response.statusCode !== 200) {
					reject(new Error(`${target} answered ${response.statusCode}: ${text}`));
				} else {
					resolve(text ? JSON.parse(text) : {});
				}
			});
		});
		request.on('error', reject);
		request.end(content);
	});
}

/** The password Git signs in to CodeCommit with, as OfficeBuild's CodePush makes it. */
function gitPassword(repository, region, secretAccessKey) {
	const url = new URL(repository);
	const time = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const date = time.slice(0, 8);
	const canonical = `GIT\n${url.pathname}\n\nhost:${url.host}\n\nhost\n`;
	const scope = `${date}/${region}/codecommit/aws4_request`;
	const signature = hmac(signingKey(secretAccessKey, date, region, 'codecommit'),
		['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).toString('hex');
	return `${time}Z${signature}`;
}

/** Runs Git with CodeCommit, signed in. */
function git(folder, repository, region, ...args) {
	const { accessKeyId, secretAccessKey } = keys();
	return execFileSync('git', ['-c', 'credential.helper=', '-c',
		'credential.helper=!f() { test "$1" = get && echo username="$GIT_USERNAME" && echo password="$GIT_PASSWORD"; }; f',
		'-c', `http.sslCAInfo=${ca()}`, ...args], {
		cwd: folder,
		env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_USERNAME: accessKeyId,
			GIT_PASSWORD: gitPassword(repository, region, secretAccessKey) },
		encoding: 'utf8'
	});
}

// Each pipeline, by its name, which is the application's name
const pipelines = new Map();

function pipeline(name, region) {
	if (!pipelines.has(name)) {
		pipelines.set(name, { name, region, runs: [], queue: [], running: false, triggered: null, repository: null });
	}
	return pipelines.get(name);
}

/** Where main is in CodeCommit, or null if nothing is kept yet. */
async function head(state) {
	if (!state.repository) {
		// Kept, as a pipeline's source must be there, then reached on the emulator, which serves Git itself
		await call('codecommit', 'CodeCommit_20150413.GetRepository', state.region, { repositoryName: state.name });
		state.repository = `https://127.0.0.1:${EMULATOR_PORT}/v1/repos/${state.name}`;
	}
	fs.mkdirSync(WORK, { recursive: true });
	const line = git(WORK, state.repository, state.region, 'ls-remote', '--heads', state.repository, 'refs/heads/main');
	return line.trim() ? line.trim().split(/\s+/)[0] : null;
}

/** Starts a run of main as it is in CodeCommit. */
function start(state, commit) {
	const run = {
		id: crypto.randomUUID(), commit, status: 'InProgress', started: Date.now() / 1000,
		actions: [{ stage: 'Source', name: 'Source', status: 'Succeeded' }]
	};
	state.runs.unshift(run);
	state.queue.push(run);
	console.log(`Run ${run.id} of ${state.name} queued, for ${commit}`);
	if (!state.running) {
		next(state);
	}
	return run;
}

/** Runs the queued runs one at a time, as the pipeline's QUEUED mode does. */
async function next(state) {
	const run = state.queue.shift();
	if (!run) {
		state.running = false;
		return;
	}
	state.running = true;
	try {
		// Check version: this is the image of the version
		run.actions.push({ stage: 'CheckVersion', name: 'CheckVersion', status: 'InProgress' });
		run.actions[run.actions.length - 1].status = 'Succeeded';

		// Deploy, as the deploy project says, from main as kept
		const deploy = { stage: 'Deploy', name: 'Deploy', status: 'InProgress', build: `${state.name}-deploy:${run.id}` };
		run.actions.push(deploy);
		const source = path.join(WORK, state.name);
		fs.rmSync(source, { recursive: true, force: true });
		fs.mkdirSync(source, { recursive: true });
		execFileSync('git', ['init', '--quiet'], { cwd: source });
		git(source, state.repository, state.region, 'fetch', '--quiet', state.repository, 'refs/heads/main');
		execFileSync('git', ['checkout', '--quiet', '--detach', run.commit], { cwd: source });
		const projects = await call('codebuild', 'CodeBuild_20161006.BatchGetProjects', state.region,
			{ names: [`${state.name}-deploy`] });
		const project = projects.projects[0];
		const env = { ...process.env, MAVEN_ARGS: `-Dofficebuild.emulatorPort=${EMULATOR_PORT}` };
		for (const variable of project.environment.environmentVariables || []) {
			env[variable.name] = variable.value;
		}
		console.log(`Run ${run.id} deploys ${run.commit} in ${project.environment.image}`);
		let passed = true;
		if (failing > 0) {
			failing--;
			console.log(`Run ${run.id} fails its deploy, as the test asked`);
			passed = false;
		}
		for (const command of passed ? commands(project.source.buildspec) : []) {
			console.log(`Running command ${command}`);
			if (await shell(command, source, env) !== 0) {
				passed = false;
				break;
			}
		}
		deploy.status = passed ? 'Succeeded' : 'Failed';
		run.status = passed ? 'Succeeded' : 'Failed';
	} catch (error) {
		console.log(`Run ${run.id} failed: ${error.message}`);
		run.actions.filter((action) => action.status === 'InProgress').forEach((action) => action.status = 'Failed');
		run.status = 'Failed';
	}
	run.updated = Date.now() / 1000;
	console.log(`Run ${run.id} ${run.status}`);
	next(state);
}

/** The commands of a buildspec's build phase, as the deploy project's is written. */
function commands(buildspec) {
	const lines = buildspec.split('\n');
	const at = lines.findIndex((line) => line.trim() === 'commands:');
	const found = [];
	for (const line of lines.slice(at + 1)) {
		const match = line.match(/^\s*-\s+(.*)$/);
		if (!match) {
			break;
		}
		found.push(match[1]);
	}
	return found;
}

function shell(command, cwd, env) {
	return new Promise((resolve) => {
		const child = spawn('sh', ['-c', command], { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] });
		child.on('close', (code) => resolve(code));
	});
}

/** Starts a run when main moved, as the trigger on the branch does. */
async function trigger(state) {
	const commit = await head(state);
	if (commit && (commit !== state.triggered)) {
		state.triggered = commit;
		start(state, commit);
	}
}

/** A time, sent as seconds since 1970, tagged as a time in CBOR. */
class Time {
	constructor(seconds) {
		this.seconds = seconds;
	}
}

/** Writes a value as CBOR, as Smithy's RPC v2 CBOR protocol has it. */
function cbor(value) {
	const chunks = [];
	const head = (major, length) => {
		if (length < 24) {
			chunks.push(Buffer.from([(major << 5) | length]));
		} else if (length < 0x100) {
			chunks.push(Buffer.from([(major << 5) | 24, length]));
		} else if (length < 0x10000) {
			const buffer = Buffer.alloc(3);
			buffer[0] = (major << 5) | 25;
			buffer.writeUInt16BE(length, 1);
			chunks.push(buffer);
		} else if (length < 0x100000000) {
			const buffer = Buffer.alloc(5);
			buffer[0] = (major << 5) | 26;
			buffer.writeUInt32BE(length, 1);
			chunks.push(buffer);
		} else {
			const buffer = Buffer.alloc(9);
			buffer[0] = (major << 5) | 27;
			buffer.writeBigUInt64BE(BigInt(length), 1);
			chunks.push(buffer);
		}
	};
	const write = (item) => {
		if (item === null || item === undefined) {
			chunks.push(Buffer.from([0xf6]));
		} else if (item === true || item === false) {
			chunks.push(Buffer.from([item ? 0xf5 : 0xf4]));
		} else if (item instanceof Time) {
			chunks.push(Buffer.from([0xc1])); // tag 1, a time
			write(item.seconds);
		} else if (typeof item === 'number' && Number.isInteger(item)) {
			if (item >= 0) {
				head(0, item);
			} else {
				head(1, -1 - item);
			}
		} else if (typeof item === 'number') {
			const buffer = Buffer.alloc(9);
			buffer[0] = 0xfb;
			buffer.writeDoubleBE(item, 1);
			chunks.push(buffer);
		} else if (typeof item === 'string') {
			const text = Buffer.from(item, 'utf8');
			head(3, text.length);
			chunks.push(text);
		} else if (Array.isArray(item)) {
			head(4, item.length);
			item.forEach(write);
		} else {
			const entries = Object.entries(item).filter(([, entry]) => entry !== undefined);
			head(5, entries.length);
			for (const [key, entry] of entries) {
				write(key);
				write(entry);
			}
		}
	};
	write(value);
	return Buffer.concat(chunks);
}

/** Reads a value from CBOR, including the lengths left open that the SDK may send. */
function uncbor(buffer) {
	let at = 0;
	const length = (info) => {
		if (info < 24) {
			return info;
		}
		const size = { 24: 1, 25: 2, 26: 4, 27: 8 }[info];
		if (!size) {
			return -1; // left open, ended by 0xff
		}
		const value = size === 8 ? Number(buffer.readBigUInt64BE(at)) : buffer.readUIntBE(at, size);
		at += size;
		return value;
	};
	const read = () => {
		const first = buffer[at++];
		const major = first >> 5;
		const info = first & 0x1f;
		if (major === 7) {
			if (info === 20 || info === 21) {
				return info === 21;
			} else if (info === 22 || info === 23) {
				return null;
			} else if (info === 25) {
				const half = buffer.readUInt16BE(at);
				at += 2;
				const exponent = (half >> 10) & 0x1f;
				const fraction = half & 0x3ff;
				const magnitude = exponent === 0 ? fraction * 2 ** -24 : (fraction + 1024) * 2 ** (exponent - 25);
				return (half & 0x8000) ? -magnitude : magnitude;
			} else if (info === 26) {
				at += 4;
				return buffer.readFloatBE(at - 4);
			} else if (info === 27) {
				at += 8;
				return buffer.readDoubleBE(at - 8);
			}
			throw new Error(`CBOR simple value ${info} not read`);
		}
		const size = length(info);
		switch (major) {
		case 0:
			return size;
		case 1:
			return -1 - size;
		case 2:
		case 3: {
			let bytes;
			if (size < 0) {
				const parts = [];
				while (buffer[at] !== 0xff) {
					parts.push(Buffer.from(read(), 'utf8'));
				}
				at++;
				bytes = Buffer.concat(parts);
			} else {
				bytes = buffer.subarray(at, at + size);
				at += size;
			}
			return major === 3 ? bytes.toString('utf8') : bytes;
		}
		case 4: {
			const items = [];
			while (size < 0 ? buffer[at] !== 0xff : items.length < size) {
				items.push(read());
			}
			if (size < 0) {
				at++;
			}
			return items;
		}
		case 5: {
			const map = {};
			let count = 0;
			while (size < 0 ? buffer[at] !== 0xff : count < size) {
				const key = read();
				map[key] = read();
				count++;
			}
			if (size < 0) {
				at++;
			}
			return map;
		}
		default:
			return read(); // a tag, such as a time, read as its value
		}
	};
	return buffer.length === 0 ? {} : read();
}

function summary(run) {
	return {
		pipelineExecutionId: run.id, status: run.status, startTime: new Time(run.started),
		lastUpdateTime: new Time(run.updated || run.started),
		sourceRevisions: [{ actionName: 'Source', revisionId: run.commit }]
	};
}

// The calls OfficeBuild makes, by X-Amz-Target
const handlers = {
	async ListPipelineExecutions(body, region) {
		const state = pipeline(body.pipelineName, region);
		await trigger(state);
		return { pipelineExecutionSummaries: state.runs.map(summary) };
	},
	async StartPipelineExecution(body, region) {
		const state = pipeline(body.name, region);
		const commit = await head(state);
		state.triggered = commit;
		return { pipelineExecutionId: start(state, commit).id };
	},
	async ListActionExecutions(body, region) {
		const state = pipeline(body.pipelineName, region);
		const run = state.runs.find((candidate) => candidate.id === (body.filter || {}).pipelineExecutionId);
		return {
			actionExecutionDetails: (run ? run.actions : []).slice().reverse().map((action) => ({
				pipelineExecutionId: run.id, actionExecutionId: `${run.id}-${action.name}`, stageName: action.stage,
				actionName: action.name, status: action.status,
				output: action.build ? { executionResult: { externalExecutionId: action.build } } : undefined
			}))
		};
	}
};

http.createServer((request, response) => {
	const chunks = [];
	request.on('data', (chunk) => chunks.push(chunk));
	request.on('end', async () => {
		if (request.method === 'POST' && request.url === '/control/fail-next') {
			failing++;
			response.writeHead(204);
			response.end();
			return;
		}
		// CBOR names the call in the path, JSON in X-Amz-Target
		const isCbor = String(request.headers['smithy-protocol'] || '') === 'rpc-v2-cbor';
		const target = isCbor ? request.url.split('/').pop()
			: String(request.headers['x-amz-target'] || '').split('.').pop();
		// The Region it was asked in, from the signature's scope
		const region = (String(request.headers.authorization || '').match(/Credential=[^/]+\/\d+\/([^/]+)\//) || [])[1]
			|| 'us-east-1';
		const send = (status, value) => {
			if (isCbor) {
				response.writeHead(status, { 'Content-Type': 'application/cbor', 'smithy-protocol': 'rpc-v2-cbor' });
				response.end(cbor(value));
			} else {
				response.writeHead(status, { 'Content-Type': 'application/x-amz-json-1.1' });
				response.end(JSON.stringify(value, (key, item) => (item instanceof Time) ? item.seconds : item));
			}
		};
		if (!Object.hasOwn(handlers, target)) {
			console.log(`Not stood in for: ${target}`);
			send(400, { __type: 'ValidationException', message: `Not stood in for: ${target}` });
			return;
		}
		try {
			const body = Buffer.concat(chunks);
			send(200, await handlers[target](isCbor ? uncbor(body) : JSON.parse(body.toString('utf8') || '{}'), region));
		} catch (error) {
			console.log(`${target} failed: ${error.message}`);
			send(400, { __type: 'PipelineNotFoundException', message: error.message });
		}
	});
}).listen(PORT, '127.0.0.1', () => console.log(`Standing in for CodePipeline on 127.0.0.1:${PORT}`));
