import type { IDataObject } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { version } from '../package.json';
import { isOzonAddress } from '../nodes/OzonSellerTrigger/lib/ip';
import { OzonSellerTrigger, siblingUrl } from '../nodes/OzonSellerTrigger/OzonSellerTrigger.node';
import { callsTo, fakeContext, ok, routes, type Call } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

beforeEach(() => {
	vi.mocked(sleep).mockClear();
});

const trigger = new OzonSellerTrigger();
const hooks = trigger.webhookMethods.default;
const OWN = 'https://n8n.example.com/webhook/abc/webhook';
const OTHER = 'https://crm.example.com/ozon';

describe('isOzonAddress', () => {
	it.each(['195.34.21.5', '185.73.193.200', '91.223.93.255', '185.73.192.0'])(
		'accepts %s from an Ozon network',
		(ip) => {
			expect(isOzonAddress(ip)).toBe(true);
		},
	);

	it('accepts the ::ffff: form', () => {
		expect(isOzonAddress('::ffff:195.34.21.5')).toBe(true);
	});

	it.each(['8.8.8.8', '185.73.196.1', '195.34.22.1'])('rejects %s outside the networks', (ip) => {
		expect(isOzonAddress(ip)).toBe(false);
	});

	it.each(['', undefined, 'not-an-ip', '195.34.21', '195.34.21.256', '::1'])(
		'rejects invalid address %s',
		(ip) => {
			expect(isOzonAddress(ip)).toBe(false);
		},
	);
});

interface Server {
	/** URLs registered at Ozon: id, url, types and the state fields of /v1/notification/list. */
	urls: Array<{
		id: number;
		url: string;
		types: string[];
		enable?: boolean;
		disable_reason?: string;
		reason_details?: string;
	}>;
	/** Which URL gets each type now. */
	owners?: Record<string, { id: number; url: string }>;
	/** `/v1/notification/set` answers 500. */
	failSet?: boolean;
	/** The list shows a newly set URL only after this many more list calls (Ozon's delay). */
	listLag?: number;
}

function ozon(server: Server) {
	return routes({
		'POST /v1/notification/list': () => {
			if (server.listLag) {
				server.listLag--;
				return ok({ urls: server.urls.filter((u) => u.id < 100) });
			}
			return ok({ urls: server.urls });
		},
		'POST /v1/notification/push-type/list': () =>
			ok({
				types: Object.entries(server.owners ?? {}).map(([type, e]) => ({
					type,
					seller_endpoint: e,
				})),
			}),
		'POST /v1/notification/set': (call: Call) => {
			if (server.failSet) return { statusCode: 500, body: { message: 'set failed' } };
			const body = call.body as { url: string; types: string[] };
			server.urls.push({ id: 100 + server.urls.length, url: body.url, types: body.types });
			return ok({ result: true });
		},
		'POST /v1/notification/update': ok({ result: true }),
		'POST /v1/notification/enable': ok({ result: true }),
		'POST /v1/notification/delete': (call: Call) => {
			const { id } = call.body as { id: number };
			if (!server.urls.some((u) => u.id === id)) {
				return { statusCode: 404, body: { code: 5, message: 'endpoint not found' } };
			}
			server.urls = server.urls.filter((u) => u.id !== id);
			return ok({ result: true });
		},
	});
}

const hook = (
	server: Server,
	params: IDataObject,
	staticData: IDataObject = {},
	webhookUrl = OWN,
) => fakeContext(params, ozon(server), { webhookUrl, staticData });

