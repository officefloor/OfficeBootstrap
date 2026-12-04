// A stand in for a running container: answers on each published port, as
// OfficeAssistant does, until the stand in engine stops it.
//
//   node container.mjs <name> <image> <port...>

import { createServer } from 'node:http';

const [name, image, ...ports] = process.argv.slice(2);

for (const port of ports) {
	createServer((request, response) => {
		if (request.url === '/api/status') {
			response.writeHead(200, { 'Content-Type': 'application/json' });
			response.end(JSON.stringify({ name, image }));
			return;
		}
		response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
		response.end(`<!DOCTYPE html><title>${name}</title><h1>Stand in ${name}</h1><p id="image">${image}</p>`);
	}).listen(Number(port), '127.0.0.1');
}
