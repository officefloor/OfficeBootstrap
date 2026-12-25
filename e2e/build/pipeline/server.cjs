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
// pipeline has no trigger, a run starts only when asked, naming the release
// branch's commit, as OfficeAssistant does, or once the pipeline is made, as
// on AWS a pipeline just made runs by itself. A run takes that commit of the
// release branch from CodeCommit, as the Source action does, then runs
// the deploy project's own buildspec, with its environment, as read from AWS
// Emulator's CodeBuild. Maven is pointed at AWS Emulator with MAVEN_ARGS, so
// the commands are run as written. Check version passes at once, as this is
// the image of the version.
//
// The test asks it, with POST /control/fail-next, to fail the next run's
// deploy, as a deploy failing in AWS would, so the AI looks into why. With
// POST /control/fail-after-migrating-next, the next run's deploy migrates the
// database, then is stopped before it changes any stack, as a stack failing
// in AWS would, so the code that is live keeps running on what migrated. With
// POST /control/hold-release, given the change, it keeps a release branch in
// CodeCommit for that change, as another computer releasing it would, started
// by the person given, else Another, and
// given {"deploying":true} too, a run of it is shown under way, as that
// computer deploying it would, until POST /control/held-stopped. With
// POST /control/push-main, given the file and its content, main in
// CodeCommit moves on with that file changed, as another computer's release
// reaching main would. With POST /control/operations-version, given the
// version, the operations stack says it is that version, as another
// OfficeAssistant setting it up would. With
// POST /control/hold-next, the next run waits as a slow deploy would, which
// GET /control/held says, until POST /control/let-run, while
// GET /control/runs-read says how often the runs were read, so the test knows
// OfficeAssistant is following the run. With
// POST /control/delete-operations, the operations stack is deleted, as the
// person may in AWS, which leaves it part deleted, as in AWS, and with
// POST /control/delete-application, the application's own stack. With
// POST /control/restoring, given {"restoring":true}, a pipeline made again
// does not run by itself, while a stage is restored, until given false.
// POST /control/delete-repository it deletes the code's repository, as the
// person may in AWS. With POST /control/buy-domain, given the domain, it is
// bought through Route 53, so has its hosted zone, and with
// POST /control/name-servers, given the domain and its servers, the domain
// answers from them, as the person sets them where they bought it.
// GET /control/branches answers the branches kept, by
// name, with their commit. Each acts on the one pipeline asked about so far.
//
// AWS Emulator has no hosting, so once a run deploys, the release is served
// as deployed, with OfficeBuild's run goal given officebuild.served, as its
// hosting would serve it on AWS. It is deployed for that address, LIVE, a
// proxy on 127.0.0.1 in OfficeAssistant's network, so the web window reaches
// it there, and Chromium keeps the session's cookies, as it treats localhost
// as secure. The run succeeds once the release answers there.
//
// Usage: node server.cjs
const http = require('node:http');
const https = require('node:https');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const dns = require('./dns.cjs');

const PORT = 17881;

/** Where DNS is stood in for, as OFFICEASSISTANT_DNS_SERVER tells OfficeAssistant. */
const DNS_PORT = 17853;

const EMULATOR_PORT = Number(process.env.EMULATOR_PORT || '9397');
const EMULATOR = path.join(process.env.HOME, '.aws', 'emulator', String(EMULATOR_PORT));
const WORK = '/tmp/pipeline';

/** Where the live application is served, through the proxy, and where it is itself served. */
const LIVE_PORT = 18080;
const LIVE = `http://localhost:${LIVE_PORT}`;
const SERVED_PORT = 18443;

/** The release being served, as deployed, or null. */
let serving = null;

/** Runs whose deploy is failed, as the test asked. */
let failing = 0;

/** Runs whose deploy is failed after migrating, before the stacks, as the test asked. */
let failingAfterMigrating = 0;

// While a stage of the tests is restored, a pipeline made again does not run
// by itself, as the restore runs it on the commit it deploys
let restoring = false;

/** Whether the next run is held, and how a held run is let go. */
let holdingNext = false;

/** How often the runs were read, as OfficeAssistant does following a run. */
let runsRead = 0;
let letRun = null;

