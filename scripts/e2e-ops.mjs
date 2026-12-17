// End-to-end run of the Ozon nodes through a real n8n against the real Ozon Seller API.
// Env: N8N_URL, N8N_E2E_EMAIL, N8N_E2E_PASSWORD (see lib.mjs), OZON_KEY_FILE (two lines: Client ID,
// API key), ONLY (optional regular expression over "node resource.operation"), PAUSE_MS.
//
// Runs every operation that only reads, in all four nodes. Required fields are filled first from IDs
// found in the account and in Ozon's directories (categories, clusters, warehouses, …), then with
// well-formed IDs of objects that do not exist. Verdicts:
//   PASS  Ozon answered with data (possibly an empty list);
//   NOTF  the ID was made up and Ozon answered "not found": the request itself was accepted;
//   PREM  the method needs a subscription the account does not have;
//   NODATA  Ozon answered "not found" for real parameters: the account has no such data (empty account);
//   ACCT  Ozon refuses the method for this account (role, country, contract, logistics scheme);
//   FAIL  anything else: a defect to look at.
// Nothing is ever written to the account.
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
	let result = await testCredential(cred, key);
	if (/too many/i.test(result?.message ?? '')) {
		await sleep(3000);
		result = await testCredential(cred, key);
	}
	record('credential test (/v1/roles)', result?.status === 'OK' ? 'PASS' : 'FAIL', JSON.stringify(result).slice(0, 200));
}

async function run(node, resource, operation, params = {}) {
	const r = await runChain(`e2e ozon ${node} ${resource}.${operation}`, [
		ozonNode(node, 'Ozon', { resource, operation, ...params }, creds),
	]);
	return r.results.Ozon ?? { error: { message: r.error ?? 'no result' } };
}

// ---------- IDs from the account and Ozon's directories (direct calls, read only) ----------
async function ozon(path, body = {}, method = 'POST') {
	for (let attempt = 0; attempt < 3; attempt++) {
		const res = await fetch(`https://api-seller.ozon.ru${path}`, {
			method,
			headers: { 'Client-Id': key.clientId, 'Api-Key': key.apiKey, 'Content-Type': 'application/json' },
			body: method === 'GET' ? undefined : JSON.stringify(body),
		});
		if (res.status === 429) {
			await sleep(1500);
			continue;
		}
		await sleep(PAUSE_MS);
		return res.ok ? res.json().catch(() => undefined) : undefined;
	}
	return undefined;
}

const ctx = {};
const put = (name, value) => {
	if (value !== undefined && value !== null && value !== '' && ctx[name] === undefined) ctx[name] = value;
};
{
	const products = await ozon('/v3/product/list', { filter: { visibility: 'ALL' }, limit: 5 });
	const p = products?.result?.items?.[0];
	put('product_id', p?.product_id);
	put('offer_id', p?.offer_id);
	if (p) {
		const info = await ozon('/v3/product/info/list', { product_id: [String(p.product_id)] });
		put('sku', info?.items?.[0]?.sources?.[0]?.sku ?? info?.items?.[0]?.sku);
	}
	const chats = await ozon('/v3/chat/list', { filter: { chat_status: 'ALL' }, limit: 5 });
	put('chat_id', chats?.chats?.[0]?.chat?.chat_id);

	// A leaf of the category tree with a dictionary attribute.
	const tree = await ozon('/v1/description-category/tree', { language: 'DEFAULT' });
	const leaves = [];
	const walk = (nodes, parent) => {
		for (const n of nodes ?? []) {
			if (n.type_id) leaves.push({ description_category_id: parent, type_id: n.type_id });
			walk(n.children, n.description_category_id ?? parent);
		}
	};
	walk(tree?.result);
	for (const leaf of leaves.slice(0, 15)) {
		const attrs = await ozon('/v1/description-category/attribute', { ...leaf, language: 'DEFAULT' });
		const attr = attrs?.result?.find((a) => a.dictionary_id > 0);
		if (attr) {
			Object.assign(ctx, leaf, { attribute_id: attr.id });
			break;
		}
	}

	const clusters = await ozon('/v1/cluster/list', { cluster_type: 'CLUSTER_TYPE_OZON' });
	const cluster = clusters?.clusters?.[0];
	put('cluster_id', cluster?.id);
	put('macrolocal_cluster_id', cluster?.macrolocal_cluster_id ?? cluster?.id);
	const ozonWarehouses = await ozon('/v1/warehouse/ozon/list', { warehouse_types: ['FULL_FILLMENT'] });
	put('ozon_warehouse_id', ozonWarehouses?.warehouses?.[0]?.warehouse_id);
	const warehouses = await ozon('/v2/warehouse/list', {});
	put('warehouse_id', warehouses?.warehouses?.[0]?.warehouse_id ?? warehouses?.result?.[0]?.warehouse_id);
	const strategies = await ozon('/v1/pricing-strategy/list', { page: 1, limit: 10 });
	put('strategy_id', strategies?.strategies?.[0]?.id);
	const actions = await ozon('/v1/actions', undefined, 'GET');
	put('action_id', actions?.result?.[0]?.id);
	const ratings = await ozon('/v1/rating/summary', {});
	put('rating', ratings?.groups?.[0]?.items?.[0]?.rating);
	const provinces = await ozon('/v1/fbp/draft/drop-off/province/list', {});
	put('province_uuid', provinces?.provinces?.[0]?.province_uuid ?? provinces?.provinces?.[0]?.uuid);
}
console.log(`IDs found: ${Object.keys(ctx).join(', ') || 'none'}`);

