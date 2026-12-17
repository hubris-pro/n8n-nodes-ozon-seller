// End-to-end scenarios for the operations that create something in the seller account. Each scenario
// creates an object through the n8n node, reads it back, changes it and removes it again (archive or
// delete), so the account ends as it started. Env as in e2e-ops.mjs; ONLY filters scenarios by name.
//
// Verdicts: PASS (done), ACCT (Ozon refuses the method for this account: contract, scheme, country),
// FAIL (anything else). A refusal of a creation skips the follow-up steps of that scenario.
import { readFileSync } from 'node:fs';
import { ensureCredential, login, ozonKeyFrom, ozonNode, runChain, sleep } from './lib.mjs';

const ONLY = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const key = ozonKeyFrom('OZON_KEY_FILE');
await login();
const creds = { ozonSellerApi: await ensureCredential('Ozon e2e', key) };
const catalogs = Object.fromEntries(
	['ozonSeller', 'ozonOrders', 'ozonSupply', 'ozonFinance'].map((n) => [
		n,
		JSON.parse(readFileSync(new URL(`../nodes/shared/catalog/${n}.json`, import.meta.url), 'utf8')),
	]),
);

const DAY = 24 * 3600 * 1000;
const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const report = [];
function record(name, verdict, detail) {
	report.push({ name, verdict });
	console.log(`${verdict.padEnd(5)} ${name}\n      ${detail}`);
}

/**
 * Run the operation at `path` with values given by body path; returns the first item's JSON or
 * `{ error }`. Values of optional fields go into their collection.
 */
async function call(path, values = {}) {
	const [node, op] = Object.entries(catalogs)
		.map(([n, c]) => [n, c.operations.find((o) => o.path === path)])
		.find(([, o]) => o);
	if (!op) throw new Error(`no operation for ${path}`);
	const params = { resource: op.resource, operation: op.value };
	for (const [bodyPath, value] of Object.entries(values)) {
		const field = op.fields.find((f) => f.path === bodyPath);
		if (!field) throw new Error(`${path}: no field ${bodyPath}`);
		if (field.group) params[field.group] = { ...(params[field.group] ?? {}), [field.name]: value };
		else params[field.name] = value;
	}
	if (op.page) Object.assign(params, { returnAll: false, limit: 20 });
	const r = await runChain(`e2e ozon scenario ${path}`, [ozonNode(node, 'Ozon', params, creds)]);
	await sleep(500);
	const res = r.results.Ozon ?? { error: { message: r.error ?? 'no result' } };
	if (res.error) return { error: `${res.error.message} | ${res.error.description ?? ''}` };
	return { json: res.items[0]?.json ?? {}, items: res.items.map((i) => i.json) };
}

const ACCOUNT =
	/contract|not allowed|access denied|country|unavailable|not connected|disabled|запрещ|недоступ|отключена/i;
/** Record one step; returns its answer, or undefined when it failed. */
async function step(name, path, values, accept = () => true) {
	const res = await call(path, values);
	if (res.error) {
		record(name, ACCOUNT.test(res.error) ? 'ACCT' : 'FAIL', res.error.slice(0, 300));
		return undefined;
	}
	const ok = accept(res);
	record(
		name,
		ok ? 'PASS' : 'FAIL',
		JSON.stringify(res.json).slice(0, process.env.FULL ? 4000 : 220),
	);
	return ok ? res : undefined;
}
const scenario = (name) => !ONLY || ONLY.test(name);

