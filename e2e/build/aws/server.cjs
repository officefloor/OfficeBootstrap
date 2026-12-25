// Stands in for AWS's sign in for developer tools, for going live in the build
// test, as there is no AWS account. run.sh serves it on the test's network as
// signin.aws.test, with the Node of OfficeAssistant's image, and OfficeAssistant
// is told of it in OFFICEASSISTANT_AWS_SIGNIN.
//
// The AWS window OfficeAssistant opens loads its sign in page, which waits for
// the test to say the person signed in, then goes back to OfficeAssistant with
// a code, as AWS's does. OfficeAssistant then exchanges the code for a session.
// The session's keys are used only to ask the account plan, here, as AWS
// Emulator stands in for AWS otherwise. OfficeAssistant is told of it in
// OFFICEASSISTANT_AWS_ACCOUNT. The account starts on AWS's Free account plan,
// so going live stops until the test says the person upgraded it.
//
// Its page sets a cookie, as AWS's sign in remembers who signed in, and says
// whether it was sent back, so the test sees OfficeAssistant forget AWS's sign
// in after a root sign in.
//
// The test controls it on its published port:
//   POST /control/sign-in  the person signs in, so the waiting page goes back.
//                          With {"as":"root"}, as the account's root user, for
//                          the next session only, and the page after waits
//                          again. With {"as":"new"}, as the person of an
//                          account from AWS's new sign up, AccountFullAccessRole,
//                          until signed in otherwise
//   POST /control/reset    the next sign in waits again
//   POST /control/end-session  the session ends, as AWS's does once it lasted
//                          its most, so it is not renewed until the person
//                          signs in again, and the next sign in waits
//   POST /control/upgrade  the person upgrades the account to the Paid plan
//   GET  /control          how often it was opened, sessions given, the
//                          account plan, and how often it was asked
//   POST /control/state    sets all of that again, as a stage is restored, or
//                          with {"freePlans":3}, the CloudFront Free plans
//                          the account already has, or {"sessionSeconds":30},
//                          how long each session's keys last, or
//                          {"spent":{"actual":"3.22"}}, what AWS says was spent
//
// It also stands in for the account's costs, under /costs, as OfficeAssistant
// asks there of its Budget, its watch for unusual spending and its free
// allowances. The account has no Budget until OfficeAssistant makes one.
//
// Usage: node server.cjs
const http = require('node:http');

const PORT = 8080;
const CODE = 'stand-in-code';
const PRINCIPAL = 'arn:aws:iam::000000000000:user/person';
const ROOT = 'arn:aws:iam::000000000000:root';
const NEW_SIGN_UP = 'arn:aws:sts::000000000000:assumed-role/AccountFullAccessRole/person';

const state = {
	signedIn: false, opened: 0, sessions: 0, accountPlan: 'FREE', planAsked: 0,
	asRoot: false, asNew: false, rootSessions: 0, revoked: 0, cookieSent: [], ended: false, freePlans: 0, sessionSeconds: 3600,
	budget: null, emails: [], watched: [], spent: null, history: [], allowances: []
};

function send(response, status, type, content) {
	response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
	response.end(content);
}

function json(response, status, value) {
	send(response, status, 'application/json', JSON.stringify(value));
}

function base64url(value) {
	return Buffer.from(JSON.stringify(value)).toString('base64url');
}

// The page in the AWS window, going back once the test says the person signed in
function signInPage(query) {
	const back = new URL(query.get('redirect_uri'));
	back.searchParams.set('code', CODE);
	back.searchParams.set('state', query.get('state') ?? '');
	return `<!doctype html>
<html lang="en">
<head><meta charset="UTF-8"><title>Sign in to AWS</title></head>
<body><main><h1>Sign in to AWS</h1><p>Stand in for AWS's sign in.</p></main>
<script>
const back = ${JSON.stringify(back.toString())};
async function wait() {
	const answer = await fetch('/control').then((response) => response.json()).catch(() => ({}));
	if (answer.signedIn) {
		location.href = back;
	} else {
		setTimeout(wait, 300);
	}
}
wait();
</script>
</body>
</html>
`;
}

