// Stands in for sites on the internet, for the web window in the build test:
// the person's own shop, bloom.test, and a site of reviews it links to,
// reviews.test. run.sh serves both from one container on the test's network,
// each a name of the container, with the Node of OfficeAssistant's image.
//
// The shop has its logo, a flyer that is an SVG, and an account to sign in to.
// Signing in keeps a cookie for a year, as a site keeping a person signed in
// does, so it is kept in the web window's profile after a restart.
//
// Usage: node server.cjs
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const PORT = 8080;
const USER = 'sam';
const PASSWORD = 'grow-something';
const COOKIE = 'bloom-session';
// Only this run's sign ins are known
const SESSION = randomUUID();

function page(title, body) {
	return `<!doctype html>
<html lang="en">
<head><meta charset="UTF-8"><title>${title}</title></head>
<body><main>${body}</main></body>
</html>
`;
}

function send(response, status, type, content, headers = {}) {
	response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', ...headers });
	response.end(content);
}

function html(response, title, body, headers = {}) {
	send(response, 200, 'text/html; charset=utf-8', page(title, body), headers);
}

function file(response, name, type) {
	send(response, 200, type, fs.readFileSync(path.join(__dirname, name)));
}

function signedIn(request) {
	return (request.headers.cookie ?? '').split(';').some((cookie) => cookie.trim() === `${COOKIE}=${SESSION}`);
}

const SIGN_IN = `<h1>Sign in</h1>
<form method="post" action="/account">
<label>User name <input name="username" autocomplete="username"></label>
<label>Password <input name="password" type="password" autocomplete="current-password"></label>
<button type="submit">Sign in</button>
</form>`;

function shop(request, response, url) {
	if ((request.method === 'GET') && (url.pathname === '/')) {
		return html(response, 'Bloom Flowers', `<h1>Bloom Flowers</h1>
<img src="/logo.png" alt="Bloom Flowers logo" width="64" height="64">
<p>Fresh flowers, delivered across town.</p>
<img src="/flyer.svg" alt="Opening hours flyer" width="120" height="60">
<p><a href="http://reviews.test:${PORT}/">Read our reviews</a></p>
<p><a href="/account">Your account</a></p>`);
	}
	if ((request.method === 'GET') && (url.pathname === '/logo.png')) {
		return file(response, 'logo.png', 'image/png');
	}
	if ((request.method === 'GET') && (url.pathname === '/flyer.svg')) {
		return file(response, 'flyer.svg', 'image/svg+xml');
	}
	if ((request.method === 'GET') && (url.pathname === '/account')) {
		return signedIn(request)
			? html(response, 'Your account', `<h1>Your account</h1><p>Signed in as ${USER}</p>`)
			: html(response, 'Sign in', SIGN_IN);
	}
	if ((request.method === 'POST') && (url.pathname === '/account')) {
		let body = '';
		request.on('data', (part) => {
			body += part;
		});
		request.on('end', () => {
			const form = new URLSearchParams(body);
			if ((form.get('username') === USER) && (form.get('password') === PASSWORD)) {
				send(response, 303, 'text/plain', '', {
					Location: '/account',
					'Set-Cookie': `${COOKIE}=${SESSION}; Max-Age=31536000; Path=/; HttpOnly; SameSite=Lax`
				});
			} else {
				html(response, 'Sign in', `<p>That user name and password do not match.</p>${SIGN_IN}`);
			}
		});
		return;
	}
	send(response, 404, 'text/plain', 'Not found');
}

function reviews(request, response, url) {
	if ((request.method === 'GET') && (url.pathname === '/')) {
		return html(response, 'Reviews of Bloom Flowers', `<h1>Reviews of Bloom Flowers</h1>
<p>Lovely flowers, and on time. Five stars.</p>
<p><a href="http://bloom.test:${PORT}/">Bloom Flowers</a></p>`);
	}
	send(response, 404, 'text/plain', 'Not found');
}

http.createServer((request, response) => {
	const url = new URL(request.url, `http://${request.headers.host}`);
	switch (url.hostname) {
	case 'bloom.test':
		return shop(request, response, url);
	case 'reviews.test':
		return reviews(request, response, url);
	default:
		return send(response, 404, 'text/plain', 'Not found');
	}
}).listen(PORT, () => {
	process.stdout.write(`Serving the stand in sites on ${PORT}\n`);
});
