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
import {
	ensureCredential,
	login,
	ozonKeyFrom,
	ozonNode,
	runChain,
	sleep,
	testCredential,
} from './lib.mjs';

const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
// MODE=write runs the operations that change data, with made-up IDs only: Ozon must refuse them with
// "not found". Methods that create something without referring to an existing object are left to
// e2e-scenarios.mjs, which cleans up after itself.
const WRITE = process.env.MODE === 'write' || process.env.MODE === 'creates';
// MODE=creates runs the CREATES methods that e2e-scenarios.mjs does not cover, with made-up data that
// Ozon must refuse (an unknown offer, delivery method or SKU) or that the account cannot use.
const CREATES_MODE = process.env.MODE === 'creates';
const COVERED = new Set([
	'/v1/notification/set', // e2e-triggers.mjs
	'/v3/product/import', // e2e-scenarios.mjs
	'/v1/warehouse/fbs/create',
	'/v1/pricing-strategy/create',
	'/v1/returns/settings/utilization/update',
	'/v1/posting/global/etgb',
	...['voucher', 'discount-with-condition', 'discount', 'installment', 'multi-level-discount'].map(
		(k) => `/v1/seller-actions/create/${k}`,
	),
	// Not run: a polygon can be deleted only through a warehouse delivery method, which a seller of digital
	// goods cannot have; a giveout barcode reset and a certificate need the owner's consent.
	'/v1/polygon/create',
	'/v1/return/giveout/barcode-reset',
	'/v2/product/certificate/create',
]);
// MODE=reports creates every report Ozon offers, waits for it and downloads the file.
const REPORTS = process.env.MODE === 'reports';
const CREATES = new Set([
	'/v1/posting/global/etgb',
	'/v1/carriage/create',
	'/v2/order/create',
	'/v1/returns/settings/utilization/update',
	'/v1/return/giveout/barcode-reset',
	'/v2/product/certificate/create',
	'/v1/notification/set',
	'/v1/product/import/prices',
	'/v3/product/import',
	'/v1/product/attributes/update',
	'/v1/seller-actions/create/voucher',
	'/v1/seller-actions/create/discount-with-condition',
	'/v1/seller-actions/create/discount',
	'/v1/seller-actions/create/installment',
	'/v1/seller-actions/create/multi-level-discount',
	'/v1/polygon/create',
	'/v2/cargoes/delete',
	'/v1/draft/multi-cluster/create',
	'/v1/draft/crossdock/create',
	'/v1/draft/direct/create',
	'/v1/warehouse/erfbs/aggregator/create',
	'/v1/warehouse/erfbs/non-integrated/create',
	'/v1/warehouse/fbs/create',
	'/v1/pricing-strategy/create',
]);
const PAUSE_MS = Number(process.env.PAUSE_MS ?? 400);
const NODES = ['ozonSeller', 'ozonOrders', 'ozonSupply', 'ozonFinance'];
const catalog = (node) =>
	JSON.parse(
		readFileSync(new URL(`../nodes/shared/catalog/${node}.json`, import.meta.url), 'utf8'),
	);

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
	record(
		'credential test (/v1/roles)',
		result?.status === 'OK' ? 'PASS' : 'FAIL',
		JSON.stringify(result).slice(0, 200),
	);
}

/** A Code node that outputs a small PDF in the binary field "data", for operations that upload a file. */
const FILE_NODE = {
	name: 'File',
	type: 'n8n-nodes-base.code',
	typeVersion: 2,
	parameters: {
		jsCode: `return [{ json: {}, binary: { data: { data: Buffer.from('%PDF-1.4 e2e').toString('base64'), mimeType: 'application/pdf', fileName: 'e2e.pdf' } } }];`,
	},
};

async function run(node, resource, operation, params = {}, withFile = false) {
	const r = await runChain(`e2e ozon ${node} ${resource}.${operation}`, [
		...(withFile ? [FILE_NODE] : []),
		ozonNode(node, 'Ozon', { resource, operation, ...params }, creds),
	]);
	return r.results.Ozon ?? { error: { message: r.error ?? 'no result' } };
}

