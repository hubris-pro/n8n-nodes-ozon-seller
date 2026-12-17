import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import type { Catalog } from '../nodes/shared/catalog/types';
import {
	answerItems,
	executeCatalog,
	fileNameFromUrl,
	runOperation,
	type OperationHandler,
} from '../nodes/shared/execute';
import { callsTo, field, fakeContext, ok, operation, routes } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

describe('runOperation without a file', () => {
	it('splits a list answer into items paired with the input item', async () => {
		const op = operation({ list: 'result.items' });
		const { ctx } = fakeContext(
			{},
			routes({ 'POST /v1/thing/get': ok({ result: { items: [{ id: 1 }, { id: 2 }] } }) }),
		);

		const items = await runOperation(ctx, 3, op);

		expect(items).toEqual([
			{ json: { id: 1 }, pairedItem: { item: 3 } },
			{ json: { id: 2 }, pairedItem: { item: 3 } },
		]);
	});

	it('outputs the unwrapped part of the answer', async () => {
		const op = operation({ unwrap: 'result' });
		const { ctx } = fakeContext(
			{},
			routes({ 'POST /v1/thing/get': ok({ result: { name: 'x' }, other: 1 }) }),
		);

		const items = await runOperation(ctx, 0, op);

		expect(items).toEqual([{ json: { name: 'x' }, pairedItem: { item: 0 } }]);
	});

	it('sends the body built from the parameters', async () => {
		const op = operation({
			fields: [field({ name: 'offerId', type: 'string', path: 'offer_id' })],
		});
		const { ctx, calls } = fakeContext(
			{ offerId: 'A1' },
			routes({ 'POST /v1/thing/get': ok({ ok: true }) }),
		);

		await runOperation(ctx, 0, op);

		expect(calls[0].body).toEqual({ offer_id: 'A1' });
	});

	it('answers { success: true } for an empty answer', async () => {
		const op = operation();
		const { ctx } = fakeContext({}, routes({ 'POST /v1/thing/get': ok('') }));

		const items = await runOperation(ctx, 0, op);

		expect(items[0].json).toEqual({ success: true });
	});

	it('pages a list and honours the limit', async () => {
		const op = operation({
			list: 'items',
			page: { kind: 'lastId', sizeKey: 'limit', max: 10, next: 'last_id' },
		});
		const { ctx, calls } = fakeContext(
			{ returnAll: false, limit: 2 },
			routes({
				'POST /v1/thing/get': ok({ items: [{ id: 1 }, { id: 2 }, { id: 3 }], last_id: 'x' }),
			}),
		);

		const items = await runOperation(ctx, 0, op);

		expect(items.map((i) => i.json.id)).toEqual([1, 2]);
		expect(calls[0].body).toEqual({ limit: 2 });
	});
});

describe('answerItems', () => {
	it('wraps scalars of an array and a scalar answer', () => {
		expect(answerItems(operation({ unwrap: 'r' }), { r: [1, { a: 2 }] })).toEqual([
			{ value: 1 },
			{ a: 2 },
		]);
		expect(answerItems(operation({ unwrap: 'r' }), { r: 5 })).toEqual([{ result: 5 }]);
	});
});