// ---------- Seller promotions: create each kind, read, update, archive ----------
const PROMOTIONS = {
	discount: { min_action_percent: 5 },
	'discount-with-condition': {
		discount_type: 'PERCENT',
		discount_value: 5,
		min_order_amount: 1000,
	},
	voucher: {
		budget: 1000,
		discount_type: 'PERCENT',
		discount_value: 5,
		'voucher_parameters.count_codes': 1,
		'voucher_parameters.is_private': true,
		'voucher_parameters.type': 'ONE',
	},
	installment: {},
	'multi-level-discount': {
		discount_type: 'PERCENT',
		discount_levels: {
			items: [
				{ orderAmount: 1000, discountValue: 5 },
				{ orderAmount: 2000, discountValue: 10 },
			],
		},
	},
};
for (const [kind, extra] of Object.entries(PROMOTIONS)) {
	if (!scenario(`promotion ${kind}`)) continue;
	const values = { date_start: iso(now + 2 * DAY), title: `Тест n8n ${kind}`, ...extra };
	if (kind !== 'installment') values.date_end = iso(now + 9 * DAY);
	const created = await step(
		`promotion ${kind}: create`,
		`/v1/seller-actions/create/${kind}`,
		values,
		(r) => !!r.json.action_id,
	);
	if (!created) continue;
	const id = created.json.action_id;
	await step(`promotion ${kind}: listed`, '/v1/seller-actions/list', {}, (r) =>
		r.items.some((a) => String(a.action_id ?? a.id) === String(id)),
	);
	const update = {
		action_id: id,
		'action_parameters.title': `Тест n8n ${kind} 2`,
		'action_parameters.date_start': iso(now + 2 * DAY),
	};
	if (kind !== 'installment') update['action_parameters.date_end'] = iso(now + 9 * DAY);
	if (kind === 'multi-level-discount')
		update['action_parameters.discount_levels'] = extra.discount_levels;
	if (kind === 'voucher' || kind === 'discount-with-condition')
		update['action_parameters.discount_value'] = 6;
	if (kind === 'voucher') update['action_parameters.budget'] = 1000;
	await step(`promotion ${kind}: update`, `/v1/seller-actions/update/${kind}`, update);
	await step(`promotion ${kind}: archive`, '/v1/seller-actions/archive', { action_id: id });
}

// ---------- Pricing strategy: create with a competitor, read, rename, switch off, delete ----------
if (scenario('pricing strategy')) {
	const competitors = await step(
		'pricing strategy: competitors',
		'/v1/pricing-strategy/competitors/list',
		{},
		(r) => r.items.length > 0,
	);
	const competitor = competitors?.items[0]?.id ?? competitors?.items[0]?.competitor_id;
	if (competitor !== undefined) {
		const created = await step(
			'pricing strategy: create',
			'/v1/pricing-strategy/create',
			{
				strategy_name: 'Тест n8n',
				competitors: { items: [{ competitorId: competitor, coefficient: 1 }] },
			},
			(r) => !!(r.json.strategy_id ?? r.json.result?.strategy_id),
		);
		const id = created && (created.json.strategy_id ?? created.json.result?.strategy_id);
		if (id) {
			await step('pricing strategy: info', '/v1/pricing-strategy/info', { strategy_id: id });
			await step('pricing strategy: update', '/v1/pricing-strategy/update', {
				strategy_id: id,
				strategy_name: 'Тест n8n 2',
				competitors: { items: [{ competitorId: competitor, coefficient: 1 }] },
			});
			await step('pricing strategy: switch off', '/v1/pricing-strategy/status', {
				strategy_id: id,
				enabled: false,
			});
			await step('pricing strategy: delete', '/v1/pricing-strategy/delete', { strategy_id: id });
		}
	}
}

