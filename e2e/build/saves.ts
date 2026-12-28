// Saves a stage once reached, and restores it in place of replaying every
// step from the start. The saves are kept between runs, in E2E_SAVED, until
// run.sh is given --fresh or runs every stage. Each says when it was made, and
// whether the images have changed since.
//
// Each part saves what it owns, never AWS Emulator's own state:
//
// * The user and dev folders, by environment.sh.
// * What is in AWS, by OfficeBuild's save and restore goals, run in
//   OfficeAssistant's container on main: the code's repository, then each
//   OfficeCloud module's data as seed data, such as the users and the live
//   database's rows. The stacks and pipeline are made again from the code, by a
//   run of the pipeline. Secrets and passwords are never saved, so are given
//   again here, as the person would.
// * The mock's record of turns, and the stand in for AWS's sign in.

import { type APIRequestContext } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
	ADMINISTRATOR, AWS_CONTROL, CONTROL, DEV, PROVIDER_SECRETS, RECAPTCHA_KEYS, SECOND_ADMINISTRATOR, here, inContainer, pipelineControl,
	projects
} from './support';

/** Where OfficeAssistant's container saves what is in AWS, in the user folder, so the folders' save holds it. */
const IN_CONTAINER = '/home/assistant/.stage-save';

/** The same, on this computer. */
function onComputer(): string {
	return join(process.env.E2E_TMP as string, 'user', '.stage-save');
}

/** The folder of a stage's save. */
function savedFolder(stage: string): string {
	return join(process.env.E2E_SAVED ?? join(process.env.E2E_TMP as string, 'saves'), stage);
}

/** What a save was made with, written last, so a save stopped part way is not taken. */
const MADE = 'made.json';

/** Whether a stage is saved. */
export function isSaved(stage: string): boolean {
	return existsSync(join(savedFolder(stage), MADE));
}

/** The images the stage is reached with, by their content. */
function images(): Record<string, string> {
	return Object.fromEntries(['E2E_ASSISTANT', 'E2E_MOCK'].map((name) => {
		const image = process.env[name] as string;
		return [image, execFileSync('docker', ['image', 'inspect', '--format', '{{.Id}}', image], { encoding: 'utf8' }).trim()];
	}));
}

/** Each secret the person gave, by its name in AWS, as typed on the page. */
const SECRETS: Record<string, string> = {
	'cognito.provider.google.client_id': PROVIDER_SECRETS[0][1],
	'cognito.provider.google.client_secret': PROVIDER_SECRETS[1][1],
	'cognito.provider.facebook.client_id': PROVIDER_SECRETS[2][1],
	'cognito.provider.facebook.client_secret': PROVIDER_SECRETS[3][1],
	'recaptcha.site_key': RECAPTCHA_KEYS[0][1],
	'recaptcha.secret_key': RECAPTCHA_KEYS[1][1]
};

/** Each user's password, as the person set it, given again as it is never saved. */
const PASSWORDS: Record<string, string> = {
	[ADMINISTRATOR.username]: ADMINISTRATOR.password,
	[SECOND_ADMINISTRATOR.username]: SECOND_ADMINISTRATOR.password
};

/** The variable an answer of a name is read from, as OfficeBuild's restore reads it. */
function variable(prefix: string, name: string): string {
	return prefix + name.replace(/[^A-Za-z0-9]/g, '_').toUpperCase();
}