describe('runOperation with a file', () => {
	const pdf = { kind: 'binary' as const, mime: 'application/pdf', fileName: 'doc.pdf' };

	it('turns a direct PDF answer into a binary item with the catalog mime type', async () => {
		const op = operation({ output: pdf });
		const bytes = Buffer.from('%PDF-1.4');
		const { ctx, helpers, calls } = fakeContext(
			{ binaryPropertyName: 'file' },
			routes({ 'POST /v1/thing/get': { statusCode: 200, body: bytes } }),
		);

		const [item] = await runOperation(ctx, 1, op);

		expect(helpers.prepareBinaryData).toHaveBeenCalledWith(bytes, 'doc.pdf', 'application/pdf');
		expect(Object.keys(item.binary ?? {})).toEqual(['file']);
		expect(item.json).toEqual({ fileName: 'doc.pdf', mimeType: 'application/pdf', fileSize: 8 });
		expect(item.pairedItem).toEqual({ item: 1 });
		expect(calls[0].options.encoding).toBe('arraybuffer');
	});

	it('decodes a base64 file from the answer and keeps the other answer fields', async () => {
		const op = operation({ output: { ...pdf, base64Path: 'content.file' } });
		const content = Buffer.from('hello').toString('base64');
		const { ctx, helpers } = fakeContext(
			{},
			routes({ 'POST /v1/thing/get': ok({ content: { file: content }, status: 'done' }) }),
		);

		const [item] = await runOperation(ctx, 0, op);

		expect(vi.mocked(helpers.prepareBinaryData).mock.calls[0][0].toString()).toBe('hello');
		expect(item.json).toMatchObject({ status: 'done', fileSize: 5 });
		expect(Object.keys(item.binary ?? {})).toEqual(['data']);
	});

	it('fails when the base64 file is missing from the answer', async () => {
		const op = operation({ output: { ...pdf, base64Path: 'file' } });
		const { ctx } = fakeContext({}, routes({ 'POST /v1/thing/get': ok({ other: 1 }) }));

		await expect(runOperation(ctx, 0, op)).rejects.toThrow('Ozon returned no file in the answer.');
	});

	describe('link outputs', () => {
		const op = operation({ output: { ...pdf, urlPath: 'result.url' } });
		const link = 'https://cdn.ozon.ru/files/labels%201.pdf?sig=1';

		it('downloads the file when downloadFile is on', async () => {
			const { ctx, helpers } = fakeContext(
				{ downloadFile: true },
				routes({ 'POST /v1/thing/get': ok({ result: { url: link } }) }),
				{
					download: () => ({
						body: Buffer.from('abc'),
						headers: { 'content-type': 'application/pdf; charset=x' },
					}),
				},
			);

			const [item] = await runOperation(ctx, 0, op);

			expect(helpers.httpRequest).toHaveBeenCalledTimes(1);
			expect(item.json).toMatchObject({
				fileName: 'labels 1.pdf',
				mimeType: 'application/pdf',
				fileSize: 3,
			});
			expect(item.json.result).toEqual({ url: link });
			expect(item.binary).toBeDefined();
		});

		it('falls back to the catalog mime type for an octet-stream download', async () => {
			const { ctx, helpers } = fakeContext(
				{},
				routes({ 'POST /v1/thing/get': ok({ result: { url: link } }) }),
				{
					download: () => ({
						body: Buffer.from('abc'),
						headers: { 'content-type': 'application/octet-stream' },
					}),
				},
			);

			await runOperation(ctx, 0, op);

			expect(vi.mocked(helpers.prepareBinaryData).mock.calls[0][2]).toBe('application/pdf');
		});

		it('returns the answer with the link and downloads nothing when downloadFile is off', async () => {
			const { ctx, helpers } = fakeContext(
				{ downloadFile: false },
				routes({ 'POST /v1/thing/get': ok({ result: { url: link } }) }),
			);

			const [item] = await runOperation(ctx, 0, op);

			expect(helpers.httpRequest).not.toHaveBeenCalled();
			expect(item.json).toEqual({ result: { url: link } });
			expect(item.binary).toBeUndefined();
		});

		it('marks fileReady false when the answer has no link yet', async () => {
			const { ctx, helpers } = fakeContext(
				{ downloadFile: true },
				routes({ 'POST /v1/thing/get': ok({ result: { url: '' }, status: 'PENDING' }) }),
			);

			const [item] = await runOperation(ctx, 0, op);

			expect(helpers.httpRequest).not.toHaveBeenCalled();
			expect(item.json).toMatchObject({ status: 'PENDING', fileReady: false });
		});
	});
});

describe('multipart requests', () => {
	it('sends a FormData with the fields and the input file', async () => {
		const op = operation({
			contentType: 'multipart',
			fields: [
				field({ name: 'title', type: 'string', path: 'title' }),
				field({ name: 'file', type: 'binary', path: 'file', default: 'data' }),
			],
		});
		const { ctx, calls } = fakeContext(
			{ title: 'T', file: 'data' },
			routes({ 'POST /v1/thing/get': ok({}) }),
		);

		await runOperation(ctx, 0, op);

		const form = calls[0].options.body as FormData;
		expect(form).toBeInstanceOf(FormData);
		expect(form.get('title')).toBe('T');
		expect((form.get('file') as File).name).toBe('data.pdf');
	});
});

describe('base64 files in a JSON body', () => {
	it('puts the input file into the JSON body as base64 text', async () => {
		const op = operation({
			fields: [
				field({ name: 'receiptNumber', type: 'string', path: 'receipt_number' }),
				field({ name: 'content', type: 'binary', path: 'content', default: 'data', base64: true }),
			],
		});
		const { ctx, calls } = fakeContext(
			{ receiptNumber: '1', content: 'data' },
			routes({ 'POST /v1/thing/get': ok({}) }),
		);

		await runOperation(ctx, 0, op);

		const body = calls[0].options.body as IDataObject;
		expect(body.receipt_number).toBe('1');
		expect(typeof body.content).toBe('string');
		expect(Buffer.from(body.content as string, 'base64').length).toBeGreaterThan(0);
	});
});