/** What the deploy says once the work before the stacks, such as migrating, is done. */
const BEFORE_STACKS = /^\[INFO\] Running \S+ before the stacks$/;
const STACKS = /^\[INFO\] (Uploading code of |Code of .* already uploaded|Updating |Creating )/;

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

/** Calls AWS Emulator, signed with its keys, answering the text it answers. */
function signed(service, region, { method = 'POST', path: asked = '/', type, target, content, name }) {
	const { accessKeyId, secretAccessKey } = keys();
	const time = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
	const date = time.slice(0, 8);
	const host = `127.0.0.1:${EMULATOR_PORT}`;
	const headers = { 'content-type': type, host, 'x-amz-date': time, ...(target ? { 'x-amz-target': target } : {}) };
	const names = Object.keys(headers).sort();
	const canonical = [method, asked, '', ...names.map((header) => `${header}:${headers[header]}`), '', names.join(';'),
		sha256(content)].join('\n');
	const scope = `${date}/${region}/${service}/aws4_request`;
	const signature = hmac(signingKey(secretAccessKey, date, region, service),
		['AWS4-HMAC-SHA256', time, scope, sha256(canonical)].join('\n')).toString('hex');
	headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${names.join(';')}, `
		+ `Signature=${signature}`;
	return new Promise((resolve, reject) => {
		const request = https.request({ host: '127.0.0.1', port: EMULATOR_PORT, method, path: asked, headers,
			ca: fs.readFileSync(ca()) }, (response) => {
			const chunks = [];
			response.on('data', (chunk) => chunks.push(chunk));
			response.on('end', () => {
				const text = Buffer.concat(chunks).toString('utf8');
				if (Math.floor(response.statusCode / 100) !== 2) {
					reject(new Error(`${name} answered ${response.statusCode}: ${text}`));
				} else {
					resolve(text);
				}
			});
		});
		request.on('error', reject);
		request.end(content);
	});
}

/** Calls one of AWS Emulator's JSON services. */
async function call(service, target, region, body) {
	const text = await signed(service, region,
		{ type: 'application/x-amz-json-1.1', target, content: JSON.stringify(body), name: target });
	return text ? JSON.parse(text) : {};
}

/** Calls one of AWS Emulator's query services, such as CloudFormation, answering its XML. */
function query(service, version, region, params) {
	return signed(service, region, { type: 'application/x-www-form-urlencoded',
		content: new URLSearchParams({ ...params, Version: version }).toString(), name: params.Action });
}

/**
 * Makes the hosted zone of a domain in Route 53, as AWS does once the person
 * buys one there, as AWS Emulator's registration makes none.
 */
async function buyDomain(domain) {
	const name = String(domain).replace(/[^A-Za-z0-9.-]/g, '');
	await signed('route53', 'us-east-1', { path: '/2013-04-01/hostedzone', type: 'application/xml', name: 'CreateHostedZone',
		content: '<?xml version="1.0" encoding="UTF-8"?><CreateHostedZoneRequest xmlns="https://route53.amazonaws.com/doc/2013-04-01/">'
			+ `<Name>${name}</Name><CallerReference>bought-${crypto.randomUUID()}</CallerReference></CreateHostedZoneRequest>` });
	console.log(`Domain ${name} bought, as the person may in AWS`);
}

/** The text of an XML element, its entities read. */
function xmlText(xml, tag) {
	const found = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
	return found ? found[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
		.replace(/&#xD;/g, '\r').replace(/&#xA;/g, '\n').replace(/&amp;/g, '&') : null;
}

/**
 * Sets the version the operations stack says it is, as another OfficeAssistant
 * setting it up would, keeping all else in it.
 */
async function operationsVersion(state, version) {
	const stack = `${state.name}-operations`;
	const cfn = (params) => query('cloudformation', '2010-05-15', state.region, params);
	const template = xmlText(await cfn({ Action: 'GetTemplate', StackName: stack }), 'TemplateBody');
	const versioned = template.replace(/(Version:\s*\n\s*Description: Version of the operations stack[^\n]*\n\s*Value: )"[^"]*"/,
		`$1"${version}"`);
	if (versioned === template) {
		throw new Error(`No version to set in ${stack}`);
	}
	const described = await cfn({ Action: 'DescribeStacks', StackName: stack });
	const keys = [...described.matchAll(/<ParameterKey>([^<]+)<\/ParameterKey>/g)].map((each) => each[1]);
	const params = { Action: 'UpdateStack', StackName: stack, TemplateBody: versioned,
		'Capabilities.member.1': 'CAPABILITY_IAM', 'Capabilities.member.2': 'CAPABILITY_NAMED_IAM' };
	keys.forEach((key, at) => {
		params[`Parameters.member.${at + 1}.ParameterKey`] = key;
		params[`Parameters.member.${at + 1}.UsePreviousValue`] = 'true';
	});
	await cfn(params);
	for (let attempt = 1; attempt <= 120; attempt++) {
		const status = xmlText(await cfn({ Action: 'DescribeStacks', StackName: stack }), 'StackStatus');
		if (status === 'UPDATE_COMPLETE') {
			console.log(`${stack} says it is version ${version}`);
			return { version };
		} else if (!status || !status.endsWith('_IN_PROGRESS')) {
			throw new Error(`${stack} is ${status}, setting its version`);
		}
		await new Promise((resolve) => setTimeout(resolve, 1_000));
	}
	throw new Error(`${stack} took too long setting its version`);
}

/**
 * Deletes a stack, as the person may in AWS. As in AWS, what another stack
 * still uses can not be deleted, such as the operations stack's boundary and
 * bucket of builds, which the application's stack uses, so that stack is left
 * part deleted, its pipeline gone.
 */
async function stackDeleted(state, stack) {
	const cfn = (params) => query('cloudformation', '2010-05-15', state.region, params);
	await cfn({ Action: 'DeleteStack', StackName: stack });
	let status = null;
	for (let attempt = 1; attempt <= 600; attempt++) {
		const described = await cfn({ Action: 'DescribeStacks', StackName: stack }).catch(() => null);
		status = described ? xmlText(described, 'StackStatus') : 'DELETE_COMPLETE';
		if (!status.endsWith('_IN_PROGRESS')) {
			console.log(`${stack} deleted, as the person may in AWS: ${status}`);
			return { status };
		}
		await new Promise((resolve) => setTimeout(resolve, 1_000));
	}
	throw new Error(`${stack} took too long to delete, still ${status}`);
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
		pipelines.set(name, { name, region, runs: [], queue: [], running: false, repository: null });
	}
	return pipelines.get(name);
}

/** The branch the pipeline deploys. */
const BRANCH = 'release';

/**
 * Where the release branch is in CodeCommit, or null if it is not there. The
 * repository is looked up each time, as it may be deleted and made again.
 */
async function head(state) {
	// Kept, as a pipeline's source must be there, then reached on the emulator, which serves Git itself
	await call('codecommit', 'CodeCommit_20150413.GetRepository', state.region, { repositoryName: state.name });
	state.repository = `https://127.0.0.1:${EMULATOR_PORT}/v1/repos/${state.name}`;
	fs.mkdirSync(WORK, { recursive: true });
	const line = git(WORK, state.repository, state.region, 'ls-remote', '--heads', state.repository,
		`refs/heads/${BRANCH}`);
	return line.trim() ? line.trim().split(/\s+/)[0] : null;
}