// ---------- IDs from the account and Ozon's directories (direct calls, read only) ----------
async function ozon(path, body = {}, method = 'POST') {
	for (let attempt = 0; attempt < 3; attempt++) {
		const res = await fetch(`https://api-seller.ozon.ru${path}`, {
			method,
			headers: {
				'Client-Id': key.clientId,
				'Api-Key': key.apiKey,
				'Content-Type': 'application/json',
			},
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
	if (value !== undefined && value !== null && value !== '' && ctx[name] === undefined)
		ctx[name] = value;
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
		const attrs = await ozon('/v1/description-category/attribute', {
			...leaf,
			language: 'DEFAULT',
		});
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
	const ozonWarehouses = await ozon('/v1/warehouse/ozon/list', {
		warehouse_types: ['FULL_FILLMENT'],
	});
	put('ozon_warehouse_id', ozonWarehouses?.warehouses?.[0]?.warehouse_id);
	const warehouses = await ozon('/v2/warehouse/list', {});
	put(
		'warehouse_id',
		warehouses?.warehouses?.[0]?.warehouse_id ?? warehouses?.result?.[0]?.warehouse_id,
	);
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
	chat_id: FAKE_UUID,
	new_bundle_id: FAKE_UUID,
	gtin: '04600000000000',
	related_posting_numbers: '12345678-0001-1',
	number: '100000001',
	warehouseId: '100000001',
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

/** An EXTRA value that leaves the field out. */
const OMIT = Symbol('omit');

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
	...Object.fromEntries(
		['voucher', 'discount-with-condition', 'discount', 'installment', 'multi-level-discount'].map(
			(kind) => [
				`/v1/seller-actions/update/${kind}`,
				{
					'action_parameters.date_start': () => iso(now + 2 * DAY),
					'action_parameters.date_end': () => iso(now + 9 * DAY),
					'action_parameters.title': () => 'Тест',
					...(kind === 'multi-level-discount'
						? {
								'action_parameters.discount_levels': () => ({
									items: [
										{ orderAmount: 1000, discountValue: 5 },
										{ orderAmount: 2000, discountValue: 10 },
									],
								}),
							}
						: {}),
				},
			],
		),
	),
	// writes that need one of several optional fields
	'/v1/product/certificate/bind': { product_id: () => '100000001' },
	'/v1/product/certificate/unbind': { product_id: () => '100000001' },
	'/v1/cargoes/transport/bind': { cargoes_unbind_transport_cargoes: () => '100000001' },
	'/v2/review/change-status': { status: () => 'PROCESSED' },
	'/v1/warehouse/erfbs/update': { name: () => 'Тест' },
	'/v1/posting/fbs/pick-up-code/verify': { pickup_code: () => '123456' },
	'/v1/notification/update': { types: () => ['TYPE_NEW_MESSAGE'] },
	'/v2/product/pictures/import': {
		color_image: () => 'https://cdn1.ozone.ru/s3/multimedia-1-a/e2e.jpg',
	},
	'/v1/question/change-status': { status: () => 'PROCESSED' },
	'/v1/receipts/upload': { operation_type: () => 'COMMODITY' },
	'/v1/report/postings/create': { 'filter.delivery_schema': () => 'fbs' },
	'/v1/product/import/prices': {
		prices: () => ({ items: [{ offerId: FAKE.offer_id, price: '1000', oldPrice: '1200' }] }),
	},
	'/v2/cargoes/delete': { cargo_ids: () => '100000001' },
	...Object.fromEntries(
		['/v1/warehouse/erfbs/aggregator/create', '/v1/warehouse/erfbs/non-integrated/create'].map(
			(path) => [
				path,
				{
					...(path.includes('non-integrated')
						? {
								'delivery_method.return_settings.contact_days': () => 1,
								'delivery_method.courier_cutoff': () => 5,
							}
						: {}),
					// Ozon wants five to seven working days.
					'timetable_warehouse.working_days': () => ({
						items: ['MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY'].map((day) => ({
							day,
							from: '10:00',
							to: '18:00',
						})),
					}),
					'timetable_warehouse.holidays': () => ({
						items: [{ day: ymd(now + 30 * DAY), from: '10:00', to: '18:00' }],
					}),
					// Ozon wants exactly its 15 weight × price intervals.
					'delivery_method.delivery_costs': () =>
						JSON.stringify(
							[
								[0, 2000],
								[2000, 4000],
								[4000, 7500],
								[7500, 20000],
								[20000, 999999999],
							].flatMap(([minPrice, maxPrice]) =>
								[
									[0, 10000],
									[10000, 30000],
									[30000, 999999999],
								].map(([minWeight, maxWeight]) => ({
									min_weight: minWeight,
									max_weight: maxWeight,
									min_order_price: minPrice,
									max_order_price: maxPrice,
									seller_payment: 2000,
								})),
							),
						),
					// A return point is a pick-up point: only with delivery to pick-up points.
					'delivery_method.return_settings.return_point_id': () => OMIT,
				},
			],
		),
	),
	'/v1/carriage/container/create': { cargo_type: () => 'box' },
	'/v1/actions/products/update': {
		products: () =>
			JSON.stringify([
				{ product_id: 100000001, action_price: { amount: '100', currency: 'RUB' }, stock: 1 },
			]),
	},
	'/v2/actions/auto-add/products/update': {
		products: () =>
			JSON.stringify([
				{ id: 100000001, action_price: { amount: '100', currency: 'RUB' }, stock: 1 },
			]),
	},
	'/v6/fbs/posting/product/exemplar/set': {
		products: () =>
			JSON.stringify([
				{
					product_id: 100000001,
					exemplars: [
						{
							exemplar_id: 100000001,
							is_gtd_absent: true,
							is_rnpt_absent: true,
							marks: [{ mark: '0104600000000000215e2e', mark_type: 'mandatory_mark' }],
						},
					],
				},
			]),
	},
	'/v5/fbs/posting/product/exemplar/validate': {
		products: () =>
			JSON.stringify([
				{
					product_id: 100000001,
					exemplars: [{ marks: [{ mark: '0104600000000000215e2e', mark_type: 'mandatory_mark' }] }],
				},
			]),
	},
	'/v1/cargoes/create': {
		cargoes: () =>
			JSON.stringify([
				{
					key: 'e2e1',
					value: { type: 'BOX', items: [{ offer_id: 'e2e-missing-offer', quantity: 1, quant: 1 }] },
				},
			]),
	},
	'/v1/warehouse/erfbs/non-integrated/delivery-method/update': {
		'return_settings.contact_days': () => 1,
	},
	'/v1/polygon/time/coordinates/update': {
		coordinates: () =>
			'[[[37.6173,55.7558],[37.6273,55.7558],[37.6273,55.7658],[37.6173,55.7558]]]',
	},
	'/v1/posting/digital/codes/upload': {
		exemplars_by_sku: () => ({
			items: [
				{ sku: 100000001, exemplarQty: 1, notAvailableExemplarQty: 0, exemplarKeys: 'KEY-E2E-1' },
			],
		}),
	},
	'/v1/posting/fbs/split': {
		postings: () =>
			JSON.stringify([
				{ products: [{ product_id: 100000001, quantity: 1 }] },
				{ products: [{ product_id: 100000002, quantity: 1 }] },
			]),
	},
	'/v4/posting/fbs/unfulfilled/list': {
		'filter.cutoff_from': () => iso(now - 7 * DAY),
		'filter.cutoff_to': () => iso(now + 7 * DAY),
	},
};

/** Directory IDs (categories, clusters): the same for every seller, safe also when writing. */
const DIRECTORY = new Set([
	'description_category_id',
	'type_id',
	'attribute_id',
	'macrolocal_cluster_to_ids',
	'cluster_id',
	'ratings',
]);

/**
 * Value by the last key of the body path; ctx (real IDs) wins over FAKE when reading. A write gets only
 * made-up IDs, so it can never touch a real object of the account.
 */
function idFor(path) {
	const name = path.split('.').pop();
	if (WRITE && !DIRECTORY.has(name)) return FAKE[name] ?? genericId(name);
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
	return real ?? ctx[name] ?? FAKE[name] ?? genericId(name);
}

/** Any other "<x>_id" or "<x>_ids" field gets a made-up number. */
function genericId(name) {
	if (/(^|_)ids$/.test(name)) return '100000001';
	if (/(^|_)id$|^row_version$/.test(name)) return 100000001;
	return undefined;
}

function valueFor(field, op) {
	const path = field.path;
	const override = EXTRA[op?.path]?.[path];
	if (override !== undefined) return override();
	const name = path.split('.').pop();
	const isEnd = /(^|_)(to|end|till)$|_to$|interval_end/.test(name);
	if (field.type === 'boolean') return false;
	if (field.type === 'binary') return 'data';
	if (field.type === 'options') {
		// A placeholder value ("UNSPECIFIED") is what Ozon refuses as "must not be in list [0]".
		const real = (field.options ?? []).filter(
			(o) => !/unspecified|unknown|^none$/i.test(String(o.value)),
		);
		return real.some((o) => o.value === field.default)
			? field.default
			: (real[0]?.value ?? field.default);
	}
	if (field.type === 'multiOptions') return [field.options?.[0]?.value];
	if (name === 'auto_add_date') return iso(now + DAY);
	if (field.type === 'dateTime') {
		if (field.dateOnly) return isEnd ? ymd(now - DAY) : ymd(now - 7 * DAY);
		// Writes plan something ahead (a drop-off, a timeslot); reads look back.
		if (WRITE || /interval|timeslot/.test(name))
			return isEnd ? iso(now + 7 * DAY) : iso(now + 2 * DAY);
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
	if (/^(limit|count|page_size|limit_by_sku)$/.test(name))
		return field.type === 'string' ? '10' : 10;
	if (name === 'latitude') return 55.7558;
	if (name === 'longitude') return 37.6173;
	if (name === 'country_code') return 'RU';
	if (/zipcode$/.test(name)) return '101000';
	if (name === 'text' || name === 'search' || name === 'value') return 'платье';
	if (name === 'url') return 'https://example.com/ozon-e2e';
	if (name === 'client_phone') return '+79990000000';
	if (name === 'sort_type') return 'sort';
	// Ozon accepts only letters in people's names.
	if (/(^|_)name$/.test(name)) return 'Тест Тестов';
	if (name === 'title') return 'Тест';
	if (name === 'gtin') return FAKE.gtin;
	if (/(^|_)url$|^images?$|^primary_image$/.test(name))
		return 'https://cdn1.ozone.ru/s3/multimedia-1-a/e2e.jpg';
	if (/vehicle_(number|license_plate)|car_number/.test(name)) return 'А000АА77';
	if (/address$/.test(name)) return 'Москва, ул. Тверская, 1';
	// The only phone format Ozon's warehouse methods accept.
	if (/phones?$/.test(name)) return '+7(999)000-00-00';
	if (/_date$/.test(name))
		return field.type === 'dateTime' ? iso(now + 2 * DAY) : ymd(now + 2 * DAY);
	if (name === 'pickup_code') return '1234';
	if (name === 'tracking_number') return 'E2E0000001';
	if (name === 'country_iso_code') return 'RU';
	if (name === 'cut_in_time') return field.type === 'number' ? 600 : '10:00';
	if (/^(multi_box_qty|package_units_count|quantity|qty|count)$/.test(name))
		return field.type === 'string' ? '1' : 1;
	if (name === 'discount') return field.type === 'string' ? '10' : 10;
	if (name === 'target') return field.type === 'string' ? '1' : 1;
	if (name === 'reason') return field.type === 'string' ? 'E2E test' : 1;
	if (/(^|_)content$/.test(name)) return Buffer.from('%PDF-1.4 e2e').toString('base64');
	if (name === 'metrics') return 'ordered_units';
	if (field.type === 'fixedCollection') {
		const item = {};
		const children = field.children ?? [];
		// A write fills every value of the row: Ozon checks more than its documents mark as required.
		const wanted =
			WRITE || !children.some((c) => c.itemRequired)
				? children
				: children.filter((c) => c.itemRequired);
		for (const child of wanted) {
			const value = valueFor(child, op);
			if (value !== undefined) item[child.name] = value;
		}
		return { items: [item] };
	}
	if (field.type === 'json')
		return JSON.stringify(sample(field.example ?? (field.jsonKind === 'array' ? [] : {})));
	const id = idFor(path);
	if (id === undefined) {
		// A write fills every other value too: a count of 1, a short text.
		if (WRITE && field.type === 'number') return 1;
		if (WRITE && field.type === 'string') return 'e2e1';
		return undefined;
	}
	if (field.type === 'number') return Number.isFinite(Number(id)) ? Number(id) : 100000001;
	return String(id);
}

/** Ozon's ways to say an object does not exist. */
const NOT_FOUND =
	/not[ _]?found|INCORRECT_FOR_COMPANY|Invalid order|can't find|doesn't exist|не найден|не существует|not exist|no such|cant find|has not returned|no \w+ \w* ?found|doesn't belong|don't belong|product creation incomplete|has no data/i;

/**
 * What Ozon answers for a made-up ID where it gives no "not found" text, checked by hand with direct
 * calls (a real ID gives data): path → [regular expression of the error, verdict, note].
 */
const KNOWN = {
	'/v1/assembly/carriage/posting/list': [/INVALID_ARGUMENT/, 'NOTF', 'unknown carriage'],
	'/v1/assembly/carriage/product/list': [/INVALID_ARGUMENT/, 'NOTF', 'unknown carriage'],
	'/v2/posting/fbs/package-label': [/INVALID_ARGUMENT/, 'NOTF', 'unknown shipment'],
	'/v1/report/warehouse/stock': [/Failed to build report/, 'NOTF', 'unknown warehouse'],
	'/v1/carriage/create': [/no_postings/, 'NODATA', 'no shipments to hand over'],
	'/v1/warehouse/erfbs/non-integrated/create': [
		/No polygons contains a warehouse/,
		'NODATA',
		'needs a delivery polygon around the warehouse',
	],
};

/** The JSON example of a field with usable values: IDs made up, no zero counts, no empty texts. */
function sample(value, key = '') {
	if (Array.isArray(value)) return value.map((v) => sample(v, key));
	if (value && typeof value === 'object')
		return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, sample(v, k)]));
	if (typeof value === 'number' && value === 0) return /(^|_)id$/.test(key) ? 100000001 : 1;
	if (typeof value === 'string' && value === '') {
		if (/(^|_)id$/.test(key)) return FAKE_UUID;
		if (/date|time|(^|_)(at|from|to)$/.test(key)) return iso(now + 2 * DAY);
		return 'e2e1';
	}
	return value;
}

/** The value of this field is one of the made-up IDs. */
const madeUp = (field) => {
	const name = field.path.split('.').pop();
	return FAKE[name] !== undefined && String(idFor(field.path)) === String(FAKE[name]);
};

for (const node of NODES) {
	for (const op of catalog(node).operations) {
		const name = `${node} ${op.resource}.${op.value}`;
		const selected = REPORTS
			? op.custom === 'createReport'
			: CREATES_MODE
				? CREATES.has(op.path) && !COVERED.has(op.path)
				: (!op.custom || (WRITE && op.custom === 'sendFile')) &&
					op.write === WRITE &&
					!(WRITE && CREATES.has(op.path));
		if (!selected) continue;
		if (ONLY && !ONLY.test(name)) continue;
		const params = {};
		let missing;
		let fake = false;
		// A write also fills the fields of objects Ozon requires ("ActionParameters"): it checks their values.
		const inObject = (f) => WRITE && (op.objects ?? []).some((o) => f.path.startsWith(`${o}.`));
		const wanted = op.fields.filter((f) => f.required || EXTRA[op.path]?.[f.path] || inObject(f));
		for (const field of wanted) {
			const value = valueFor(field, op);
			if (value === undefined) {
				missing = field.path;
				break;
			}
			if (value === OMIT) continue;
			if (madeUp(field)) fake = true;
			if (field.group)
				params[field.group] = { ...(params[field.group] ?? {}), [field.name]: value };
			else params[field.name] = value;
		}
		if (missing) {
			record(name, 'SKIP', `no value for required ${missing}`);
			continue;
		}
		if (op.page) Object.assign(params, { returnAll: false, limit: 3 });
		if (op.output) Object.assign(params, { downloadFile: false });
		if (REPORTS) Object.assign(params, { waitForReport: true, waitMinutes: 5, downloadFile: true });
		if (process.env.DEBUG) console.log(JSON.stringify(params));
		const withFile = op.custom === 'sendFile' || op.fields.some((f) => f.type === 'binary');
		const res = await run(node, op.resource, op.value, params, withFile);
		const text = res?.error ? `${res.error.message} | ${res.error.description ?? ''}` : '';
		const known = KNOWN[op.path];
		const verdict = !res?.error
			? WRITE
				? 'DONE'
				: 'PASS'
			: known && known[0].test(text)
				? known[1]
				: /subscription|Premium/i.test(text)
					? 'PREM'
					: /role for this method|not allowed|access denied|country|contract not found|by seller is unavailable/i.test(
								text,
						  )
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
				: `${res.items.length} item(s) ${
						res.items[0]?.binary
							? `binary ${Object.values(res.items[0].binary)
									.map((b) => `${b.fileName} ${b.fileSize ?? ''}`)
									.join(', ')} `
							: ''
					}${JSON.stringify(res.items[0]?.json ?? {}).slice(0, 160)}`,
		);
		await sleep(PAUSE_MS);
	}
}

const verdicts = ['PASS', 'DONE', 'NOTF', 'NODATA', 'PREM', 'ACCT', 'SKIP', 'FAIL'];
const count = (v) => report.filter((r) => r.verdict === v).length;
console.log(`\n${verdicts.map((v) => `${v} ${count(v)}`).join('  ')}`);
if (count('FAIL')) process.exitCode = 1;