// ---------- FBS warehouse: drop-off point, timeslot, create, read, archive ----------
if (scenario('fbs warehouse')) {
	const points = await step(
		'fbs warehouse: drop-off points',
		'/v1/warehouse/fbs/create/drop-off/list',
		{
			country_code: 'RU',
			is_kgt: false,
			'coordinates.latitude': 55.7558,
			'coordinates.longitude': 37.6173,
		},
		(r) => r.items.length > 0,
	);
	const point = points?.items[0];
	const pointId = point?.id ?? point?.drop_off_point_id;
	const slots =
		pointId &&
		(await step(
			'fbs warehouse: timeslots',
			'/v1/warehouse/fbs/create/drop-off/timeslot/list',
			{ drop_off_point_id: pointId },
			(r) => r.items.length > 0 || !!r.json.timeslots?.length,
		));
	const slot = slots && (slots.json.timeslots?.[0] ?? slots.items[0]);
	const returns =
		slot &&
		(await step(
			'fbs warehouse: return points',
			'/v1/warehouse/fbs/create/return-point/list',
			{
				country_code: 'RU',
				'coordinates.latitude': 55.7558,
				'coordinates.longitude': 37.6173,
				selected_dropoff_point_id: Number(pointId),
			},
			(r) => r.items.length > 0,
		));
	const returnPoint = returns?.items[0]?.id ?? returns?.items[0]?.return_point_id;
	if (slot && returnPoint) {
		const created = await step(
			'fbs warehouse: create',
			'/v1/warehouse/fbs/create',
			{
				name: 'Тест n8n',
				// Ozon takes only "+7(XXX)XXX-XX-XX" here.
				phone: '+7(999)000-00-00',
				is_kgt: false,
				first_mile_type: 'DROP_OFF',
				cut_in_time: 600,
				timeslot_id: slot.id ?? slot.timeslot_id,
				drop_off_point_id: pointId,
				return_point_id: Number(returnPoint),
				'address_coordinates.latitude': 55.7558,
				'address_coordinates.longitude': 37.6173,
			},
			(r) => !!r.json.operation_id || !!r.json.warehouse_id,
		);
		if (created?.json.operation_id) {
			await sleep(5000);
			const status = await call('/v1/warehouse/operation/status', {
				operation_id: created.json.operation_id,
			});
			const failure = status.json?.status === 'ERROR' ? status.json.error?.message : status.error;
			// A seller of digital goods cannot have warehouses: Ozon refuses the creation for the account.
			record(
				'fbs warehouse: operation status',
				failure ? (/digital company|contract/i.test(failure) ? 'ACCT' : 'FAIL') : 'PASS',
				JSON.stringify(status.json ?? status).slice(0, 250),
			);
			const id = status.json?.result?.warehouse_id ?? status.json?.result?.entity_id;
			if (id) {
				await step('fbs warehouse: listed', '/v2/warehouse/list', {}, (r) =>
					r.items.some((w) => String(w.warehouse_id) === String(id)),
				);
				await step('fbs warehouse: archive', '/v1/warehouse/archive', {
					warehouse_id: id,
					reason: 'Тест n8n',
					return_point_id: Number(returnPoint),
				});
			}
		}
	}
}

// ---------- Product card: import, check the task, archive and delete what was created ----------
if (scenario('product')) {
	const offer = `n8n-e2e-${now}`;
	const item = {
		offer_id: offer,
		name: 'Тестовый товар n8n',
		description_category_id: 17028922,
		type_id: 91565,
		price: '1000',
		old_price: '1200',
		currency_code: 'RUB',
		vat: '0',
		weight: 100,
		weight_unit: 'g',
		depth: 10,
		width: 10,
		height: 10,
		dimension_unit: 'cm',
		images: [],
		attributes: [
			{ id: 85, complex_id: 0, values: [{ dictionary_value_id: 126745801, value: 'Нет бренда' }] },
			{ id: 8229, complex_id: 0, values: [{ value: 'Тестовый товар' }] },
			{ id: 9048, complex_id: 0, values: [{ value: 'Тестовый товар n8n' }] },
		],
	};
	const task = await step(
		'product: import',
		'/v3/product/import',
		{ items: JSON.stringify([item]) },
		(r) => !!(r.json.task_id ?? r.json.result?.task_id),
	);
	const taskId = task && (task.json.task_id ?? task.json.result?.task_id);
	if (taskId) {
		let info;
		for (let i = 0; i < 6; i++) {
			await sleep(5000);
			info = await call('/v1/product/import/info', { task_id: taskId });
			const status = info.json?.status ?? info.items?.[0]?.status;
			if (status && status !== 'pending') break;
		}
		record(
			'product: import status',
			info?.error ? 'FAIL' : 'PASS',
			JSON.stringify(info?.json ?? info).slice(0, 300),
		);
		const productId = info?.json?.product_id ?? info?.items?.[0]?.product_id;
		if (productId) {
			await step('product: price', '/v1/product/import/prices', {
				prices: { items: [{ offerId: offer, price: '1100', oldPrice: '1300' }] },
			});
			await step('product: archive', '/v1/product/archive', { product_id: String(productId) });
			await step('product: delete', '/v2/products/delete', {
				products: { items: [{ offerId: offer }] },
			});
		}
	}
}

