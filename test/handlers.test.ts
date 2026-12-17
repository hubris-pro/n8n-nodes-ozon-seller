import { describe, expect, it, vi } from 'vitest';
import {
	HANDLERS as financeHandlers,
	reportCode,
	waitForReport,
} from '../nodes/OzonFinance/handlers';
import { HANDLERS as sellerHandlers } from '../nodes/OzonSeller/handlers';
import ozonFinance from '../nodes/shared/catalog/ozonFinance.json';
import ozonSeller from '../nodes/shared/catalog/ozonSeller.json';
import type { Catalog, CatalogOperation } from '../nodes/shared/catalog/types';
import { callsTo, fakeContext, ok, routes, type FakeResponse } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

const find = (catalog: unknown, resource: string, value: string) =>
	(catalog as Catalog).operations.find(
		(o) => o.resource === resource && o.value === value,
	) as CatalogOperation;

describe('Chat → Send File', () => {
	const op = find(ozonSeller, 'chat', 'sendFile');

	const send = async (params: Record<string, unknown>, fileName = 'invoice.pdf') => {
		const made = fakeContext(
			{ chat_id: 'chat-1', chatId: 'chat-1', ...params },
			routes({ [`POST ${op.path}`]: ok({ result: 'success' }) }),
		);
		made.helpers.assertBinaryData.mockReturnValue({ fileName, mimeType: 'application/pdf' });
		const items = await sellerHandlers.sendFile(made.ctx, 0, op);
		return { ...made, items };
	};

	it('has a handler registered under the catalog custom name', () => {
		expect(op.custom).toBe('sendFile');
	});

	it('sends the file as base64 with the name of the binary and the chat id', async () => {
		const { calls } = await send({ binaryPropertyName: 'data' });

		expect(calls).toHaveLength(1);
		expect(calls[0].body).toMatchObject({
			chat_id: 'chat-1',
			base64_content: Buffer.from('file-bytes').toString('base64'),
			name: 'invoice.pdf',
		});
	});

	it('prefers the File Name parameter over the name of the binary', async () => {
		const { calls } = await send({ fileName: '  custom.pdf ' });

		expect((calls[0].body as { name: string }).name).toBe('custom.pdf');
	});

	it('falls back to "file" when nothing names the file', async () => {
		const { calls } = await send({}, '');

		expect((calls[0].body as { name: string }).name).toBe('file');
	});
});

describe('reportCode', () => {
	it('reads result.code and code', () => {
		expect(reportCode({ result: { code: 'R1' } })).toBe('R1');
		expect(reportCode({ code: 'R2' })).toBe('R2');
		expect(reportCode({})).toBeUndefined();
	});
});

describe('Report → create', () => {
	const op = find(ozonFinance, 'report', 'reportProductsCreate');
	const create = financeHandlers.createReport;
	const FILE = 'https://cdn.ozon.ru/reports/products.xlsx';

	/** Create answers with a code; info answers follow the given statuses. */
	function reportRoutes(infos: FakeResponse[]) {
		let n = 0;
		return routes({
			[`POST ${op.path}`]: ok({ result: { code: 'REP-1' } }),
			'POST /v1/report/info': () => infos[Math.min(n++, infos.length - 1)],
		});
	}

	const params = {
		waitForReport: true,
		waitMinutes: 5,
		downloadFile: true,
		binaryPropertyName: 'data',
	};
	const download = () => ({
		body: Buffer.from('xlsx'),
		headers: { 'content-type': 'application/octet-stream' },
	});

	it('is registered for every createReport operation', () => {
		expect(op.custom).toBe('createReport');
	});

	it('waits while the report is waiting and then downloads the file', async () => {
		const { ctx, calls, helpers } = fakeContext(
			params,
			reportRoutes([
				ok({ result: { status: 'waiting' } }),
				ok({ result: { status: 'processing' } }),
				ok({ result: { status: 'success', file: FILE } }),
			]),
			{ download },
		);

		const [item] = await create(ctx, 0, op);

		expect(callsTo(calls, '/v1/report/info')).toHaveLength(3);
		expect((callsTo(calls, '/v1/report/info')[0].body as { code: string }).code).toBe('REP-1');
		expect(helpers.httpRequest).toHaveBeenCalledWith(expect.objectContaining({ url: FILE }));
		expect(item.json).toMatchObject({ status: 'success', fileName: 'products.xlsx', fileSize: 4 });
		expect(item.binary).toBeDefined();
	});

	it('returns the report info without a download when downloadFile is off', async () => {
		const { ctx, helpers } = fakeContext(
			{ ...params, downloadFile: false },
			reportRoutes([ok({ result: { status: 'success', file: FILE } })]),
			{ download },
		);

		const [item] = await create(ctx, 0, op);

		expect(helpers.httpRequest).not.toHaveBeenCalled();
		expect(item.json).toEqual({ status: 'success', file: FILE });
	});

	it('throws with the reason when Ozon reports a failure', async () => {
		const { ctx } = fakeContext(
			params,
			reportRoutes([ok({ result: { status: 'failed', error: 'too many rows' } })]),
		);

		await expect(create(ctx, 0, op)).rejects.toThrow(
			'Ozon could not generate the report: too many rows',
		);
	});

	it('times out with a message that mentions the report code', async () => {
		const { ctx } = fakeContext(params, reportRoutes([ok({ result: { status: 'processing' } })]));
		const now = vi.spyOn(Date, 'now');
		let t = 1_000_000;
		// Every check moves the clock by 5 minutes, so the first retry would pass the deadline.
		now.mockImplementation(() => (t += 300_000));

		try {
			await expect(create(ctx, 0, op)).rejects.toMatchObject({
				message: expect.stringContaining('The report is not ready after 5 min'),
				description: expect.stringContaining('REP-1'),
			});
		} finally {
			now.mockRestore();
		}
	});

	it('returns the code and does not wait when waitForReport is off', async () => {
		const { ctx, calls } = fakeContext({ ...params, waitForReport: false }, reportRoutes([]));

		const [item] = await create(ctx, 0, op);

		expect(item.json).toEqual({ result: { code: 'REP-1' }, code: 'REP-1' });
		expect(callsTo(calls, '/v1/report/info')).toHaveLength(0);
	});

	it('does not wait when the answer has no code', async () => {
		const { ctx, calls } = fakeContext(params, routes({ [`POST ${op.path}`]: ok({ result: {} }) }));

		const [item] = await create(ctx, 0, op);

		expect(item.json.code).toBeUndefined();
		expect(calls).toHaveLength(1);
	});

	it('waitForReport asks Ozon again after the pause', async () => {
		const { ctx, calls } = fakeContext(
			{},
			routes({
				'POST /v1/report/info': (() => {
					let n = 0;
					return () => ok({ result: { status: n++ === 0 ? 'waiting' : 'success', file: FILE } });
				})(),
			}),
		);

		const info = await waitForReport(ctx, 'R', 0, 60_000, 10);

		expect(info.status).toBe('success');
		expect(calls).toHaveLength(2);
	});
});