// ---------- Values for required fields ----------
const DAY = 24 * 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const ymd = (ms) => iso(ms).slice(0, 10);
const lastMonth = (() => {
	const d = new Date(now);
	d.setUTCDate(1);
	d.setUTCMonth(d.getUTCMonth() - 1);
	return d;
})();
const FAKE_UUID = '3fa85f64-5717-4562-b3fc-2c963f66afa6';

/** Made-up but well-formed values: Ozon must answer "not found", not "invalid request". */
const FAKE = {
	posting_number: '12345678-0001-1',
	posting_numbers: '12345678-0001-1',
	order_number: '12345678-0001',
	order_id: 100000001,
	order_ids: '100000001',
	review_id: FAKE_UUID,
	question_id: FAKE_UUID,
	operation_id: FAKE_UUID,
	file_uuid: FAKE_UUID,
	bundle_id: FAKE_UUID,
	bundle_ids: FAKE_UUID,
	province_uuid: FAKE_UUID,
	receipt_id: FAKE_UUID,
	strategy_id: FAKE_UUID,
	code: FAKE_UUID,
	barcode: '%101%123456789',
	certificate_number: '100000001',
	product_id: 100000001,
	product_ids: '100000001',
	offer_id: 'e2e-missing-offer',
	sku: 100000001,
	skus: '100000001',
	discounted_skus: '100000001',
	warehouse_id: 100000001,
	warehouse_ids: '100000001',
	supply_id: 100000001,
	supply_ids: '100000001',
	draft_id: 100000001,
	carriage_id: 100000001,
	container_id: 100000001,
	container_ids: '100000001',
	map_point_ids: '100000001',
	delivery_method_id: 100000001,
	drop_off_point_id: 100000001,
	giveout_id: 100000001,
	return_id: 100000001,
	task_id: 100000001,
	certificate_id: 100000001,
	id: 100000001,
	child_attribute_id: 100000001,
	parent_attribute_id: 100000001,
	action_id: 100000001,
};

/**
 * Values for methods that need one of several optional fields ("sku or offer_id"), by body path; they
 * are filled whether the field is required or optional.
 */
const EXTRA = {
	'/v1/product/info/stocks-by-warehouse/fbo': { skus: () => idFor('skus') },
	'/v2/product/info/stocks-by-warehouse/fbs': { sku: () => idFor('sku') },
	'/v1/product/info/description': { product_id: () => idFor('product_id') },
	'/v3/product/info/list': { product_id: () => idFor('product_id') },
	'/v1/review/comment/list': { review_id: () => idFor('review_id') },
	'/v1/analytics/data': { dimension: () => ['day'] },
	'/v4/posting/fbs/unfulfilled/list': { 'filter.cutoff_from': () => iso(now - 7 * DAY), 'filter.cutoff_to': () => iso(now + 7 * DAY) },
};

/** Value by the last key of the body path; ctx (real IDs) wins over FAKE. */
function idFor(path) {
	const name = path.split('.').pop();
	const real = {
		sku: ctx.sku,
		skus: ctx.sku,
		action_id: ctx.action_id,
		description_category_id: ctx.description_category_id,
		type_id: ctx.type_id,
		attribute_id: ctx.attribute_id,
		macrolocal_cluster_to_ids: ctx.macrolocal_cluster_id,
		cluster_id: ctx.cluster_id,
		ratings: ctx.rating,
		strategy_id: ctx.strategy_id,
		province_uuid: ctx.province_uuid,
		warehouse_id: ctx.warehouse_id,
		warehouse_ids: ctx.warehouse_id,
	}[name];
	return real ?? ctx[name] ?? FAKE[name];
}

