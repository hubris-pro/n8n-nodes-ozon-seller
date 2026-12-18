import type { NodeApiError } from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ozonBody, ozonRequest, retryAfterSeconds } from '../nodes/shared/api';
import { describeOzonError, errorHint, parseBody } from '../nodes/shared/errors';
import { fakeContext, type FakeResponse } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

beforeEach(() => {
	vi.mocked(sleep).mockClear();
});

/** Answers one scripted response per request, the last one repeats. */
function scripted(...responses: FakeResponse[]) {
	let n = 0;
	return fakeContext({}, () => responses[Math.min(n++, responses.length - 1)]);
}

const fail = async (promise: Promise<unknown>): Promise<NodeApiError> => {
	try {
		await promise;
	} catch (error) {
		return error as NodeApiError;
	}
	throw new Error('expected the request to fail');
};

describe('ozonRequest success', () => {
	it('sends a JSON POST with the credential and parses the answer', async () => {
		const { ctx, calls } = scripted({ statusCode: 200, body: '{"result":[1]}' });

		const response = await ozonRequest(ctx, { path: '/v1/x', body: { a: 1 } });

		expect(response.body).toEqual({ result: [1] });
		expect(calls[0]).toMatchObject({
			credential: 'ozonSellerApi',
			method: 'POST',
			url: 'https://api-seller.ozon.ru/v1/x',
			body: { a: 1 },
		});
		expect(calls[0].options.headers).toMatchObject({ 'Content-Type': 'application/json' });
	});

	it('sends no body and no content type for GET', async () => {
		const { ctx, calls } = scripted({ body: {} });

		await ozonRequest(ctx, { path: '/v1/x', method: 'GET' });

		expect(calls[0].options.body).toBeUndefined();
		expect(calls[0].options.headers).not.toHaveProperty('Content-Type');
	});

	it('returns a file answer as it is when binary', async () => {
		const bytes = Buffer.from('%PDF');
		const { ctx, calls } = scripted({ body: bytes });

		const response = await ozonRequest(ctx, { path: '/v1/x', binary: true });

		expect(response.body).toBe(bytes);
		expect(calls[0].options.encoding).toBe('arraybuffer');
	});

	it('ozonBody returns only the body', async () => {
		const { ctx } = scripted({ body: { ok: true } });

		expect(await ozonBody(ctx, { path: '/v1/x' })).toEqual({ ok: true });
	});
});

describe('ozonRequest rate limit', () => {
	it('waits for a short Retry-After and tries again', async () => {
		const { ctx, calls } = scripted(
			{ statusCode: 429, headers: { 'Retry-After': '3' }, body: {} },
			{ statusCode: 200, body: { ok: 1 } },
		);

		const response = await ozonRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ ok: 1 });
		expect(calls).toHaveLength(2);
		expect(sleep).toHaveBeenCalledWith(3000);
	});

	it('fails at once on a long Retry-After and tells when to retry', async () => {
		const { ctx, calls } = scripted({
			statusCode: 429,
			headers: { 'retry-after': '120' },
			body: {},
		});

		const error = await fail(ozonRequest(ctx, { path: '/v1/x' }));

		expect(error.message).toContain('Retry in 120 s (≈ 2 min)');
		expect(calls).toHaveLength(1);
		expect(sleep).not.toHaveBeenCalled();
	});

	it('gives up after six retries, backing off 1, 2, 4, 8, 15 and 30 s', async () => {
		const { ctx, calls } = scripted({ statusCode: 429, headers: { 'Retry-After': '1' }, body: {} });

		const error = await fail(ozonRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(7);
		expect(vi.mocked(sleep).mock.calls.map((c) => c[0])).toEqual([
			1000, 2000, 4000, 8000, 15000, 30000,
		]);
		expect(error.message).toContain('rate limit');
	});

	it('does not retry when retry is false and adds the rate-limit hint', async () => {
		const { ctx, calls } = scripted({ statusCode: 429, headers: { 'Retry-After': '1' }, body: {} });

		const error = await fail(
			ozonRequest(ctx, { path: '/v1/x', retry: false, rateLimitHint: 'Slow down.' }),
		);

		expect(calls).toHaveLength(1);
		expect(error.description).toContain('Slow down.');
	});

	it('says "Retry later" when Ozon gives no Retry-After and retries are off', async () => {
		const { ctx } = scripted({ statusCode: 429, body: {} });

		const error = await fail(ozonRequest(ctx, { path: '/v1/x', retry: false }));

		expect(error.message).toContain('Retry later.');
	});
});

