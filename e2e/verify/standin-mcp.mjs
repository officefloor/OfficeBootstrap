// A stand in for OfficeBuild's MCP server, for verifying an AI image.
//
// Speaks MCP's Streamable HTTP, answering each request as JSON, at /mcp. It
// offers OfficeBuild's build tool, records every call and gives a fixed answer,
// so nothing is really built.
//
//   GET    /record   The calls made, as { "calls": [ { "name", "arguments" } ] }
//   DELETE /record   Clears them
//
// Runs in a container on the AI's network, with no dependencies.

import { createServer } from 'node:http';

const PORT = Number(process.env.PORT ?? 7879);

const TOOLS = [
	{
		name: 'build',
		description: "Builds the application with Maven, running its tests when asked. Answers whether it passed.",
		inputSchema: {
			type: 'object',
			properties: { tests: { type: 'boolean', description: 'Whether to run the tests' } }
		}
	}
];

const BUILT = 'Built the application, with its tests passing.';

let calls = [];

function answer(response, status, body) {
	if (body === undefined) {
		response.writeHead(status);
		response.end();
		return;
	}
	response.writeHead(status, { 'content-type': 'application/json' });
	response.end(JSON.stringify(body));
}

function handle(message) {
	const result = (value) => ({ jsonrpc: '2.0', id: message.id, result: value });
	switch (message.method) {
		case 'initialize':
			return result({
				protocolVersion: message.params?.protocolVersion ?? '2025-06-18',
				capabilities: { tools: {} },
				serverInfo: { name: 'officebuild', version: 'standin' }
			});
		case 'ping':
			return result({});
		case 'tools/list':
			return result({ tools: TOOLS });
		case 'tools/call': {
			const name = message.params?.name;
			calls.push({ name, arguments: message.params?.arguments ?? {} });
			if (!TOOLS.some((tool) => tool.name === name)) {
				return result({ content: [{ type: 'text', text: `There is no tool ${name}.` }], isError: true });
			}
			return result({ content: [{ type: 'text', text: BUILT }], isError: false });
		}
		default:
			if (message.id === undefined) {
				// A notification, such as notifications/initialized
				return null;
			}
			return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Method not found' } };
	}
}

createServer((request, response) => {
	const path = new URL(request.url ?? '/', 'http://standin').pathname;
	if (path === '/record') {
		if (request.method === 'GET') {
			return answer(response, 200, { calls });
		}
		if (request.method === 'DELETE') {
			calls = [];
			return answer(response, 204);
		}
		return answer(response, 405);
	}
	if (path !== '/mcp') {
		return answer(response, 404);
	}
	if (request.method === 'DELETE') {
		return answer(response, 204);
	}
	if (request.method !== 'POST') {
		// No stream of server messages is offered
		return answer(response, 405);
	}
	const chunks = [];
	request.on('data', (chunk) => chunks.push(chunk));
	request.on('end', () => {
		let body;
		try {
			body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
		} catch {
			return answer(response, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
		}
		const replies = (Array.isArray(body) ? body : [body]).map(handle).filter((reply) => reply !== null);
		if (replies.length === 0) {
			return answer(response, 202);
		}
		answer(response, 200, Array.isArray(body) ? replies : replies[0]);
	});
}).listen(PORT, '0.0.0.0', () => console.log(`Stand in OfficeBuild answering on ${PORT}`));