function body(request) {
	return new Promise((resolve) => {
		const chunks = [];
		request.on('data', (chunk) => chunks.push(chunk));
		request.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
	});
}

// The account's costs, as AWS answers each operation. Null when it has no Budget
function costs(operation, input) {
	const same = (notification) => (each) => each.Notification.NotificationType === notification.NotificationType
		&& each.Notification.Threshold === notification.Threshold;
	switch (operation) {
		case 'DescribeBudget':
			return state.budget && { Budget: { ...state.budget, ...(state.spent && { CalculatedSpend: {
				ActualSpend: { Amount: state.spent.actual, Unit: 'USD' },
				ForecastedSpend: { Amount: state.spent.forecast, Unit: 'USD' }
			} }) } };
		case 'CreateBudget':
			state.budget = input.Budget;
			state.emails = input.NotificationsWithSubscribers;
			return {};
		case 'UpdateBudget':
			state.budget = input.NewBudget;
			return {};
		case 'DescribeNotificationsForBudget':
			return { Notifications: state.emails.map((each) => each.Notification) };
		case 'DescribeSubscribersForNotification':
			return { Subscribers: state.emails.find(same(input.Notification)).Subscribers };
		case 'CreateNotification':
			state.emails.push({ Notification: input.Notification, Subscribers: input.Subscribers });
			return {};
		case 'DeleteNotification':
			state.emails = state.emails.filter((each) => !same(input.Notification)(each));
			return {};
		case 'CreateSubscriber':
			state.emails.find(same(input.Notification)).Subscribers.push(input.Subscriber);
			return {};
		case 'DeleteSubscriber': {
			const emailed = state.emails.find(same(input.Notification));
			emailed.Subscribers = emailed.Subscribers.filter((each) => each.Address !== input.Subscriber.Address);
			return {};
		}
		case 'DescribeBudgetPerformanceHistory':
			return { BudgetPerformanceHistory: { BudgetedAndActualAmountsList: state.history.map((each) => ({
				ActualAmount: { Amount: each.spent, Unit: 'USD' }, TimePeriod: { Start: Date.parse(each.month) / 1000 }
			})) } };
		case 'GetAnomalySubscriptions':
			return { AnomalySubscriptions: state.watched };
		case 'GetAnomalyMonitors':
			return { AnomalyMonitors: [] };
		case 'CreateAnomalyMonitor':
			return { MonitorArn: 'arn:aws:ce::000000000000:anomalymonitor/stand-in' };
		case 'CreateAnomalySubscription':
			state.watched.push({ ...input.AnomalySubscription, SubscriptionArn: 'arn:aws:ce::000000000000:anomalysubscription/stand-in' });
			return { SubscriptionArn: 'arn:aws:ce::000000000000:anomalysubscription/stand-in' };
		case 'UpdateAnomalySubscription':
			Object.assign(state.watched.find((each) => each.SubscriptionArn === input.SubscriptionArn), { Subscribers: input.Subscribers });
			return { SubscriptionArn: input.SubscriptionArn };
		case 'GetAccountPlanState':
			return { accountId: '000000000000', accountPlanType: state.accountPlan, accountPlanStatus: 'ACTIVE' };
		case 'GetFreeTierUsage':
			return { freeTierUsages: state.allowances };
		default:
			throw new Error(`Not stood in for: ${operation}`);
	}
}