/** Runs OfficeBuild's goal on a clone of main, in OfficeAssistant's container. */
function officeBuild(project: string, goal: string, environment: Record<string, string>) {
	const script = 'set -e; rm -rf /tmp/stage-main;'
		+ ' git -c safe.directory=* clone --quiet --branch main "/work/$PROJECT" /tmp/stage-main;'
		+ ' cd /tmp/stage-main; mvn -B -q install -DskipTests;'
		+ ` mvn -B -pl app net.officefloor.build:officebuild-maven-plugin:${goal} -Dofficebuild.saved=${IN_CONTAINER}/aws`
		+ ' -Dofficebuild.emulatorPort="$OFFICEASSISTANT_AWS_EMULATOR_PORT"'
		+ (goal === 'restore' ? ' -Dofficebuild.pipelineEndpoint="$OFFICEASSISTANT_PIPELINE_ENDPOINT"' : '');
	const env = Object.entries({ PROJECT: project, ...environment }).flatMap(([name, value]) => ['--env', `${name}=${value}`]);
	try {
		execFileSync('docker', ['exec', ...env, 'officeassistant-e2e', 'sh', '-c', script],
			{ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
	} catch (error) {
		const failed = error as { stdout?: string; stderr?: string };
		// Never what the environment gave, as it holds the secrets
		throw new Error(`OfficeBuild's ${goal} of ${project} failed:\n`
			+ `${(failed.stdout ?? '').split('\n').filter((line) => /OFFICEBUILD_|ERROR/.test(line)).slice(-20).join('\n')}`);
	}
}

/** The project worked on, and whether it went to AWS, as main keeps live.json once it first goes live. */
async function worked(request: APIRequestContext): Promise<{ project: string | null; inAws: boolean }> {
	const project = (await projects(request)).active as string | null;
	if (!project || !DEV) {
		return { project: null, inAws: false };
	}
	try {
		execFileSync('git', ['-c', 'safe.directory=*', '-C', join(DEV, project), 'cat-file', '-e', 'main:live.json'],
			{ stdio: 'ignore' });
		return { project, inAws: true };
	} catch {
		return { project, inAws: false };
	}
}

/** Saves the stage reached, once all is quiet. */
export async function save(stage: string, request: APIRequestContext) {
	const began = Date.now();
	const { project, inAws } = await worked(request);
	rmSync(join(savedFolder(stage), MADE), { force: true });
	inContainer('rm', '-rf', IN_CONTAINER);
	if (project && inAws) {
		officeBuild(project, 'save', {});
	}
	execFileSync(join(here, 'environment.sh'), ['save', stage], { stdio: 'inherit', timeout: 600_000 });
	const folder = savedFolder(stage);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, 'mock.json'), await (await request.get(`${CONTROL}/record`)).text());
	writeFileSync(join(folder, 'failures.json'), await (await request.get(`${CONTROL}/failures`)).text());
	writeFileSync(join(folder, 'aws.json'), await (await request.get(`${AWS_CONTROL}/control`)).text());
	writeFileSync(join(folder, MADE), JSON.stringify({ made: new Date().toISOString(), images: images() }, null, 1));
	console.log(`Stage ${stage}: saved, ${project && inAws ? 'with what is in AWS, ' : ''}`
		+ `taking ${Math.round((Date.now() - began) / 1000)} seconds`);
}

/** The users saved in each user pool, by the pool. */
function savedUsers(): Record<string, string[]> {
	const users = join(onComputer(), 'aws', 'seed', 'users');
	if (!existsSync(users)) {
		return {};
	}
	return Object.fromEntries(readdirSync(users).filter((file) => file.endsWith('.json')).map((file) =>
		[file.replace(/\.json$/, ''), Object.keys(JSON.parse(readFileSync(join(users, file), 'utf8')))]));
}

/**
 * Restores a stage saved in this run: the folders, as OfficeAssistant starts
 * again, the stand ins, then what is in AWS.
 */
export async function restore(stage: string, request: APIRequestContext) {
	const began = Date.now();
	const made = JSON.parse(readFileSync(join(savedFolder(stage), MADE), 'utf8'));
	const changed = Object.entries(images()).filter(([image, id]) => made.images[image] !== id).map(([image]) => image);
	console.log(`Stage ${stage}: restoring the save made ${made.made}`
		+ (changed.length ? `, though ${changed.join(' and ')} changed since. --fresh reaches it with them` : ''));
	execFileSync(join(here, 'environment.sh'), ['restore', stage], { stdio: 'inherit', timeout: 600_000 });
	const folder = savedFolder(stage);
	const mock = JSON.parse(readFileSync(join(folder, 'mock.json'), 'utf8'));
	const failures = JSON.parse(readFileSync(join(folder, 'failures.json'), 'utf8'));
	const restored = await request.post(`${CONTROL}/record`,
		{ data: { turns: mock.turns, signIns: mock.signIns, failures: failures.failures } });
	if (!restored.ok()) {
		throw new Error(`The mock's record was not restored: ${restored.status()}`);
	}
	const signIn = await request.post(`${AWS_CONTROL}/control/state`, { data: readFileSync(join(folder, 'aws.json'), 'utf8'),
		headers: { 'Content-Type': 'application/json' } });
	if (!signIn.ok()) {
		throw new Error(`The stand in for AWS's sign in was not restored: ${signIn.status()}`);
	}
	if (existsSync(join(onComputer(), 'aws', 'saved.txt'))) {
		const { project } = await worked(request);
		const given: Record<string, string> = {};
		const secrets = join(onComputer(), 'aws', 'secrets.txt');
		for (const name of existsSync(secrets) ? readFileSync(secrets, 'utf8').split('\n').filter((line) => line) : []) {
			if (SECRETS[name]) {
				given[variable('OFFICECLOUD_SECRET_', name)] = SECRETS[name];
			}
		}
		for (const [pool, users] of Object.entries(savedUsers())) {
			for (const user of users) {
				if (PASSWORDS[user]) {
					given[variable('OFFICECLOUD_', `password-${pool}-${user}`)] = PASSWORDS[user];
				}
			}
		}
		// The restore runs the pipeline itself, so made again it does not run by itself
		pipelineControl('restoring', { restoring: true });
		try {
			officeBuild(project as string, 'restore', given);
		} finally {
			pipelineControl('restoring', { restoring: false });
		}
	}
	console.log(`Stage ${stage}: restored, taking ${Math.round((Date.now() - began) / 1000)} seconds`);
}