// ---------- Settings written back unchanged, and methods whose refusal is the account's ----------
if (scenario('returns utilization')) {
	const current = await step(
		'returns utilization: read',
		'/v1/returns/settings/utilization/info',
		{},
	);
	if (current) {
		const value = (key) => current.json[key] ?? current.json.result?.[key] ?? {};
		const price = value('utilization_price');
		const defects = value('utilization_price_defects');
		await step(
			'returns utilization: write back unchanged',
			'/v1/returns/settings/utilization/update',
			{
				'utilization_price.enabled': !!price.enabled,
				...(price.value !== undefined ? { 'utilization_price.value': price.value } : {}),
				'utilization_price_defects.enabled': !!defects.enabled,
				...(defects.value !== undefined
					? { 'utilization_price_defects.value': defects.value }
					: {}),
			},
		);
	}
}
if (scenario('etgb')) {
	await step('etgb declarations', '/v1/posting/global/etgb', {
		'date.from': iso(now - 7 * DAY),
		'date.to': iso(now),
	});
}

// ---------- Allowed by the owner on 17.12: giveout barcode reset, certificate, delivery polygon ----------
if (scenario('giveout barcode')) {
	await step('giveout: barcode enabled', '/v1/return/giveout/is-enabled', {});
	await step('giveout: barcode reset', '/v1/return/giveout/barcode-reset', {});
	await step('giveout: barcode after reset', '/v1/return/giveout/barcode', {});
}
if (scenario('certificate')) {
	const number = `ЕАЭС N RU Д-RU.РА01.В.${String(now).slice(-6)}/26`;
	const created = await step(
		'certificate: create',
		'/v2/product/certificate/create',
		{
			'params.name': 'Тест n8n',
			// The format Ozon checks for an EAEU declaration; the number is made up, the record is deleted below.
			'params.number': number,
			'params.certificate_type': 'DECLARATION',
			'params.accordance_type': 'EAEU',
			'params.certificate_country': 'RU',
			'params.issue_date': iso(now - 30 * DAY),
			'params.expired_date.infinite': true,
			// A declaration lives in the state registry: Ozon takes no files for it.
		},
		(r) => !!(r.json.certificate_id ?? r.json.id ?? r.json.result?.id),
	);
	const id = created && (created.json.certificate_id ?? created.json.id ?? created.json.result?.id);
	if (id) {
		// Ozon finds a certificate by its number, not by its id.
		await step('certificate: info', '/v1/product/certificate/info', { certificate_number: number });
		await step('certificate: delete', '/v1/product/certificate/delete', {
			certificate_id: Number(id),
		});
	}
}
if (scenario('polygon')) {
	// Ozon offers no way to delete a polygon that no delivery method uses: the owner accepted that.
	await step(
		'polygon: create',
		'/v1/polygon/create',
		{ coordinates: '[[[55.7558,37.6173],[55.7558,37.6273],[55.7658,37.6273],[55.7558,37.6173]]]' },
		(r) => !!(r.json.polygon_id ?? r.json.id),
	);
}

const count = (v) => report.filter((r) => r.verdict === v).length;
console.log(`\nPASS ${count('PASS')}  ACCT ${count('ACCT')}  FAIL ${count('FAIL')}`);
if (count('FAIL')) process.exitCode = 1;