http
	.createServer(async (request, response) => {
		const url = new URL(request.url, `http://${request.headers.host}`);
		if (request.method === 'GET' && url.pathname === '/v1/authorize') {
			state.opened++;
			state.cookieSent.push((request.headers.cookie ?? '').includes('aws-signin=remembered'));
			response.setHeader('Set-Cookie', 'aws-signin=remembered; Path=/; HttpOnly');
			send(response, 200, 'text/html; charset=utf-8', signInPage(url.searchParams));
		} else if (request.method === 'POST' && url.pathname === '/v1/token') {
			// The code exchanged, as AWS's CreateOAuth2Token answers
			const input = JSON.parse((await body(request)) || '{}');
			const tokenInput = input.tokenInput ?? input;
			if (tokenInput.grantType === 'authorization_code' && tokenInput.code !== CODE) {
				json(response, 400, { error: 'invalid_grant', message: 'Not the code given' });
				return;
			}
			if (tokenInput.grantType === 'refresh_token' && state.ended) {
				// The session ended, so it is not renewed, as AWS refuses once it lasted its most
				json(response, 401, { error: 'AccessDeniedException', message: 'The session ended' });
				return;
			}
			if (tokenInput.grantType === 'authorization_code') {
				state.ended = false;
			}
			state.sessions++;
			let principal = state.asNew ? NEW_SIGN_UP : PRINCIPAL;
			if (tokenInput.grantType === 'authorization_code' && state.asRoot) {
				// Root for this session only, and the next sign in waits for the person
				principal = ROOT;
				state.asRoot = false;
				state.signedIn = false;
				state.rootSessions++;
			}
			const identity = `${base64url({ alg: 'none' })}.${base64url({ sub: principal })}.signature`;
			json(response, 200, {
				accessToken: { accessKeyId: 'ASIA-STAND-IN', secretAccessKey: 'stand-in', sessionToken: 'stand-in' },
				tokenType: 'aws_sigv4',
				expiresIn: state.sessionSeconds,
				refreshToken: `refresh-${state.sessions}`,
				idToken: identity
			});
		} else if (request.method === 'POST' && url.pathname.startsWith('/costs')) {
			const answer = costs(request.headers['x-amz-target'].split('.').pop(), JSON.parse((await body(request)) || '{}'));
			json(response, answer ? 200 : 400, answer ?? { __type: 'NotFoundException', message: 'No budget' });
		} else if (request.method === 'POST' && request.headers['x-amz-target'] === 'AWSFreeTierService.GetAccountPlanState') {
			// The account plan, as AWS's Free Tier API answers
			await body(request);
			state.planAsked++;
			json(response, 200, { accountId: '000000000000', accountPlanType: state.accountPlan, accountPlanStatus: 'ACTIVE' });
		} else if (request.method === 'POST' && url.pathname === '/v1/ListSubscriptions') {
			// The CloudFront Free plans the account has, none unless the test says,
			// so room for another
			await body(request);
			json(response, 200, { subscriptionSummaries: Array.from({ length: state.freePlans }, (_, at) => ({
				subscriptionArn: `arn:aws:pricingplanmanager::000000000000:subscription/free-${at}`,
				planFamily: 'CloudFront', planTier: 'FREE', status: 'ACTIVE'
			})) });
		} else if (request.method === 'POST' && url.pathname === '/control/upgrade') {
			state.accountPlan = 'PAID';
			json(response, 200, state);
		} else if (request.method === 'POST' && url.pathname === '/v1/revoke') {
			await body(request);
			state.revoked++;
			send(response, 200, 'application/json', '{}');
		} else if (request.method === 'POST' && url.pathname === '/control/sign-in') {
			const given = JSON.parse((await body(request)) || '{}');
			state.asRoot = given.as === 'root';
			state.asNew = given.as === 'new';
			state.signedIn = true;
			json(response, 200, state);
		} else if (request.method === 'POST' && url.pathname === '/control/end-session') {
			state.ended = true;
			state.signedIn = false;
			json(response, 200, state);
		} else if (request.method === 'POST' && url.pathname === '/control/reset') {
			state.signedIn = false;
			json(response, 200, state);
		} else if (request.method === 'POST' && url.pathname === '/control/state') {
			const given = JSON.parse((await body(request)) || '{}');
			// Not ended, nor anything else only some tests set, unless given, as
			// saves made before these were kept do not say
			state.ended = false;
			state.freePlans = 0;
			state.sessionSeconds = 3600;
			Object.assign(state, { budget: null, emails: [], watched: [], spent: null, history: [], allowances: [] });
			for (const key of Object.keys(state)) {
				if (key in given) {
					state[key] = given[key];
				}
			}
			json(response, 200, state);
		} else if (request.method === 'GET' && url.pathname === '/control') {
			json(response, 200, state);
		} else {
			send(response, 404, 'text/plain', 'Not found');
		}
	})
	.listen(PORT, () => console.log(`Stand in for AWS's sign in on ${PORT}`));