describe('checkExists', () => {
	it('is true when its URL exists with exactly the chosen types, and remembers the id', async () => {
		const { ctx, staticData } = hook(
			{ urls: [{ id: 7, url: OWN, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] }] },
			{ events: ['TYPE_ORDER_NEW', 'TYPE_NEW_MESSAGE'] },
		);

		expect(await hooks.checkExists.call(ctx)).toBe(true);
		expect(staticData.endpointId).toBe(7);
	});

	it('is false when the types differ', async () => {
		const { ctx } = hook(
			{ urls: [{ id: 7, url: OWN, types: ['TYPE_NEW_MESSAGE'] }] },
			{ events: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] },
		);

		expect(await hooks.checkExists.call(ctx)).toBe(false);
	});

	it('is false when only another URL exists', async () => {
		const { ctx } = hook(
			{ urls: [{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE'] }] },
			{ events: ['TYPE_NEW_MESSAGE'] },
		);

		expect(await hooks.checkExists.call(ctx)).toBe(false);
	});

	it('reads object-style types of the list answer', async () => {
		const server = {
			urls: [{ id: 7, url: OWN, types: [{ type: 'TYPE_NEW_MESSAGE' }] as unknown as string[] }],
		};
		const { ctx } = hook(server, { events: ['TYPE_NEW_MESSAGE'] });

		expect(await hooks.checkExists.call(ctx)).toBe(true);
	});
});

describe('create', () => {
	it('sets the URL when none exists and stores the id found in the list', async () => {
		const { ctx, calls, staticData } = hook(
			{ urls: [] },
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		expect(await hooks.create.call(ctx)).toBe(true);

		const set = callsTo(calls, '/v1/notification/set');
		expect(set).toHaveLength(1);
		expect(set[0].body).toEqual({ url: OWN, types: ['TYPE_NEW_MESSAGE'] });
		expect(callsTo(calls, '/v1/notification/update')).toHaveLength(0);
		expect(staticData.endpointId).toBe(100);
	});

	it('waits for Ozon to list a newly set URL before storing its id', async () => {
		const { ctx, staticData } = hook(
			{ urls: [], listLag: 3 },
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await hooks.create.call(ctx);

		expect(staticData.endpointId).toBe(100);
		expect(vi.mocked(sleep).mock.calls.map((c) => c[0])).toEqual([1000, 2000]);
	});

	it('updates its own URL when it already exists', async () => {
		const { ctx, calls, staticData } = hook(
			{ urls: [{ id: 7, url: OWN, types: ['TYPE_ORDER_NEW'] }] },
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await hooks.create.call(ctx);

		expect(callsTo(calls, '/v1/notification/update')[0].body).toEqual({
			id: 7,
			url: OWN,
			types: ['TYPE_NEW_MESSAGE'],
		});
		expect(callsTo(calls, '/v1/notification/set')).toHaveLength(0);
		expect(staticData.endpointId).toBe(7);
	});

	it('fails on a conflict without takeOver and names the event and the other URL', async () => {
		const { ctx, calls } = hook(
			{
				urls: [{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE'] }],
				owners: { TYPE_NEW_MESSAGE: { id: 1, url: OTHER } },
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await expect(hooks.create.call(ctx)).rejects.toMatchObject({
			message: 'Some events already go to another URL',
			description: expect.stringContaining(`New Chat Message → ${OTHER}`),
		});
		expect(callsTo(calls, '/v1/notification/set')).toHaveLength(0);
	});

	it('takes the type over: updates the other URL without it and sets its own', async () => {
		const { ctx, calls } = hook(
			{
				urls: [{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] }],
				owners: {
					TYPE_NEW_MESSAGE: { id: 1, url: OTHER },
					TYPE_ORDER_NEW: { id: 1, url: OTHER },
				},
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: { takeOver: true } },
		);

		await hooks.create.call(ctx);

		expect(callsTo(calls, '/v1/notification/update')[0].body).toEqual({
			id: 1,
			url: OTHER,
			types: ['TYPE_ORDER_NEW'],
		});
		expect(callsTo(calls, '/v1/notification/set')[0].body).toEqual({
			url: OWN,
			types: ['TYPE_NEW_MESSAGE'],
		});
	});

	it('disables the other URL when no types remain', async () => {
		const { ctx, calls } = hook(
			{
				urls: [{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE'] }],
				owners: { TYPE_NEW_MESSAGE: { id: 1, url: OTHER } },
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: { takeOver: true } },
		);

		await hooks.create.call(ctx);

		expect(callsTo(calls, '/v1/notification/enable')[0].body).toEqual({ id: 1, enabled: false });
		expect(callsTo(calls, '/v1/notification/update')).toHaveLength(0);
	});

	it('ignores a type that already goes to its own URL', async () => {
		const { ctx, calls } = hook(
			{
				urls: [{ id: 7, url: OWN, types: ['TYPE_NEW_MESSAGE'] }],
				owners: { TYPE_NEW_MESSAGE: { id: 7, url: OWN } },
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await expect(hooks.create.call(ctx)).resolves.toBe(true);
		expect(callsTo(calls, '/v1/notification/enable')).toHaveLength(0);
	});

	it('requires at least one event', async () => {
		const { ctx } = hook({ urls: [] }, { events: [], options: {} });

		await expect(hooks.create.call(ctx)).rejects.toThrow('Choose at least one event');
	});

	it('marks the changes as writes so they are never repeated', async () => {
		const { ctx, helpers } = hook({ urls: [] }, { events: ['TYPE_NEW_MESSAGE'], options: {} });
		const server500 = routes({
			'POST /v1/notification/list': ok({ urls: [] }),
			'POST /v1/notification/push-type/list': ok({ types: [] }),
			'POST /v1/notification/set': { statusCode: 500, body: {} },
		});
		const made = fakeContext({ events: ['TYPE_NEW_MESSAGE'], options: {} }, server500);

		await expect(hooks.create.call(made.ctx)).rejects.toBeDefined();

		expect(callsTo(made.calls, '/v1/notification/set')).toHaveLength(1);
		expect(helpers.httpRequestWithAuthentication).not.toHaveBeenCalled();
		void ctx;
	});
});

describe('disabled URLs', () => {
	it('checkExists is false when its own URL is disabled, even with the right types', async () => {
		const { ctx } = hook(
			{ urls: [{ id: 7, url: OWN, types: ['TYPE_NEW_MESSAGE'], enable: false }] },
			{ events: ['TYPE_NEW_MESSAGE'] },
		);

		expect(await hooks.checkExists.call(ctx)).toBe(false);
	});

	it('create updates a disabled own URL and then switches it on', async () => {
		const { ctx, calls } = hook(
			{
				urls: [
					{
						id: 7,
						url: OWN,
						types: ['TYPE_NEW_MESSAGE'],
						enable: false,
						disable_reason: 'UNAVAILABLE',
					},
				],
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await hooks.create.call(ctx);

		const order = calls.map((c) => c.path).filter((p) => /update|enable/.test(p));
		expect(order).toEqual(['/v1/notification/update', '/v1/notification/enable']);
		expect(callsTo(calls, '/v1/notification/enable')[0].body).toEqual({ id: 7, enabled: true });
	});

	it('does not call enable for a URL that is already on', async () => {
		const { ctx, calls } = hook(
			{ urls: [{ id: 7, url: OWN, types: ['TYPE_ORDER_NEW'], enable: true }] },
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await hooks.create.call(ctx);

		expect(callsTo(calls, '/v1/notification/enable')).toHaveLength(0);
	});

	it('refuses to switch on a URL Ozon staff disabled (reason ADMIN) and shows the details', async () => {
		const { ctx, calls } = hook(
			{
				urls: [
					{
						id: 7,
						url: OWN,
						types: [],
						enable: false,
						disable_reason: 'ADMIN',
						reason_details: 'Blocked for abuse',
					},
				],
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: {} },
		);

		await expect(hooks.create.call(ctx)).rejects.toMatchObject({
			message: 'Ozon staff switched off notifications to this URL',
			description: expect.stringContaining('Blocked for abuse'),
		});
		expect(callsTo(calls, '/v1/notification/update')).toHaveLength(0);
	});
});

describe('test and production URLs of the same trigger', () => {
	const TEST_URL = 'https://n8n.example.com/webhook-test/abc/webhook';
	const server = (): Server => ({
		urls: [{ id: 1, url: OWN, types: ['TYPE_NEW_MESSAGE'] }],
		owners: { TYPE_NEW_MESSAGE: { id: 1, url: OWN } },
	});

	it.each([false, true])(
		'refuses to take events from the sibling URL (takeOver %s)',
		async (takeOver) => {
			const { ctx, calls } = hook(
				server(),
				{ events: ['TYPE_NEW_MESSAGE'], options: { takeOver } },
				{},
				TEST_URL,
			);

			await expect(hooks.create.call(ctx)).rejects.toThrow(
				'This workflow is active and already receives these events',
			);
			expect(callsTo(calls, '/v1/notification/update')).toHaveLength(0);
			expect(callsTo(calls, '/v1/notification/enable')).toHaveLength(0);
			expect(callsTo(calls, '/v1/notification/set')).toHaveLength(0);
		},
	);

	it('siblingUrl maps each URL to the other one', () => {
		expect(siblingUrl(OWN)).toBe(TEST_URL);
		expect(siblingUrl(TEST_URL)).toBe(OWN);
	});
});

describe('take over with a failing activation', () => {
	const failing = (urls: Server['urls'], owners: Server['owners']) =>
		hook(
			{ urls, owners, failSet: true },
			{ events: ['TYPE_NEW_MESSAGE'], options: { takeOver: true } },
		);

	it('strips the other URLs before setting its own', async () => {
		const { ctx, calls } = hook(
			{
				urls: [{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] }],
				owners: { TYPE_NEW_MESSAGE: { id: 1, url: OTHER } },
			},
			{ events: ['TYPE_NEW_MESSAGE'], options: { takeOver: true } },
		);

		await hooks.create.call(ctx);

		const order = calls.map((c) => c.path).filter((p) => /update|enable|set$/.test(p));
		expect(order).toEqual(['/v1/notification/update', '/v1/notification/set']);
	});

	it('gives the other URL its original types back and throws the original API error', async () => {
		const { ctx, calls } = failing(
			[{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] }],
			{ TYPE_NEW_MESSAGE: { id: 1, url: OTHER } },
		);

		await expect(hooks.create.call(ctx)).rejects.toMatchObject({
			name: 'NodeApiError',
			message: 'Ozon (/v1/notification/set): set failed',
		});

		const updates = callsTo(calls, '/v1/notification/update');
		expect(updates.map((c) => c.body)).toEqual([
			{ id: 1, url: OTHER, types: ['TYPE_ORDER_NEW'] },
			{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] },
		]);
		expect(callsTo(calls, '/v1/notification/enable')).toHaveLength(0);
	});

	it('switches the other URL on again when it was switched off for lack of events', async () => {
		const { ctx, calls } = failing([{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE'] }], {
			TYPE_NEW_MESSAGE: { id: 1, url: OTHER },
		});

		await expect(hooks.create.call(ctx)).rejects.toMatchObject({ name: 'NodeApiError' });

		expect(callsTo(calls, '/v1/notification/enable').map((c) => c.body)).toEqual([
			{ id: 1, enabled: false },
			{ id: 1, enabled: true },
		]);
		expect(callsTo(calls, '/v1/notification/update').map((c) => c.body)).toEqual([
			{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE'] },
		]);
	});

	it('restores every touched URL when events came from several', async () => {
		const { ctx, calls } = hook(
			{
				urls: [
					{ id: 1, url: OTHER, types: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'] },
					{ id: 2, url: 'https://b.example.com/x', types: ['TYPE_ORDER_NEW'] },
				],
				owners: {
					TYPE_NEW_MESSAGE: { id: 1, url: OTHER },
					TYPE_ORDER_NEW: { id: 2, url: 'https://b.example.com/x' },
				},
				failSet: true,
			},
			{ events: ['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW'], options: { takeOver: true } },
		);

		await expect(hooks.create.call(ctx)).rejects.toBeDefined();

		const restored = callsTo(calls, '/v1/notification/update')
			.map((c) => c.body as { id: number; types: string[] })
			.filter((b) => b.types.length > 0 && b.id === 1);
		expect(restored.at(-1)?.types).toEqual(['TYPE_NEW_MESSAGE', 'TYPE_ORDER_NEW']);
		expect(callsTo(calls, '/v1/notification/enable').at(-1)?.body).toEqual({
			id: 2,
			enabled: true,
		});
	});
});

describe('delete', () => {
	it('removes its own URL by the stored id and forgets the id', async () => {
		const { ctx, calls, staticData } = hook(
			{ urls: [{ id: 7, url: 'https://old.example.com/changed', types: [] }] },
			{},
			{ endpointId: 7 },
		);

		expect(await hooks.delete.call(ctx)).toBe(true);

		expect(callsTo(calls, '/v1/notification/delete')[0].body).toEqual({ id: 7 });
		expect(staticData.endpointId).toBeUndefined();
	});

	it('takes "not found" for a URL already gone and forgets the id', async () => {
		const { ctx, staticData } = hook({ urls: [] }, {}, { endpointId: 7 });

		expect(await hooks.delete.call(ctx)).toBe(true);

		expect(staticData.endpointId).toBeUndefined();
	});

	it('deletes by the stored id even while the list does not show the URL yet', async () => {
		const { ctx, calls } = hook(
			{ urls: [{ id: 101, url: OWN, types: [] }], listLag: 5 },
			{},
			{ endpointId: 101 },
		);

		await hooks.delete.call(ctx);

		expect(callsTo(calls, '/v1/notification/delete')[0].body).toEqual({ id: 101 });
	});

	it('finds the URL by address when no id was stored', async () => {
		const { ctx, calls } = hook({ urls: [{ id: 9, url: OWN, types: [] }] }, {});

		await hooks.delete.call(ctx);

		expect(callsTo(calls, '/v1/notification/delete')[0].body).toEqual({ id: 9 });
	});
});

describe('webhook', () => {
	const receive = async (
		params: IDataObject,
		bodyData: IDataObject,
		request: IDataObject = { ip: '195.34.21.5' },
	) => {
		const made = fakeContext(params, routes({}), { bodyData, request });
		const result = await trigger.webhook.call(made.ctx);
		return { ...made, result };
	};

	it('answers a ping with version, name and time, without starting the workflow', async () => {
		const { res, result } = await receive(
			{ events: ['TYPE_NEW_MESSAGE'] },
			{ message_type: 'TYPE_PING' },
		);

		expect(res.status).toHaveBeenCalledWith(200);
		expect(res.json).toHaveBeenCalledWith({
			version,
			name: 'n8n-nodes-ozon-seller',
			time: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
		});
		expect(result.workflowData).toBeUndefined();
	});

	it('answers { result: true } and emits the selected event with receivedAt and the body', async () => {
		const body = { message_type: 'TYPE_NEW_MESSAGE', chat_id: 'c1' };

		const { res, result } = await receive({ events: ['TYPE_NEW_MESSAGE'] }, body);

		expect(res.json).toHaveBeenCalledWith({ result: true });
		const json = result.workflowData?.[0][0].json;
		expect(json).toMatchObject({
			event: 'TYPE_NEW_MESSAGE',
			chat_id: 'c1',
			message_type: 'TYPE_NEW_MESSAGE',
		});
		expect(typeof json?.receivedAt).toBe('string');
	});

	it('answers an unselected event but emits nothing', async () => {
		const { res, result } = await receive(
			{ events: ['TYPE_NEW_MESSAGE'] },
			{ message_type: 'TYPE_ORDER_NEW' },
		);

		expect(res.json).toHaveBeenCalledWith({ result: true });
		expect(result.workflowData).toBeUndefined();
	});

	it('rejects a foreign IP with 403 when checkIp is on', async () => {
		const { res, result } = await receive(
			{ events: ['TYPE_NEW_MESSAGE'], options: { checkIp: true } },
			{ message_type: 'TYPE_NEW_MESSAGE' },
			{ ip: '8.8.8.8' },
		);

		expect(res.status).toHaveBeenCalledWith(403);
		expect(result.workflowData).toBeUndefined();
	});

	it('lets an Ozon IP through when checkIp is on', async () => {
		const { result } = await receive(
			{ events: ['TYPE_NEW_MESSAGE'], options: { checkIp: true } },
			{ message_type: 'TYPE_NEW_MESSAGE' },
			{ ip: '::ffff:195.34.21.5' },
		);

		expect(result.workflowData).toBeDefined();
	});

	it('does not check the IP when checkIp is off', async () => {
		const { result } = await receive(
			{ events: ['TYPE_NEW_MESSAGE'] },
			{ message_type: 'TYPE_NEW_MESSAGE' },
			{ ip: '8.8.8.8' },
		);

		expect(result.workflowData).toBeDefined();
	});
});
