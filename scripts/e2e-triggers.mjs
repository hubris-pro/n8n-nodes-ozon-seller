// End-to-end run of both triggers through a real n8n against the real Ozon Seller API.
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD (see lib.mjs), OZON_KEY_FILE, POLL_WAIT_S (default 150).
//
// 1. Ozon Seller Poll Trigger, every event: a manual run, then an active workflow polling every minute;
//    no run may end in an error.
// 2. Ozon Seller Trigger: activation registers the n8n URL at Ozon (Ozon checks it with a PING first),
//    simulated events start the workflow, "Only Ozon IP Addresses" rejects this machine, deactivation
//    removes the URL. URLs of other services stay untouched.
import { api, BASE, deleteWorkflow, ensureCredential, login, ozonKeyFrom, sleep } from './lib.mjs';

const POLL_WAIT_S = Number(process.env.POLL_WAIT_S ?? 150);
const key = ozonKeyFrom('OZON_KEY_FILE');
await login();
const cred = await ensureCredential('Ozon e2e', key);
const creds = { ozonSellerApi: cred };

const report = [];
function check(name, ok, info = '') {
	report.push(ok);
	console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? `\n      ${info}` : ''}`);
}

async function ozon(path, body = {}) {
	const res = await fetch(`https://api-seller.ozon.ru${path}`, {
		method: 'POST',
		headers: {
			'Client-Id': key.clientId,
			'Api-Key': key.apiKey,
			'Content-Type': 'application/json',
		},
		body: JSON.stringify(body),
	});
	return { status: res.status, json: await res.json().catch(() => undefined) };
}