describe('ozonRequest server errors', () => {
	it('repeats a read twice after 1 s and 3 s', async () => {
		const { ctx, calls } = scripted(
			{ statusCode: 503, body: 'down' },
			{ statusCode: 502, body: 'down' },
			{ statusCode: 200, body: { ok: 1 } },
		);

		const response = await ozonRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ ok: 1 });
		expect(calls).toHaveLength(3);
		expect(vi.mocked(sleep).mock.calls.map((c) => c[0])).toEqual([1000, 3000]);
	});

	it('fails after the retries of a read are used up', async () => {
		const { ctx, calls } = scripted({ statusCode: 500, body: {} });

		const error = await fail(ozonRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(3);
		expect(error.httpCode).toBe('500');
	});

	it('never repeats a write', async () => {
		const { ctx, calls } = scripted({ statusCode: 500, body: {} });

		await fail(ozonRequest(ctx, { path: '/v1/x', write: true }));

		expect(calls).toHaveLength(1);
	});

	it('does not repeat when retry is false', async () => {
		const { ctx, calls } = scripted({ statusCode: 500, body: {} });

		await fail(ozonRequest(ctx, { path: '/v1/x', retry: false }));

		expect(calls).toHaveLength(1);
	});

	it('treats "Circle is open" on a 4xx as transient for reads', async () => {
		const { ctx, calls } = scripted(
			{ statusCode: 400, body: { code: 3, message: 'Circle is open' } },
			{ statusCode: 200, body: { ok: 1 } },
		);

		const response = await ozonRequest(ctx, { path: '/v1/x' });

		expect(response.body).toEqual({ ok: 1 });
		expect(calls).toHaveLength(2);
	});

	it('does not repeat "Circle is open" for writes', async () => {
		const { ctx, calls } = scripted({ statusCode: 400, body: { message: 'Circle is open' } });

		const error = await fail(ozonRequest(ctx, { path: '/v1/x', write: true }));

		expect(calls).toHaveLength(1);
		expect(error.description).toContain('too many requests');
	});

	it('does not repeat an ordinary 4xx', async () => {
		const { ctx, calls } = scripted({ statusCode: 400, body: { code: 3, message: 'bad field' } });

		const error = await fail(ozonRequest(ctx, { path: '/v1/x' }));

		expect(calls).toHaveLength(1);
		expect(error.message).toBe('Ozon (/v1/x): bad field');
	});
});

describe('ozonRequest error texts', () => {
	const failing = async (statusCode: number, body: unknown, premium?: string) =>
		await fail(
			ozonRequest(scripted({ statusCode, body }).ctx, { path: '/v1/x', premium, write: true }),
		);

	it('explains a blocked company', async () => {
		const error = await failing(403, { code: 7, message: 'Company is blocked' });

		expect(error.description).toContain('blocked API access');
	});

	it('explains an invalid Api-Key', async () => {
		const error = await failing(401, {
			code: 16,
			message: 'Invalid Api-Key, please contact support',
		});

		expect(error.description).toContain('Client ID and API key do not match');
	});

	it('explains a deactivated key', async () => {
		const error = await failing(401, { message: 'Api-Key is deactivated' });

		expect(error.description).toContain('expired or was turned off');
	});

	it('explains a missing role', async () => {
		const error = await failing(403, { message: 'Request is missing a required role' });

		expect(error.description).toContain('no role for this method');
	});

	it('names the subscription from the operation in the subscription hint', async () => {
		const error = await failing(403, { message: 'Subscription required' }, 'Premium Plus');

		expect(error.description).toContain('needs the Premium Plus subscription');
	});

	it('gives a generic subscription hint without a known subscription', async () => {
		const error = await failing(403, { message: 'Subscription required' });

		expect(error.description).toContain('Ozon Premium subscription');
	});

	it('adds a hint to a 404', async () => {
		const error = await failing(404, { message: 'not found' });

		expect(error.description).toContain('Check the IDs');
	});

	it('parses an error wrapped in { error: {...} }', async () => {
		const error = await failing(400, { error: { code: 'X', message: 'wrapped text' } });

		expect(error.message).toBe('Ozon (/v1/x): wrapped text');
	});

	it('uses the status when the body says nothing', async () => {
		const error = await failing(400, '');

		expect(error.message).toBe('Ozon (/v1/x) answered with HTTP 400');
	});

	it('lists the detail lines of the answer in the description', async () => {
		const error = await failing(400, {
			message: 'invalid request',
			details: [{ field: 'items.0.sku', message: 'must be positive', code: 'E1' }],
		});

		expect(error.description).toContain('items.0.sku: must be positive (E1)');
	});

	it('does not repeat the message as the description of a validation error', async () => {
		const error = await failing(400, {
			code: 3,
			message: 'Filter: value is required',
			details: [{ typeUrl: 'x', value: 'Filter: value is required' }],
		});

		expect(error.description).toBe(
			'Ozon rejected the request: correct the field the message names and run again.',
		);
	});

	it('wraps a transport failure into a NodeApiError', async () => {
		const { ctx } = fakeContext({}, () => {
			throw new Error('ECONNRESET');
		});

		const error = await fail(ozonRequest(ctx, { path: '/v1/x' }));

		expect(error.name).toBe('NodeApiError');
	});
});