describe('fileNameFromUrl', () => {
	it('takes the last path part and ignores the query', () => {
		expect(fileNameFromUrl('https://x.ru/a/b/report.xlsx?x=1', 'f')).toBe('report.xlsx');
	});

	it('uses the fallback when there is no extension or the link is broken', () => {
		expect(fileNameFromUrl('https://x.ru/a/b', 'fallback.bin')).toBe('fallback.bin');
		expect(fileNameFromUrl('not a url', 'fallback.bin')).toBe('fallback.bin');
	});
});

describe('executeCatalog', () => {
	const catalog = {
		node: 'test',
		source: 'x',
		resources: [{ value: 'thing', name: 'Thing' }],
		operations: [
			operation(),
			operation({ value: 'special', custom: 'myHandler', path: '/v1/thing/special' }),
			operation({ value: 'bySpelling', path: '/v1/thing/by' }),
		],
	} as unknown as Catalog;

	it('runs the generic handler and returns one output array', async () => {
		const { ctx } = fakeContext(
			{ resource: 'thing', operation: 'get' },
			routes({ 'POST /v1/thing/get': ok({ a: 1 }) }),
		);

		const result = await executeCatalog(ctx, catalog);

		expect(result).toEqual([[{ json: { a: 1 }, pairedItem: { item: 0 } }]]);
	});

	it('runs every input item', async () => {
		const { ctx, calls } = fakeContext(
			{ resource: 'thing', operation: 'get' },
			routes({ 'POST /v1/thing/get': ok({ a: 1 }) }),
			{ input: [{}, {}, {}] },
		);

		const [items] = await executeCatalog(ctx, catalog);

		expect(items.map((i) => i.pairedItem)).toEqual([{ item: 0 }, { item: 1 }, { item: 2 }]);
		expect(callsTo(calls, '/v1/thing/get')).toHaveLength(3);
	});

	it('throws for an unknown operation', async () => {
		const { ctx } = fakeContext({ resource: 'thing', operation: 'nope' }, routes({}));

		await expect(executeCatalog(ctx, catalog)).rejects.toThrow('Unsupported operation: thing.nope');
	});

	it('uses the handler named by op.custom', async () => {
		const handler: OperationHandler = vi.fn(async () => [{ json: { custom: true } }]);
		const { ctx } = fakeContext({ resource: 'thing', operation: 'special' }, routes({}));

		const result = await executeCatalog(ctx, catalog, { myHandler: handler });

		expect(result).toEqual([[{ json: { custom: true } }]]);
		expect(handler).toHaveBeenCalledWith(ctx, 0, catalog.operations[1]);
	});

	it('uses a handler found by "resource.operation"', async () => {
		const handler: OperationHandler = vi.fn(async () => [{ json: { byKey: true } }]);
		const { ctx } = fakeContext({ resource: 'thing', operation: 'bySpelling' }, routes({}));

		const result = await executeCatalog(ctx, catalog, { 'thing.bySpelling': handler });

		expect(result[0][0].json).toEqual({ byKey: true });
	});

	it('returns { error } for a failed item when continueOnFail is on', async () => {
		const { ctx } = fakeContext(
			{ resource: 'thing', operation: 'get' },
			routes({ 'POST /v1/thing/get': { statusCode: 400, body: { message: 'bad' } } }),
			{ continueOnFail: true },
		);

		const [items] = await executeCatalog(ctx, catalog);

		expect(items).toEqual([
			{ json: { error: 'Ozon (/v1/thing/get): bad' }, pairedItem: { item: 0 } },
		]);
	});

	it('throws the error with the item index when continueOnFail is off', async () => {
		const { ctx } = fakeContext(
			{ resource: 'thing', operation: 'get' },
			routes({ 'POST /v1/thing/get': { statusCode: 400, body: { message: 'bad' } } }),
			{ input: [{}, {}] },
		);

		await expect(executeCatalog(ctx, catalog)).rejects.toMatchObject({
			message: 'Ozon (/v1/thing/get): bad',
			context: { itemIndex: 0 },
		});
	});

	it('wraps an unknown error into a NodeOperationError', async () => {
		const handler: OperationHandler = async () => {
			throw new Error('boom');
		};
		const { ctx } = fakeContext({ resource: 'thing', operation: 'special' }, routes({}));

		await expect(executeCatalog(ctx, catalog, { myHandler: handler })).rejects.toMatchObject({
			name: 'NodeOperationError',
			message: 'boom',
		});
	});
});