async function createWorkflow(name, nodes) {
	const r = await api('POST', '/rest/workflows', {
		name,
		nodes,
		connections: {},
		settings: { executionOrder: 'v1' },
	});
	if (!r.json?.data?.id)
		throw new Error(`workflow: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
	return r.json.data;
}

async function executionsOf(workflowId) {
	const filter = encodeURIComponent(JSON.stringify({ workflowId }));
	return (await api('GET', `/rest/executions?filter=${filter}&limit=50`)).json?.data?.results ?? [];
}

async function waitForExecution(workflowId, count) {
	for (let i = 0; i < 40; i++) {
		const list = await executionsOf(workflowId);
		if (list.length >= count && list.every((e) => !['running', 'new'].includes(e.status)))
			return list;
		await sleep(1500);
	}
	return executionsOf(workflowId);
}

async function executionItems(id) {
	const e = (await api('GET', `/rest/executions/${id}`)).json?.data;
	const data = typeof e?.data === 'string' ? unflat(e.data) : e?.data;
	const runs = Object.values(data?.resultData?.runData ?? {});
	const error = data?.resultData?.error;
	return {
		status: e?.status,
		items: (runs[0]?.[0]?.data?.main?.[0] ?? []).map((i) => i.json),
		error: error
			? `${error.message}${error.description ? ` | ${error.description}` : ''}`
			: undefined,
	};
}

/** n8n stores execution data in the "flatted" format. */
function unflat(text) {
	const input = JSON.parse(text);
	const seen = new Map();
	const revive = (value) => {
		if (typeof value === 'string' && /^\d+$/.test(value) && Number(value) < input.length)
			return resolve(Number(value));
		return value;
	};
	function resolve(index) {
		if (seen.has(index)) return seen.get(index);
		const raw = input[index];
		if (raw === null || typeof raw !== 'object') {
			seen.set(index, raw);
			return raw;
		}
		const out = Array.isArray(raw) ? [] : {};
		seen.set(index, out);
		for (const [k, v] of Object.entries(raw)) out[k] = revive(v);
		return out;
	}
	return resolve(0);
}

// ---------- 1. Poll trigger ----------
const EVENTS = [
	'newReview',
	'newQuestion',
	'newChatMessage',
	'newFbsShipment',
	'newFboShipment',
	'newReturn',
	'newCancellationRequest',
	'newDiscountRequest',
];
const PREMIUM = {
	newReview: /subscription|Review Management|Premium/i,
	newQuestion: /subscription|Premium Plus/i,
};
const pollNode = (event) => ({
	name: 'Ozon Poll',
	type: 'n8n-nodes-ozon-seller.ozonSellerPollTrigger',
	typeVersion: 1,
	position: [0, 0],
	parameters: { event, pollTimes: { item: [{ mode: 'everyMinute' }] } },
	credentials: creds,
});

for (const event of EVENTS) {
	const wf = await createWorkflow(`e2e ozon poll manual ${event}`, [pollNode(event)]);
	const run = await api('POST', `/rest/workflows/${wf.id}/run`, {
		workflowData: wf,
		triggerToStartFrom: { name: 'Ozon Poll' },
	});
	const execId = run.json?.data?.executionId;
	let result = { status: run.json?.data?.waitingForWebhook ? 'waiting' : 'none' };
	if (execId) {
		for (let i = 0; i < 40; i++) {
			await sleep(1500);
			result = await executionItems(execId);
			if (!['running', 'new'].includes(result.status)) break;
		}
	}
	const premiumRefusal = PREMIUM[event] && result.error && PREMIUM[event].test(result.error);
	check(
		`poll manual ${event}`,
		result.status === 'success' || (!execId && run.status === 200) || premiumRefusal,
		`run ${run.status}, execution ${result.status ?? '-'}, ${result.items?.length ?? 0} item(s)${result.error ? `, error: ${result.error}` : ''}${premiumRefusal ? ' (needs a subscription: expected)' : ''}`,
	);
	await deleteWorkflow(wf.id);
}

const active = [];
for (const event of EVENTS) {
	const wf = await createWorkflow(`e2e ozon poll active ${event}`, [pollNode(event)]);
	const r = await api('POST', `/rest/workflows/${wf.id}/activate`, { versionId: wf.versionId });
	const premium = !!PREMIUM[event];
	// n8n checks a poll trigger once on activation: an account without the subscription cannot activate it.
	const ok = r.status === 200 || (premium && PREMIUM[event].test(JSON.stringify(r.json)));
	check(
		`poll activate ${event}`,
		ok,
		`${r.status} ${r.status === 200 ? '' : JSON.stringify(r.json).slice(0, 250)}`,
	);
	if (r.status === 200) active.push({ event, wf, premium });
}
console.log(`waiting ${POLL_WAIT_S} s for the active poll triggers…`);
await sleep(POLL_WAIT_S * 1000);
for (const { event, wf, premium } of active) {
	const errors = (await executionsOf(wf.id)).filter((e) => e.status === 'error');
	const activationError = (await api('GET', `/rest/active-workflows/error/${wf.id}`)).json?.data;
	// Without the subscription n8n reports the refusal as an activation error: that is the expected answer.
	const refused =
		premium && activationError && PREMIUM[event].test(JSON.stringify(activationError));
	check(
		`poll active ${event}: no failed polls`,
		errors.length === 0 && (!activationError || refused),
		activationError
			? `${refused ? '(needs a subscription: expected) ' : ''}${JSON.stringify(activationError).slice(0, 200)}`
			: `${errors.length} error execution(s)`,
	);
	await api('POST', `/rest/workflows/${wf.id}/deactivate`, {});
	await deleteWorkflow(wf.id);
}

// ---------- 2. Push trigger ----------
const otherUrls = async () =>
	((await ozon('/v1/notification/list')).json?.urls ?? [])
		.filter((u) => !u.url.startsWith(BASE))
		.map((u) => `${u.url}:${[...(u.types ?? []).map((t) => t.type ?? t)].sort().join(',')}`)
		.sort()
		.join('|');
const ourUrls = async () =>
	((await ozon('/v1/notification/list')).json?.urls ?? []).filter((u) => u.url.startsWith(BASE));
/** Ozon lists types as `{ type, description }`. */
const typeNames = (u) => (u.types ?? []).map((t) => t.type ?? t);

/** Ozon's list shows a change only after a few seconds. */
async function waitForUrls(cond) {
	let list = [];
	for (let i = 0; i < 30; i++) {
		list = await ourUrls();
		if (cond(list)) return list;
		await sleep(2000);
	}
	return list;
}

const before = await otherUrls();
const webhookId = crypto.randomUUID();
const types = ['TYPE_NEW_MESSAGE', 'TYPE_NEW_POSTING', 'TYPE_STOCKS_CHANGED'];
const pushNode = (checkIp) => ({
	name: 'Ozon Push',
	type: 'n8n-nodes-ozon-seller.ozonSellerTrigger',
	typeVersion: 1,
	position: [0, 0],
	webhookId,
	parameters: { events: types, options: checkIp ? { checkIp: true } : {} },
	credentials: creds,
});
const wf = await createWorkflow('e2e ozon push', [pushNode(false)]);
let r = await api('POST', `/rest/workflows/${wf.id}/activate`, { versionId: wf.versionId });
check(
	'push activate (Ozon checks the URL with a PING)',
	r.status === 200,
	`${r.status} ${r.status === 200 ? '' : JSON.stringify(r.json).slice(0, 300)}`,
);
let ours = await waitForUrls((l) => l.length === 1);
check(
	'push: Ozon has our URL with the chosen types',
	ours.length === 1 && types.every((t) => typeNames(ours[0]).includes(t)),
	JSON.stringify(ours.map((u) => ({ url: u.url.replace(BASE, ''), types: typeNames(u) }))),
);

const url = `${BASE}/webhook/${webhookId}/webhook`;
const post = async (body) => {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	return { status: res.status, json: await res.json().catch(() => undefined) };
};
const ping = await post({ message_type: 'TYPE_PING', time: new Date().toISOString() });
check(
	'push: PING answered with version, name and time',
	ping.status === 200 && !!ping.json?.version && !!ping.json?.name && !!ping.json?.time,
	JSON.stringify(ping),
);
const event = {
	message_type: 'TYPE_NEW_POSTING',
	seller_id: 1,
	posting_number: '12345678-0001-1',
	products: [{ sku: 1, quantity: 1 }],
	warehouse_id: 1,
	in_process_at: new Date().toISOString(),
};
const sent = await post(event);
check(
	'push: event answered {result: true}',
	sent.status === 200 && sent.json?.result === true,
	JSON.stringify(sent),
);
const runs = await waitForExecution(wf.id, 1);
const last = runs[0] ? await executionItems(runs[0].id) : undefined;
check(
	'push: event started the workflow with event and receivedAt',
	last?.status === 'success' &&
		last.items[0]?.event === 'TYPE_NEW_POSTING' &&
		!!last.items[0]?.receivedAt &&
		last.items[0]?.posting_number === event.posting_number,
	JSON.stringify(last?.items?.[0] ?? last).slice(0, 250),
);
check('push: PING did not start the workflow', runs.length === 1, `${runs.length} execution(s)`);

// Only Ozon IP addresses: this machine is not Ozon.
r = await api('POST', `/rest/workflows/${wf.id}/deactivate`, {});
let full = (await api('GET', `/rest/workflows/${wf.id}`)).json.data;
ours = await waitForUrls((l) => l.length === 0);
check(
	'push: deactivation removed our URL at Ozon',
	ours.length === 0,
	JSON.stringify(ours.map((u) => u.url.replace(BASE, ''))),
);
const patched = await api('PATCH', `/rest/workflows/${wf.id}`, {
	...full,
	nodes: [pushNode(true)],
});
check(
	'push: switch "Only Ozon IP Addresses" on',
	patched.status === 200 && patched.json?.data?.nodes?.[0]?.parameters?.options?.checkIp === true,
	`${patched.status} ${patched.status === 200 ? '' : JSON.stringify(patched.json).slice(0, 200)}`,
);
r = await api('POST', `/rest/workflows/${wf.id}/activate`, {
	versionId: patched.json?.data?.versionId ?? full.versionId,
});
check(
	'push: activate again with "Only Ozon IP Addresses"',
	r.status === 200,
	`${r.status} ${r.status === 200 ? '' : JSON.stringify(r.json).slice(0, 300)}`,
);
const refused = await post(event);
check(
	'push: a request from a non-Ozon address is refused with 403',
	refused.status === 403,
	JSON.stringify(refused),
);
ours = await waitForUrls((l) => l.length === 1);
check(
	'push: reactivation registered our URL again',
	ours.length === 1,
	JSON.stringify(ours.map((u) => u.url.replace(BASE, ''))),
);

r = await api('POST', `/rest/workflows/${wf.id}/deactivate`, {});
check('push deactivate', r.status === 200, String(r.status));
ours = await waitForUrls((l) => l.length === 0);
check(
	'push: our URL removed at Ozon',
	ours.length === 0,
	JSON.stringify(ours.map((u) => u.url.replace(BASE, ''))),
);
check('push: URLs of other services untouched', (await otherUrls()) === before);
await deleteWorkflow(wf.id);

console.log(`\n${report.filter(Boolean).length}/${report.length} passed`);
if (report.some((ok) => !ok)) process.exitCode = 1;
