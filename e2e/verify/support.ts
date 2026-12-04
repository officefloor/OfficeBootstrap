// Helpers for verifying an AI image against OfficeAssistant's AI interface.
// verify.sh starts the image and the stand in OfficeBuild, and names them here.

import { execFileSync } from 'node:child_process';

function required(name: string): string {
	const value = process.env[name];
	if (!value) {
		throw new Error(`${name} is not set. Run ./e2e/verify.sh <image> instead.`);
	}
	return value;
}

export const AI = required('VERIFY_AI_URL');
export const STANDIN = required('VERIFY_STANDIN_URL');
export const CONTROL = process.env.VERIFY_CONTROL_URL ?? '';
export const CONTAINER = required('VERIFY_CONTAINER');
export const WORK = required('VERIFY_WORK');
export const DISPLAY = process.env.VERIFY_DISPLAY ?? '';

// The reasons a failed turn may give, from the interface
export const REASONS = [
	'signed_out',
	'billing',
	'busy',
	'too_many_steps',
	'not_understood',
	'unanswered',
	'tools_unavailable',
	'failed'
];

export interface AiEvent {
	name: string;
	data: any;
}

export async function status(): Promise<any> {
	const response = await fetch(`${AI}/api/status`);
	if (response.status !== 200) {
		throw new Error(`GET /api/status answered ${response.status}`);
	}
	return response.json();
}

export async function post(path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
	return fetch(`${AI}${path}`, {
		method: 'POST',
		headers: body === undefined ? headers : { 'content-type': 'application/json', ...headers },
		body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
	});
}

export async function startSession(): Promise<string> {
	const response = await post('/api/sessions', { application: 'default' });
	if (response.status !== 201) {
		throw new Error(`POST /api/sessions answered ${response.status}`);
	}
	return (await response.json()).id;
}

export async function endSession(id: string): Promise<void> {
	await fetch(`${AI}/api/sessions/${id}`, { method: 'DELETE' });
}

// The events of a session, read as they arrive
export class Events {
	readonly seen: AiEvent[] = [];
	private readonly waiting: Array<() => void> = [];
	private readonly controller = new AbortController();
	private ended = false;

	static async open(session: string): Promise<Events> {
		const events = new Events();
		const response = await fetch(`${AI}/api/sessions/${session}/events`, { signal: events.controller.signal });
		if (response.status !== 200) {
			throw new Error(`The events answered ${response.status}`);
		}
		const type = response.headers.get('content-type') ?? '';
		if (!type.startsWith('text/event-stream')) {
			throw new Error(`The events are ${type}, not text/event-stream`);
		}
		void events.read(response);
		return events;
	}

	private async read(response: Response): Promise<void> {
		const decoder = new TextDecoder();
		let buffer = '';
		let name = '';
		let data = '';
		try {
			for await (const chunk of response.body as any as AsyncIterable<Uint8Array>) {
				buffer += decoder.decode(chunk, { stream: true });
				let end: number;
				while ((end = buffer.indexOf('\n')) >= 0) {
					const line = buffer.slice(0, end).replace(/\r$/, '');
					buffer = buffer.slice(end + 1);
					if (line === '') {
						if (name && data) {
							this.seen.push({ name, data: JSON.parse(data) });
							this.waiting.splice(0).forEach((wake) => wake());
						}
						name = '';
						data = '';
					} else if (line.startsWith('event:')) {
						name = line.slice(6).trim();
					} else if (line.startsWith('data:')) {
						data += line.slice(5).trim();
					}
				}
			}
		} catch {
			// Closed
		}
		this.ended = true;
		this.waiting.splice(0).forEach((wake) => wake());
	}

	// Waits for an event, after the ones already taken
	async next(names: string[], from: number, seconds: number): Promise<{ event: AiEvent; index: number }> {
		const deadline = Date.now() + seconds * 1000;
		for (;;) {
			for (let index = from; index < this.seen.length; index++) {
				if (names.includes(this.seen[index].name)) {
					return { event: this.seen[index], index };
				}
			}
			if (this.ended) {
				throw new Error(`The events ended before ${names.join(' or ')}`);
			}
			const left = deadline - Date.now();
			if (left <= 0) {
				throw new Error(`No ${names.join(' or ')} within ${seconds} seconds`);
			}
			await new Promise<void>((resolve) => {
				const timer = setTimeout(resolve, left);
				this.waiting.push(() => {
					clearTimeout(timer);
					resolve();
				});
			});
		}
	}

	close(): void {
		this.controller.abort();
	}
}

// What the stand in OfficeBuild was asked
export async function standinCalls(): Promise<Array<{ name: string; arguments: any }>> {
	return (await (await fetch(`${STANDIN}/record`)).json()).calls;
}

export async function clearStandin(): Promise<void> {
	await fetch(`${STANDIN}/record`, { method: 'DELETE' });
}

// Whether the image is the mock AI, scripted through its control port
export function isMock(): boolean {
	return CONTROL !== '';
}

export async function control(path: string, body?: unknown): Promise<void> {
	const response = await fetch(`${CONTROL}${path}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body ?? {})
	});
	if (!response.ok) {
		throw new Error(`The mock's ${path} answered ${response.status}: ${await response.text()}`);
	}
}

// Runs a command in the AI's container, answering its output, or null if it failed
export function inContainer(...command: string[]): string | null {
	try {
		return execFileSync('docker', ['exec', CONTAINER, ...command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
	} catch {
		return null;
	}
}

// Long words in the AI's home folder, such as keys and tokens, which no event may show
export function secretsInHome(): string[] {
	const found = inContainer(
		'sh',
		'-c',
		'find "$HOME" -path "$HOME/.cache" -prune -o -type f -size -64k \\( -name "*.json" -o -name "*.key" -o -name ".credentials*" -o -name "*.env" \\) -print0 | xargs -0 cat 2>/dev/null'
	);
	const words = new Set<string>();
	for (const word of (found ?? '').match(/[A-Za-z0-9_\-.]{24,}/g) ?? []) {
		// Long enough to be a secret, and not an ordinary path or name
		if (/[0-9]/.test(word) && /[A-Za-z]/.test(word) && !word.includes('/')) {
			words.add(word);
		}
	}
	return [...words];
}
