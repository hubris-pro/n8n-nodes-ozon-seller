// End-to-end run of the Ozon nodes through a real n8n against the real Ozon Seller API.
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD (see lib.mjs), OZON_KEY_FILE (two lines: Client ID,
// API key), ONLY (optional regular expression over "node resource.operation"), PAUSE_MS.
//
// Runs every operation that only reads, in all four nodes. Required fields are filled from IDs the
// script finds first in the account (products, shipments, warehouses, chats, …); an operation whose
// required fields it cannot fill is reported as SKIP. Nothing is ever written to the account.
import { readFileSync } from 'node:fs';
import { ensureCredential, login, ozonKeyFrom, ozonNode, runChain, sleep, testCredential } from './lib.mjs';

const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 400);
const NODES = ['ozonSeller', 'ozonOrders', 'ozonSupply', 'ozonFinance'];
const catalog = (node) => JSON.parse(readFileSync(new URL(`../nodes/shared/catalog/${node}.json`, import.meta.url), 'utf8'));

const key = ozonKeyFrom('OZON_KEY_FILE');
await login();
const cred = await ensureCredential('Ozon e2e', key);
const creds = { ozonSellerApi: cred };

const report = [];
function record(name, verdict, detail) {
	report.push({ name, verdict, detail });
	console.log(`${verdict.padEnd(5)} ${name}\n      ${detail}`);
}

{
	const result = await testCredential(cred, key);
	record('credential test (/v1/roles)', result?.status === 'OK' ? 'PASS' : 'FAIL', JSON.stringify(result).slice(0, 200));
}

async function run(node, resource, operation, params = {}) {
	const r = await runChain(`e2e ozon ${node} ${resource}.${operation}`, [
		ozonNode(node, 'Ozon', { resource, operation, ...params }, creds),
	]);
	return r.results.Ozon ?? { error: { message: r.error ?? 'no result' } };
}

// ---------- IDs from the account ----------
const ctx = {};
const firstOf = async (node, resource, operation, params, pick) => {
	const res = await run(node, resource, operation, { returnAll: false, limit: 5, ...params });
	const json = res?.items?.[0]?.json;
	if (json) Object.assign(ctx, pick(json));
	await sleep(PAUSE_MS);
};
const since = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString();
const to = new Date().toISOString();
await firstOf('ozonSeller', 'product', 'getAll', {}, (j) => ({ product_id: j.product_id, offer_id: j.offer_id }));
/** Parameter name of a field of an operation, by its body path. */
const fieldName = (node, resource, operation, path) =>
	catalog(node).operations.find((o) => o.resource === resource && o.value === operation).fields.find((f) => f.path === path).name;
await firstOf('ozonSeller', 'product', 'getDetails', { additionalFields: { [fieldName('ozonSeller', 'product', 'getDetails', 'product_id')]: String(ctx.product_id ?? '') } }, (j) => ({ sku: j.sku ?? j.sources?.[0]?.sku }));
await firstOf('ozonSupply', 'warehouse', 'getAll', {}, (j) => ({ warehouse_id: j.warehouse_id }));
await firstOf('ozonOrders', 'fbsPosting', 'getAll', { [fieldName('ozonOrders', 'fbsPosting', 'getAll', 'filter.since')]: since, [fieldName('ozonOrders', 'fbsPosting', 'getAll', 'filter.to')]: to }, (j) => ({ posting_number: j.posting_number, order_id: j.order_id }));
await firstOf('ozonSeller', 'chat', 'getAll', {}, (j) => ({ chat_id: j.chat?.chat_id }));
await firstOf('ozonSeller', 'review', 'getAll', {}, (j) => ({ review_id: j.id }));
await firstOf('ozonSeller', 'question', 'getAll', {}, (j) => ({ question_id: j.id, question_sku: j.sku }));
console.log(`IDs found: ${Object.keys(ctx).filter((k) => ctx[k] !== undefined).join(', ') || 'none'}`);

// ---------- Values for required fields, by field path ----------
function valueFor(field) {
	const name = field.path.split('.').pop();
	const by = {
		product_id: ctx.product_id,
		offer_id: ctx.offer_id,
		sku: ctx.sku,
		skus: ctx.sku,
		warehouse_id: ctx.warehouse_id,
		posting_number: ctx.posting_number,
		chat_id: ctx.chat_id,
		review_id: ctx.review_id,
		question_id: ctx.question_id,
		order_id: ctx.order_id,
	}[name];
	if (field.type === 'dateTime') return /to$|end|_to/.test(field.path) ? to : since;
	if (field.type === 'options') return field.default;
	if (field.type === 'boolean') return false;
	if (by === undefined || by === null) return undefined;
	if (field.type === 'number') return Number(by);
	return String(by);
}

for (const node of NODES) {
	for (const op of catalog(node).operations) {
		const name = `${node} ${op.resource}.${op.value}`;
		if (op.write || op.custom) continue;
		if (ONLY && !ONLY.test(name)) continue;
		const params = {};
		let missing;
		for (const field of op.fields.filter((f) => f.required)) {
			const value = valueFor(field);
			if (value === undefined) {
				missing = field.path;
				break;
			}
			params[field.name] = value;
		}
		if (missing) {
			record(name, 'SKIP', `no value for required ${missing}`);
			continue;
		}
		if (op.page) Object.assign(params, { returnAll: false, limit: 3 });
		if (op.output) Object.assign(params, { downloadFile: false });
		const res = await run(node, op.resource, op.value, params);
		const text = res?.error ? `${res.error.message} | ${res.error.description ?? ''}` : '';
		const verdict = !res?.error
			? 'PASS'
			: /subscription|Premium/i.test(text)
				? 'PREM'
				: /role/i.test(text)
					? 'ROLE'
					: 'FAIL';
		record(name, verdict, res?.error ? text.slice(0, 300) : `${res.items.length} item(s) ${JSON.stringify(res.items[0]?.json ?? {}).slice(0, 160)}`);
		await sleep(PAUSE_MS);
	}
}

const count = (v) => report.filter((r) => r.verdict === v).length;
console.log(`\nPASS ${count('PASS')}  FAIL ${count('FAIL')}  PREM ${count('PREM')}  ROLE ${count('ROLE')}  SKIP ${count('SKIP')}`);
if (count('FAIL')) process.exitCode = 1;
