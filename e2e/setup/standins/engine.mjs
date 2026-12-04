// A stand in for the container engine, such as Docker.
//
// Answers the commands OfficeBootstrap gives the engine, and records each in
// engine.log, so the test confirms what OfficeBootstrap asked for. A container
// it runs is a small process answering on the container's published ports.
//
// It is installed by the configuration's own install steps, then started by its
// start steps, so "version" answers only once "daemon" has run.

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const state = join(here, '..', 'standin');
const containers = join(state, 'containers');
mkdirSync(containers, { recursive: true });

const args = process.argv.slice(2);
appendFileSync(join(state, 'engine.log'), JSON.stringify(args) + '\n');

function imageId(image) {
	return 'sha256:' + createHash('sha256').update(image).digest('hex');
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function container(name) {
	const file = join(containers, name + '.json');
	if (!existsSync(file)) {
		return null;
	}
	const running = JSON.parse(readFileSync(file, 'utf8'));
	return isAlive(running.pid) ? running : null;
}

function remove(name) {
	const running = container(name);
	if (running) {
		try {
			process.kill(running.pid);
		} catch {
			// Already stopped
		}
	}
	rmSync(join(containers, name + '.json'), { force: true });
}

function fail(message) {
	process.stderr.write(message + '\n');
	process.exit(1);
}

const [command, ...rest] = args;
switch (command) {
	case '--version':
		console.log('Stand in engine 1.0');
		break;

	case 'version':
		if (!existsSync(join(state, 'started'))) {
			fail('Cannot connect to the stand in engine. Is it running?');
		}
		console.log('Stand in engine 1.0, running');
		break;

	case 'daemon':
		// Started detached, and takes a moment, as a real engine does
		setTimeout(() => writeFileSync(join(state, 'started'), 'started'), 1000);
		break;

	case 'network': {
		const marker = join(state, 'network-' + rest[1]);
		if (existsSync(marker)) {
			fail('network with name ' + rest[1] + ' already exists');
		}
		writeFileSync(marker, rest[1]);
		console.log(rest[1]);
		break;
	}

	case 'pull':
		fail('The stand in engine downloads nothing');
		break;

	case 'image': {
		// image inspect --format {{.Id}} <image>
		const image = rest[rest.length - 1];
		if (!image.startsWith('standin/')) {
			fail('No such image: ' + image);
		}
		console.log(imageId(image));
		break;
	}

	case 'container': {
		const name = rest[rest.length - 1];
		if (rest[0] === 'rm') {
			remove(name);
			break;
		}
		// container inspect --format "{{.State.Running}} {{.Image}} {{index .Config.Labels ...}}" <name>
		const running = container(name);
		if (!running) {
			fail('No such container: ' + name);
		}
		console.log(['true', running.imageId, running.label].join(' '));
		break;
	}

	case 'run': {
		// run --detach --name <name> --label <label> [--network <network>] <arguments...> <image>
		let name = '';
		let label = '';
		const ports = [];
		for (let i = 0; i < rest.length - 1; i++) {
			if (rest[i] === '--name') {
				name = rest[++i];
			} else if (rest[i] === '--label') {
				label = rest[++i].split('=')[1];
			} else if (rest[i] === '--publish') {
				const parts = rest[++i].split(':');
				ports.push(parts[parts.length - 2]);
			}
		}
		const image = rest[rest.length - 1];
		if (!image.startsWith('standin/')) {
			fail('Unable to find image ' + image);
		}
		if (container(name)) {
			fail('The container name "' + name + '" is already in use');
		}
		const child = spawn(process.execPath, [join(here, 'container.mjs'), name, image, ...ports], {
			detached: true,
			stdio: 'ignore',
			windowsHide: true
		});
		child.unref();
		writeFileSync(join(containers, name + '.json'), JSON.stringify({ pid: child.pid, image, imageId: imageId(image), label }));
		console.log(createHash('sha256').update(name + Date.now()).digest('hex'));
		break;
	}

	case 'exec':
		// exec <name> <command...>, which checks the display is ready
		if (!container(rest[0])) {
			fail('No such container: ' + rest[0]);
		}
		break;

	default:
		fail('The stand in engine does not know ' + command);
}