function valueFor(field, op) {
	const path = field.path;
	const override = EXTRA[op?.path]?.[path];
	if (override !== undefined) return override();
	const name = path.split('.').pop();
	const isEnd = /(^|_)(to|end|till)$|_to$|interval_end/.test(name);
	if (field.type === 'boolean') return false;
	if (field.type === 'options') return field.default;
	if (field.type === 'multiOptions') return [field.options?.[0]?.value];
	if (name === 'auto_add_date') return iso(now + DAY);
	if (field.type === 'dateTime') {
		if (field.dateOnly) return isEnd ? ymd(now - DAY) : ymd(now - 7 * DAY);
		if (/interval|timeslot/.test(name)) return isEnd ? iso(now + 7 * DAY) : iso(now + DAY);
		return isEnd ? iso(now) : iso(now - 7 * DAY);
	}
	if (name === 'date' && field.type === 'string') return iso(lastMonth.getTime()).slice(0, 7);
	// A day of the last 32 days when the method asks for one, else the last month.
	const period = op?.fields.some((f) => f.path === 'day') ? new Date(now - 2 * DAY) : lastMonth;
	if (name === 'year') return period.getUTCFullYear();
	if (name === 'month') return period.getUTCMonth() + 1;
	if (name === 'day') return period.getUTCDate();
	if (field.type === 'string' && /(^|_)(from|to)$|^date_(from|to)$/.test(name)) {
		return isEnd ? ymd(now + 6 * DAY) : ymd(now);
	}
	if (/^(limit|count|page_size|limit_by_sku)$/.test(name)) return field.type === 'string' ? '10' : 10;
	if (name === 'latitude') return 55.7558;
	if (name === 'longitude') return 37.6173;
	if (name === 'country_code') return 'RU';
	if (name === 'text' || name === 'search' || name === 'value') return 'платье';
	if (name === 'url') return 'https://example.com/ozon-e2e';
	if (name === 'client_phone') return '+79990000000';
	if (name === 'sort_type') return 'sort';
	if (name === 'metrics') return 'ordered_units';
	if (field.type === 'fixedCollection') {
		const item = {};
		const children = field.children ?? [];
		const wanted = children.some((c) => c.itemRequired) ? children.filter((c) => c.itemRequired) : children;
		for (const child of wanted) {
			const value = valueFor(child, op);
			if (value !== undefined) item[child.name] = value;
		}
		return { items: [item] };
	}
	if (field.type === 'json') return JSON.stringify(field.example ?? (field.jsonKind === 'array' ? [] : {}));
	const id = idFor(path);
	if (id === undefined) return undefined;
	if (field.type === 'number') return Number.isFinite(Number(id)) ? Number(id) : 100000001;
	return String(id);
}

/** Ozon's ways to say an object does not exist. */
const NOT_FOUND =
	/not[ _]?found|не найден|не существует|not exist|no such|cant find|has not returned|no \w+ \w* ?found|doesn't belong|don't belong|product creation incomplete/i;

/**
 * What Ozon answers for a made-up ID where it gives no "not found" text, checked by hand with direct
 * calls (a real ID gives data): path → [regular expression of the error, verdict, note].
 */
const KNOWN = {
	'/v1/assembly/carriage/posting/list': [/INVALID_ARGUMENT/, 'NOTF', 'unknown carriage'],
	'/v1/assembly/carriage/product/list': [/INVALID_ARGUMENT/, 'NOTF', 'unknown carriage'],
};

/** The value of this field is one of the made-up IDs. */
const madeUp = (field) => {
	const name = field.path.split('.').pop();
	return FAKE[name] !== undefined && String(idFor(field.path)) === String(FAKE[name]);
};

for (const node of NODES) {
	for (const op of catalog(node).operations) {
		const name = `${node} ${op.resource}.${op.value}`;
		if (op.write || op.custom) continue;
		if (ONLY && !ONLY.test(name)) continue;
		const params = {};
		let missing;
		let fake = false;
		const wanted = op.fields.filter((f) => f.required || EXTRA[op.path]?.[f.path]);
		for (const field of wanted) {
			const value = valueFor(field, op);
			if (value === undefined) {
				missing = field.path;
				break;
			}
			if (madeUp(field)) fake = true;
			if (field.group) params[field.group] = { ...(params[field.group] ?? {}), [field.name]: value };
			else params[field.name] = value;
		}
		if (missing) {
			record(name, 'SKIP', `no value for required ${missing}`);
			continue;
		}
		if (op.page) Object.assign(params, { returnAll: false, limit: 3 });
		if (op.output) Object.assign(params, { downloadFile: false });
		const res = await run(node, op.resource, op.value, params);
		const text = res?.error ? `${res.error.message} | ${res.error.description ?? ''}` : '';
		const known = KNOWN[op.path];
		const verdict = !res?.error
			? 'PASS'
			: known && known[0].test(text)
				? known[1]
			: /subscription|Premium/i.test(text)
				? 'PREM'
				: /role for this method|not allowed|access denied|country|contract not found/i.test(text)
					? 'ACCT'
					: NOT_FOUND.test(text)
						? fake
							? 'NOTF'
							: 'NODATA'
						: 'FAIL';
		record(
			name,
			verdict,
			res?.error
				? `${fake ? '[made-up ID] ' : ''}${known && known[0].test(text) ? `(${known[2]}) ` : ''}${text.slice(0, 300)}`
				: `${res.items.length} item(s) ${JSON.stringify(res.items[0]?.json ?? {}).slice(0, 160)}`,
		);
		await sleep(PAUSE_MS);
	}
}

const verdicts = ['PASS', 'NOTF', 'NODATA', 'PREM', 'ACCT', 'SKIP', 'FAIL'];
const count = (v) => report.filter((r) => r.verdict === v).length;
console.log(`\n${verdicts.map((v) => `${v} ${count(v)}`).join('  ')}`);
if (count('FAIL')) process.exitCode = 1;