describe('describeOzonError', () => {
	it('reads message and code of a flat body', () => {
		expect(describeOzonError({ code: 5, message: 'nope', details: [] })).toEqual({
			message: 'nope',
			code: 5,
			details: [],
		});
	});

	it('takes the first detail as the message when there is none', () => {
		const info = describeOzonError({ details: [{ message: 'first' }, { message: 'second' }] });

		expect(info.message).toBe('first');
		expect(info.details).toEqual(['second']);
	});

	it('names the role to give the key when the role is missing', () => {
		expect(
			errorHint({
				statusCode: 403,
				message: 'Api-key is missing a required role',
				roles: ['Review read only', 'Review'],
			}),
		).toBe(
			'The API key has no role for this method. Generate a key with the role Review read only or Review (or Admin) in Settings → Seller API.',
		);
	});

	it('names the roles in a plain access denied error', () => {
		expect(
			errorHint({ statusCode: 403, message: 'access denied', roles: ['Posting FBS'] }),
		).toContain('the role Posting FBS (or Admin)');
	});

	it('explains "chat disabled" as chats switched off for the account', () => {
		expect(
			errorHint({
				statusCode: 403,
				message: 'CheckChatEnabled failed: chat disabled',
				premium: 'Premium Plus',
			}),
		).toMatch(/^Chats with buyers are switched off for this seller account\. .*Premium Plus/);
	});

	it('drops details that repeat the message', () => {
		const info = describeOzonError({
			code: 3,
			message: 'Filter: value is required',
			details: [{ typeUrl: 'x', value: 'Filter: value is required' }],
		});

		expect(info.details).toEqual([]);
	});

	it('uses a plain text body as the message', () => {
		expect(describeOzonError('Bad Gateway').message).toBe('Bad Gateway');
	});

	it('parses a JSON string and a buffer', () => {
		expect(describeOzonError('{"message":"m"}').message).toBe('m');
		expect(describeOzonError(Buffer.from('{"message":"b"}')).message).toBe('b');
	});

	it('returns no details for an empty body', () => {
		expect(describeOzonError(undefined)).toEqual({ details: [] });
	});
});

describe('helpers', () => {
	it('parseBody leaves non-JSON text and returns undefined for blank text', () => {
		expect(parseBody('plain')).toBe('plain');
		expect(parseBody('  ')).toBeUndefined();
	});

	it('retryAfterSeconds reads seconds and HTTP dates', () => {
		const now = Date.parse('2026-12-17T10:00:00Z');
		expect(retryAfterSeconds({ 'Retry-After': '7' })).toBe(7);
		expect(retryAfterSeconds({ 'retry-after': 'Thu, 17 Dec 2026 10:00:30 GMT' }, now)).toBe(30);
		expect(retryAfterSeconds({}, now)).toBeUndefined();
	});

	it('errorHint says nothing for an unknown 400', () => {
		expect(errorHint({ statusCode: 400, message: 'x' })).toBeUndefined();
	});

	it('errorHint suggests the IP restriction fix', () => {
		expect(errorHint({ statusCode: 403, message: 'API key restricted to specific IP' })).toContain(
			'certain IP addresses',
		);
	});
});
