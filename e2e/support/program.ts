// Runs the native OfficeBootstrap program, as a person would, and keeps what it
// writes so a test can read it.

import { spawn, type ChildProcess } from 'node:child_process';
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

/**
 * The native program: OFFICEBOOTSTRAP, or the one built by mvn -Pnative package.
 */
export const PROGRAM = process.env.OFFICEBOOTSTRAP
	?? resolve(here, '..', '..', 'target', process.platform === 'win32' ? 'officebootstrap.exe' : 'officebootstrap');

/**
 * Private key of the build's own key, made by BuildKey while building: the
 * program follows only a configuration it signs.
 */
export const KEY = process.env.OFFICEBOOTSTRAP_KEY
	?? resolve(here, '..', '..', 'target', 'configuration-key', 'private.pem');

/**
 * Signs the configuration with the build's own key, into <file>.sig beside it.
 */
export function signConfiguration(file: string): void {
	const signature = sign(null, readFileSync(file), createPrivateKey(readFileSync(KEY, 'utf8')));
	writeFileSync(file + '.sig', signature.toString('base64'));
}

/**
 * The system and architecture, as the configuration names them.
 */
export const SYSTEM = process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'mac' : 'linux';
export const ARCH = process.arch === 'arm64' ? 'arm64' : 'x64';

export interface RunOptions {
	/** Home folder the program uses, so the person's own setup is left alone. */
	home: string;
	/** Arguments after the home folder, such as --config. */
	args: string[];
	/** What the person types, for --console. */
	input?: string;
	/** Further environment, such as a PATH with stand ins first. */
	env?: NodeJS.ProcessEnv;
}

/**
 * A run of the program.
 */
export class ProgramRun {

	readonly child: ChildProcess;

	private written = '';

	/** Exit status, once it ends. */
	readonly exit: Promise<number>;

	constructor(options: RunOptions) {
		this.child = spawn(PROGRAM, [`-Duser.home=${options.home}`, ...options.args], {
			env: options.env ?? process.env,
			stdio: ['pipe', 'pipe', 'pipe'],
			windowsHide: true
		});
		this.child.stdout!.setEncoding('utf8').on('data', (text: string) => (this.written += text));
		this.child.stderr!.setEncoding('utf8').on('data', (text: string) => (this.written += text));
		this.child.stdin!.end(options.input ?? '');
		this.exit = new Promise((resolveExit, reject) => {
			this.child.on('error', reject);
			this.child.on('exit', (code) => resolveExit(code ?? -1));
		});
	}

	/** Everything the program has written so far. */
	get output(): string {
		return this.written;
	}

	/** Waits for the program to write text matching the pattern, and gives the match. */
	async waitFor(pattern: RegExp, timeoutMs = 30_000): Promise<RegExpMatchArray> {
		const giveUp = Date.now() + timeoutMs;
		for (;;) {
			const match = this.written.match(pattern);
			if (match) {
				return match;
			}
			if (this.child.exitCode !== null || Date.now() > giveUp) {
				throw new Error(`The program did not write ${pattern}. It wrote:\n${this.written}`);
			}
			await new Promise((wait) => setTimeout(wait, 100));
		}
	}

	/** The address of the setup page in the person's browser. */
	async setupPage(): Promise<string> {
		return (await this.waitFor(/setup is open in your browser, at (\S+)/))[1];
	}

	/** Waits for the program to end, stopping it if it takes too long. */
	async ended(timeoutMs = 60_000): Promise<number> {
		let timer: NodeJS.Timeout | undefined;
		const tooLong = new Promise<number>((_, reject) => {
			timer = setTimeout(() => {
				this.child.kill();
				reject(new Error(`The program did not end within ${timeoutMs} ms. It wrote:\n${this.written}`));
			}, timeoutMs);
		});
		try {
			return await Promise.race([this.exit, tooLong]);
		} finally {
			clearTimeout(timer);
		}
	}
}

/**
 * A free port on this computer's own address.
 */
export function freePort(): Promise<number> {
	return new Promise((resolvePort, reject) => {
		const server = createServer();
		server.once('error', reject);
		server.listen(0, '127.0.0.1', () => {
			const address = server.address();
			server.close(() => resolvePort(typeof address === 'object' && address ? address.port : 0));
		});
	});
}