/**
 * A pipeline just made runs by itself on AWS, from its branch as kept. So once
 * AWS Emulator has a pipeline made since it was last looked at, made by the
 * operations stack, a run of the release branch starts, should it be there and
 * have no run. OfficeAssistant then follows that run, as it would on AWS.
 */
async function ranOnceMade(state) {
	const listed = await call('codepipeline', 'CodePipeline_20150709.ListPipelines', state.region, {});
	const made = (listed.pipelines || []).find((each) => each.name === state.name)?.created;
	if ((made === undefined) || (made === state.made)) {
		return;
	}
	state.made = made;
	if (restoring) {
		return;
	}
	const kept = await head(state).catch(() => null);
	if (kept && !state.runs.some((run) => run.commit === kept)) {
		console.log(`The pipeline ${state.name} was just made, so runs by itself, as on AWS`);
		start(state, kept);
	}
}

/**
 * Waits up to two minutes for Maven Central to answer, as CodeBuild in AWS
 * always has its network, while this computer may lose it for a moment, and
 * Maven does not try again. Never answering, the deploy runs all the same, so
 * its failure is seen.
 */
async function mavenCentral() {
	for (let attempt = 1; attempt <= 24; attempt++) {
		try {
			const answered = await fetch('https://repo.maven.apache.org/maven2/', {
				method: 'HEAD', signal: AbortSignal.timeout(10_000)
			});
			if (answered.ok) {
				return;
			}
		} catch {
			// Not yet answering
		}
		console.log(`Maven Central does not answer yet, try ${attempt} of 24`);
		await new Promise((resolve) => setTimeout(resolve, 5_000));
	}
}

/** Starts a run of a commit of the release branch. */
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
		if (holdingNext) {
			// Held as a slow deploy would be, until the test lets it go
			holdingNext = false;
			console.log(`Run ${run.id} held`);
			await new Promise((resolve) => { letRun = resolve; });
			letRun = null;
		}
		run.actions[run.actions.length - 1].status = 'Succeeded';

		// Deploy, as the deploy project says, the commit of the run
		const deploy = { stage: 'Deploy', name: 'Deploy', status: 'InProgress', build: `${state.name}-deploy:${run.id}` };
		run.actions.push(deploy);
		const source = path.join(WORK, state.name);
		fs.rmSync(source, { recursive: true, force: true });
		fs.mkdirSync(source, { recursive: true });
		execFileSync('git', ['init', '--quiet'], { cwd: source });
		// Every branch, as AWS deploys the commit asked for from anywhere in the
		// repository, such as main's as a stage of the tests is restored
		git(source, state.repository, state.region, 'fetch', '--quiet', state.repository, '+refs/heads/*:refs/remotes/kept/*');
		execFileSync('git', ['checkout', '--quiet', '--detach', run.commit], { cwd: source });
		const projects = await call('codebuild', 'CodeBuild_20161006.BatchGetProjects', state.region,
			{ names: [`${state.name}-deploy`] });
		const project = projects.projects[0];
		const env = {
			...process.env,
			MAVEN_ARGS: `-Dofficebuild.emulatorPort=${EMULATOR_PORT} -Dofficebuild.emulatorAddress=${LIVE}`
		};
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
		const stopping = passed && (failingAfterMigrating > 0);
		if (stopping) {
			failingAfterMigrating--;
		}
		const stopped = { migrated: false, before: false };
		if (passed) {
			await mavenCentral();
		}
		for (const command of passed ? commands(project.source.buildspec) : []) {
			console.log(`Running command ${command}`);
			if (await shell(command, source, env, stopping ? stopped : null) !== 0) {
				passed = false;
				break;
			}
		}
		if (stopping) {
			// Failed whether or not it reached the stacks, so the test learns of it
			console.log(stopped.before ? `Run ${run.id} stopped before the stacks, after migrating, as the test asked`
				: `Run ${run.id} never reached the stacks after migrating, so fails all the same`);
			passed = false;
		}
		if (passed) {
			// Live once served as deployed, as its hosting would on AWS
			passed = await serve(source, env);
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

/**
 * Serves the release just deployed, in place of the one before, from a folder
 * of its own, as the next run takes the source's folder. True once it answers.
 */
async function serve(source, env) {
	if (serving) {
		try {
			process.kill(-serving.pid, 'SIGTERM');
		} catch (error) {
			// Already stopped
		}
		await new Promise((resolve) => serving.exitCode !== null ? resolve() : serving.on('close', resolve));
		serving = null;
	}
	const live = `${source}-live`;
	fs.rmSync(live, { recursive: true, force: true });
	fs.cpSync(source, live, { recursive: true });
	console.log(`Serving the release at ${LIVE}, as deployed`);
	const child = spawn('sh', ['-c', `mvn -B -pl app net.officefloor.build:officebuild-maven-plugin:run `
		+ `-Dofficebuild.served=${LIVE} -Dofficebuild.port=${SERVED_PORT}`],
		{ cwd: live, env, stdio: ['ignore', 'inherit', 'inherit'], detached: true });
	serving = child;
	const end = Date.now() + 300_000;
	while (Date.now() < end) {
		if (child.exitCode !== null) {
			console.log(`Serving the release stopped, with ${child.exitCode}`);
			return false;
		}
		if (await answers()) {
			console.log(`The release answers at ${LIVE}`);
			return true;
		}
		await new Promise((resolve) => setTimeout(resolve, 1000));
	}
	console.log('The release never answered');
	return false;
}

/** Whether the release served answers. */
function answers() {
	return new Promise((resolve) => {
		const request = https.request({ host: '127.0.0.1', port: SERVED_PORT, path: '/', method: 'GET',
			rejectUnauthorized: false, timeout: 5000 }, (response) => {
			response.resume();
			resolve(true);
		});
		request.on('error', () => resolve(false));
		request.on('timeout', () => request.destroy());
		request.end();
	});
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

function shell(command, cwd, env, stopped) {
	return new Promise((resolve) => {
		if (!stopped) {
			const child = spawn('sh', ['-c', command], { cwd, env, stdio: ['ignore', 'inherit', 'inherit'] });
			child.on('close', (code) => resolve(code));
			return;
		}

		// Stopped once the work before the stacks is done, its own process group
		// killed, so no stack is changed
		const child = spawn('sh', ['-c', command], { cwd, env, stdio: ['ignore', 'pipe', 'inherit'], detached: true });
		let partial = '';
		child.stdout.on('data', (chunk) => {
			process.stdout.write(chunk);
			const lines = (partial + chunk.toString('utf8')).split('\n');
			partial = lines.pop();
			for (const line of lines) {
				if (BEFORE_STACKS.test(line)) {
					stopped.migrated = true;
				} else if (stopped.migrated && !stopped.before && STACKS.test(line)) {
					stopped.before = true;
					process.kill(-child.pid, 'SIGKILL');
				}
			}
		});
		child.on('close', (code) => resolve(stopped.before ? 1 : code));
	});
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
		await ranOnceMade(state);
		runsRead++;
		return { pipelineExecutionSummaries: state.runs.map(summary) };
	},
	async StartPipelineExecution(body, region) {
		const state = pipeline(body.name, region);
		// The commit named, as the Source action's revision, else the branch as kept
		const named = (body.sourceRevisions || []).find((revision) => revision.actionName === 'Source'
			&& revision.revisionType === 'COMMIT_ID');
		// Where the repository is, looked up each time, as it may be made again
		const kept = await head(state);
		const commit = named ? named.revisionValue : kept;
		if (!commit) {
			throw new Error(`No ${BRANCH} branch to run`);
		}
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

/** The one pipeline asked about so far, as the test controls it. */
function only() {
	if (pipelines.size !== 1) {
		throw new Error(`${pipelines.size} pipelines asked about, not one`);
	}
	return pipelines.values().next().value;
}

/** The branches kept in CodeCommit, by name, with their commit. */
async function branches(state) {
	await head(state);
	const kept = {};
	for (const line of git(WORK, state.repository, state.region, 'ls-remote', '--heads', state.repository)
		.split('\n').filter((line) => line.trim())) {
		const [commit, ref] = line.trim().split(/\s+/);
		kept[ref.replace('refs/heads/', '')] = commit;
	}
	return kept;
}

/**
 * The sign in live in the application's AWS account: each user pool, its
 * providers and the user names of its people, and the names of the
 * application's secrets, never their values.
 */
async function signInLive(state) {
	const providers = [];
	const users = [];
	const pools = await call('cognito-idp', 'AWSCognitoIdentityProviderService.ListUserPools', state.region,
		{ MaxResults: 60 });
	// The only application on the live AWS Emulator
	for (const pool of pools.UserPools ?? []) {
		const listed = await call('cognito-idp', 'AWSCognitoIdentityProviderService.ListIdentityProviders',
			state.region, { UserPoolId: pool.Id, MaxResults: 60 });
		providers.push(...(listed.Providers ?? []).map((provider) => provider.ProviderName));
		let next;
		do {
			const people = await call('cognito-idp', 'AWSCognitoIdentityProviderService.ListUsers', state.region,
				{ UserPoolId: pool.Id, Limit: 60, ...(next ? { PaginationToken: next } : {}) });
			users.push(...(people.Users ?? []).map((user) => user.Username));
			next = people.PaginationToken;
		} while (next);
	}
	const secrets = [];
	const path = `/officecloud/${state.name}/`;
	let token;
	do {
		const page = await call('ssm', 'AmazonSSM.GetParametersByPath', state.region,
			{ Path: path, Recursive: true, ...(token ? { NextToken: token } : {}) });
		secrets.push(...(page.Parameters ?? []).map((parameter) => parameter.Name.slice(path.length)));
		token = page.NextToken;
	} while (token);
	return { pools: (pools.UserPools ?? []).map((pool) => pool.Id).sort(), providers: providers.sort(), users: users.sort(),
		secrets: secrets.sort() };
}

/**
 * Keeps a release branch for another change, from main, as another computer
 * releasing it would, started by the person named, else Another.
 */
async function holdRelease(state, change, person) {
	await head(state);
	const folder = path.join(WORK, 'other');
	fs.rmSync(folder, { recursive: true, force: true });
	fs.mkdirSync(folder, { recursive: true });
	execFileSync('git', ['init', '--quiet'], { cwd: folder });
	git(folder, state.repository, state.region, 'fetch', '--quiet', state.repository, 'refs/heads/main');
	const lock = execFileSync('git', ['-c', `user.name=${person || 'Another'}`, '-c', 'user.email=another@example.com',
		'commit-tree', 'FETCH_HEAD^{tree}', '-p', 'FETCH_HEAD', '-m',
		`Release the change ${change}\n\nRelease-Change: ${change}`], { cwd: folder, encoding: 'utf8' }).trim();
	git(folder, state.repository, state.region, 'push', '--quiet', '--force', state.repository,
		`${lock}:refs/heads/${BRANCH}`);
	console.log(`Release branch of ${state.name} held for ${change}, at ${lock}`);
	return lock;
}

/**
 * Commits a file onto main in CodeCommit, as another computer's release
 * reaching main would, answering the commit.
 */
async function pushMain(state, file, content) {
	await head(state);
	const folder = path.join(WORK, 'other-main');
	fs.rmSync(folder, { recursive: true, force: true });
	fs.mkdirSync(folder, { recursive: true });
	execFileSync('git', ['init', '--quiet'], { cwd: folder });
	git(folder, state.repository, state.region, 'fetch', '--quiet', state.repository, 'refs/heads/main');
	const run = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', input: args[0] === 'hash-object' ? content : undefined }).trim();
	run('read-tree', 'FETCH_HEAD');
	const blob = run('hash-object', '-w', '--stdin');
	run('update-index', '--add', '--cacheinfo', `100644,${blob},${file}`);
	const tree = run('write-tree');
	const commit = execFileSync('git', ['-c', 'user.name=Another', '-c', 'user.email=another@example.com',
		'commit-tree', tree, '-p', 'FETCH_HEAD', '-m', `Change ${file}, on another computer`], { cwd: folder, encoding: 'utf8' }).trim();
	git(folder, state.repository, state.region, 'push', '--quiet', state.repository, `${commit}:refs/heads/main`);
	console.log(`main of ${state.name} moved on to ${commit}, changing ${file}`);
	return commit;
}

/**
 * Shows a run of the release branch held for another change under way, as
 * another computer deploying it would, until ended. It is never run here.
 */
function deployingHeld(state, lock) {
	state.runs.unshift({
		id: crypto.randomUUID(), commit: lock, status: 'InProgress', started: Date.now() / 1000, held: true,
		actions: [{ stage: 'Source', name: 'Source', status: 'Succeeded' },
			{ stage: 'Deploy', name: 'Deploy', status: 'InProgress' }]
	});
	console.log(`Run of ${state.name} shown deploying ${lock}, for another computer`);
}

/** Ends the runs shown deploying for another computer, as stopped. */
function heldDeployed(state) {
	state.runs.filter((run) => run.held && run.status === 'InProgress').forEach((run) => {
		run.status = 'Stopped';
		run.actions.filter((action) => action.status === 'InProgress').forEach((action) => action.status = 'Stopped');
	});
}

/** Answers a call of the test. */
async function controlled(request, body) {
	if (request.method === 'POST' && request.url === '/control/fail-next') {
		failing++;
		return null;
	} else if (request.method === 'POST' && request.url === '/control/fail-after-migrating-next') {
		failingAfterMigrating++;
		return null;
	} else if (request.method === 'POST' && request.url === '/control/hold-release') {
		const asked = JSON.parse(body || '{}');
		const lock = await holdRelease(only(), asked.change, asked.person);
		if (asked.deploying === true) {
			deployingHeld(only(), lock);
		}
		return null;
	} else if (request.method === 'POST' && request.url === '/control/push-main') {
		const asked = JSON.parse(body || '{}');
		return { commit: await pushMain(only(), asked.file, asked.content) };
	} else if (request.method === 'POST' && request.url === '/control/operations-version') {
		return operationsVersion(only(), String(JSON.parse(body || '{}').version));
	} else if (request.method === 'POST' && request.url === '/control/hold-next') {
		holdingNext = true;
		return null;
	} else if (request.method === 'GET' && request.url === '/control/runs-read') {
		return { read: runsRead };
	} else if (request.method === 'GET' && request.url === '/control/held') {
		return { held: letRun !== null };
	} else if (request.method === 'POST' && request.url === '/control/let-run') {
		if (letRun) {
			letRun();
		}
		return null;
	} else if (request.method === 'POST' && request.url === '/control/delete-operations') {
		return stackDeleted(only(), `${only().name}-operations`);
	} else if (request.method === 'POST' && request.url === '/control/delete-application') {
		return stackDeleted(only(), only().name);
	} else if (request.method === 'POST' && request.url === '/control/held-stopped') {
		heldDeployed(only());
		return null;
	} else if (request.method === 'POST' && request.url === '/control/delete-repository') {
		const state = only();
		await call('codecommit', 'CodeCommit_20150413.DeleteRepository', state.region, { repositoryName: state.name });
		console.log(`Repository ${state.name} deleted, as the person may in AWS`);
		return null;
	} else if (request.method === 'POST' && request.url === '/control/buy-domain') {
		await buyDomain(JSON.parse(body || '{}').domain);
		return null;
	} else if (request.method === 'POST' && request.url === '/control/name-servers') {
		const asked = JSON.parse(body || '{}');
		dns.set(asked.domain, asked.servers);
		return null;
	} else if (request.method === 'POST' && request.url === '/control/restoring') {
		restoring = JSON.parse(body || '{}').restoring === true;
		return { restoring };
	} else if (request.method === 'GET' && request.url === '/control/branches') {
		return branches(only());
	} else if (request.method === 'GET' && request.url === '/control/signin') {
		return signInLive(only());
	} else if (request.method === 'GET' && request.url === '/control/armed') {
		// What the test asked for that has not yet happened, so a test leaving
		// one armed is seen to change what the next test starts from
		return { failNext: failing, failAfterMigratingNext: failingAfterMigrating,
			...((holdingNext || (letRun !== null)) ? { holdNext: true } : {}) };
	}
	throw new Error(`No control ${request.method} ${request.url}`);
}

http.createServer((request, response) => {
	const chunks = [];
	request.on('data', (chunk) => chunks.push(chunk));
	request.on('end', async () => {
		if (request.url.startsWith('/control/')) {
			try {
				const answer = await controlled(request, Buffer.concat(chunks).toString('utf8'));
				if (answer === null) {
					response.writeHead(204);
					response.end();
				} else {
					response.writeHead(200, { 'Content-Type': 'application/json' });
					response.end(JSON.stringify(answer));
				}
			} catch (error) {
				console.log(`Control failed: ${error.message}`);
				response.writeHead(500, { 'Content-Type': 'text/plain' });
				response.end(error.message);
			}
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

dns.serve(DNS_PORT);

// The live application, through a proxy on localhost, as its hosting
http.createServer((request, response) => {
	const forward = https.request({ host: '127.0.0.1', port: SERVED_PORT, path: request.url, method: request.method,
		headers: request.headers, rejectUnauthorized: false }, (answer) => {
		response.writeHead(answer.statusCode, answer.headers);
		answer.pipe(response);
	});
	forward.on('error', () => {
		if (!response.headersSent) {
			response.writeHead(502, { 'Content-Type': 'text/plain' });
		}
		response.end('The live application is not served');
	});
	request.pipe(forward);
}).listen(LIVE_PORT, '127.0.0.1', () => console.log(`Serving the live application on ${LIVE}`));
