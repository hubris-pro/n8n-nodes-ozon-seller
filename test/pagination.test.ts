import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import type { CatalogPage } from '../nodes/shared/catalog/types';
import { listOf, pageSize, paginate } from '../nodes/shared/pagination';
import { operation } from './helpers';

const ids = (from: number, count: number) =>
	Array.from({ length: count }, (_, i) => ({ id: from + i }));

function run(
	page: CatalogPage,
	answers: (body: IDataObject, n: number) => unknown,
	opts: { returnAll?: boolean; limit?: number; listKey?: string } = {},
	wait: (ms: number) => Promise<void> = async () => {},
) {
	const op = operation({ page, list: 'items', listKey: opts.listKey });
	const bodies: IDataObject[] = [];
	const promise = paginate(
		op,
		{ filter: 'x' },
		async (body) => {
			bodies.push(body);
			return answers(body, bodies.length - 1);
		},
		opts.returnAll ?? true,
		opts.limit ?? 0,
		wait,
	);
	return { promise, bodies };
}

describe('paginate lastId', () => {
	const page: CatalogPage = { kind: 'lastId', sizeKey: 'limit', max: 3, next: 'last_id' };

	it('follows the next token until the page comes back short', async () => {
		const { promise, bodies } = run(page, (_b, n) =>
			n === 0 ? { items: ids(1, 3), last_id: 'T1' } : { items: ids(4, 1), last_id: 'T2' },
		);

		expect(await promise).toHaveLength(4);
		expect(bodies[0]).toEqual({ filter: 'x', limit: 3 });
		expect(bodies[1]).toEqual({ filter: 'x', limit: 3, last_id: 'T1' });
		expect(bodies).toHaveLength(2);
	});

	it('falls back to the lastIdFrom key of the last element when there is no next path value', async () => {
		const { promise, bodies } = run({ ...page, next: undefined, lastIdFrom: 'id' }, (_b, n) =>
			n === 0 ? { items: ids(1, 3) } : { items: [] },
		);

		await promise;

		expect(bodies[1].last_id).toBe(3);
	});

	it('stops when the token repeats', async () => {
		const { promise, bodies } = run(page, () => ({ items: ids(1, 3), last_id: 'SAME' }));

		await promise;

		expect(bodies).toHaveLength(2);
	});

	it('stops when has_next is false even with a full page', async () => {
		const { promise, bodies } = run({ ...page, hasNext: 'has_next' }, () => ({
			items: ids(1, 3),
			last_id: 'T',
			has_next: false,
		}));

		expect(await promise).toHaveLength(3);
		expect(bodies).toHaveLength(1);
	});

	it('stops on an empty page', async () => {
		const { promise, bodies } = run(page, () => ({ items: [], last_id: 'T' }));

		expect(await promise).toEqual([]);
		expect(bodies).toHaveLength(1);
	});
});

describe('paginate cursor and pageToken', () => {
	it('sends the cursor of the previous answer', async () => {
		const { promise, bodies } = run(
			{ kind: 'cursor', sizeKey: 'limit', max: 2, next: 'cursor', hasNext: 'has_next' },
			(_b, n) =>
				n === 0
					? { items: ids(1, 2), cursor: 'C1', has_next: true }
					: { items: ids(3, 2), cursor: '', has_next: false },
		);

		expect(await promise).toHaveLength(4);
		expect(bodies[1].cursor).toBe('C1');
	});

	it('sends page_token for the pageToken kind', async () => {
		const { promise, bodies } = run(
			{ kind: 'pageToken', sizeKey: 'page_size', max: 2, next: 'next_page_token' },
			(_b, n) => (n === 0 ? { items: ids(1, 2), next_page_token: 'P' } : { items: ids(3, 1) }),
		);

		await promise;

		expect(bodies[1].page_token).toBe('P');
	});
});

describe('paginate offset', () => {
	const page: CatalogPage = { kind: 'offset', sizeKey: 'limit', max: 2, total: 'total' };

	it('advances the offset and stops at the total', async () => {
		const data = ids(1, 4);
		const { promise, bodies } = run(page, (b) => ({
			items: data.slice(b.offset as number, (b.offset as number) + 2),
			total: 4,
		}));

		expect(await promise).toHaveLength(4);
		expect(bodies.map((b) => b.offset)).toEqual([0, 2]);
	});

	it('stops on a short page when there is no total', async () => {
		const { promise, bodies } = run({ ...page, total: undefined }, (_b, n) =>
			n === 0 ? { items: ids(1, 2) } : { items: ids(3, 1) },
		);

		expect(await promise).toHaveLength(3);
		expect(bodies).toHaveLength(2);
	});
});

describe('paginate page', () => {
	const page: CatalogPage = { kind: 'page', sizeKey: 'page_size', max: 2, pageCount: 'page_count' };

	it('counts pages from 1 and stops after page_count', async () => {
		const { promise, bodies } = run(page, () => ({ items: ids(1, 2), page_count: 2 }));

		expect(await promise).toHaveLength(4);
		expect(bodies.map((b) => b.page)).toEqual([1, 2]);
	});
});

describe('page size', () => {
	it('chooses the smallest allowed size that covers what is left', () => {
		const page: CatalogPage = { kind: 'lastId', sizes: [5, 10, 20, 50] };
		expect(pageSize(page, 7, 50)).toBe(10);
		expect(pageSize(page, 5, 50)).toBe(5);
		expect(pageSize(page, 1, 50)).toBe(5);
	});

	it('uses the largest allowed size when nothing covers the rest', () => {
		expect(pageSize({ kind: 'lastId', sizes: [5, 10] }, 99, 10)).toBe(10);
	});

	it('respects the minimum size and the maximum', () => {
		const page: CatalogPage = { kind: 'lastId', min: 20, max: 100 };
		expect(pageSize(page, 5, 100)).toBe(20);
		expect(pageSize(page, 500, 100)).toBe(100);
	});

	it('asks 20 and returns 5 when the minimum is 20 and the limit is 5', async () => {
		const { promise, bodies } = run(
			{ kind: 'lastId', sizeKey: 'limit', min: 20, max: 100, next: 'last_id' },
			() => ({ items: ids(1, 20), last_id: 'T' }),
			{ returnAll: false, limit: 5 },
		);

		expect(await promise).toHaveLength(5);
		expect(bodies).toHaveLength(1);
		expect(bodies[0].limit).toBe(20);
	});

	it('uses the default size of 50 when Ozon documents no maximum', async () => {
		const { promise, bodies } = run({ kind: 'lastId', sizeKey: 'limit' }, () => ({ items: [] }));

		await promise;

		expect(bodies[0].limit).toBe(50);
	});

	it('asks an allowed size for a limit and slices the result', async () => {
		const { promise, bodies } = run(
			{ kind: 'lastId', sizeKey: 'limit', sizes: [5, 10, 20], next: 'last_id' },
			() => ({ items: ids(1, 10), last_id: 'T' }),
			{ returnAll: false, limit: 7 },
		);

		expect(await promise).toHaveLength(7);
		expect(bodies[0].limit).toBe(10);
	});
});

describe('limit', () => {
	it('collects several pages up to the limit', async () => {
		const { promise, bodies } = run(
			{ kind: 'lastId', sizeKey: 'limit', max: 3, next: 'last_id' },
			(_b, n) => ({ items: ids(n * 3 + 1, 3), last_id: `T${n}` }),
			{ returnAll: false, limit: 5 },
		);

		const result = await promise;

		expect(result.map((r) => r.id)).toEqual([1, 2, 3, 4, 5]);
		expect(bodies.map((b) => b.limit)).toEqual([3, 2]);
	});

	it('throws for an operation without pagination', async () => {
		await expect(paginate(operation(), {}, async () => ({}), true, 0)).rejects.toThrow(
			'has no pagination',
		);
	});
});

describe('listOf', () => {
	it('wraps scalar elements under the listKey', () => {
		const list = listOf({ items: ['a', 'b'] }, { list: 'items', listKey: 'sku' });

		expect(list).toEqual([{ sku: 'a' }, { sku: 'b' }]);
	});

	it('uses "value" when there is no listKey', () => {
		expect(listOf({ items: [1] }, { list: 'items' })).toEqual([{ value: 1 }]);
	});

	it('turns a single object into a list of one and a missing list into empty', () => {
		expect(listOf({ items: { a: 1 } }, { list: 'items' })).toEqual([{ a: 1 }]);
		expect(listOf({}, { list: 'items' })).toEqual([]);
	});
});

describe('paginate lastId without lastIdFrom', () => {
	it('does not guess the token from `id` and stops', async () => {
		const { promise, bodies } = run({ kind: 'lastId', sizeKey: 'limit', max: 3 }, () => ({
			items: ids(1, 3),
		}));

		expect(await promise).toHaveLength(3);
		expect(bodies).toHaveLength(1);
	});

	it('stops when the collected elements reach the total', async () => {
		const { promise, bodies } = run(
			{ kind: 'lastId', sizeKey: 'limit', max: 3, next: 'last_id', total: 'total' },
			(_b, n) => ({ items: ids(n * 3 + 1, 3), last_id: `T${n}`, total: 6 }),
		);

		expect(await promise).toHaveLength(6);
		expect(bodies).toHaveLength(2);
	});

	it('keeps reading a short page when Ozon has no page size parameter', async () => {
		const { promise, bodies } = run(
			{ kind: 'cursor', next: 'cursor', hasNext: 'has_next', max: 100 },
			(_b, n) =>
				n === 0
					? { items: ids(1, 2), cursor: 'C1', has_next: true }
					: { items: ids(3, 1), cursor: 'C2', has_next: false },
		);

		expect(await promise).toHaveLength(3);
		expect(bodies).toHaveLength(2);
	});

	it('ends on a short page when the size parameter exists', async () => {
		const { promise, bodies } = run(
			{ kind: 'cursor', sizeKey: 'limit', next: 'cursor', max: 5 },
			() => ({ items: ids(1, 2), cursor: 'C1' }),
		);

		await promise;

		expect(bodies).toHaveLength(1);
	});
});

describe('paginate page kind', () => {
	const page: CatalogPage = {
		kind: 'page',
		sizeKey: 'page_size',
		max: 10,
		pageCount: 'page_count',
	};

	it('keeps one page size for the whole run', async () => {
		const { promise, bodies } = run(
			page,
			(_b, n) => ({ items: ids(n * 10 + 1, 10), page_count: 2 }),
			{ returnAll: false, limit: 15 },
		);

		const result = await promise;

		expect(bodies.map((b) => b.page_size)).toEqual([10, 10]);
		expect(result.map((r) => r.id)).toEqual(Array.from({ length: 15 }, (_, i) => i + 1));
	});

	it('starts at firstPage 0', async () => {
		const { promise, bodies } = run({ ...page, firstPage: 0 }, () => ({
			items: ids(1, 10),
			page_count: 2,
		}));

		await promise;

		expect(bodies.map((b) => b.page)).toEqual([0, 1]);
	});

	it('starts at page 1 by default', async () => {
		const { promise, bodies } = run(page, () => ({ items: ids(1, 10), page_count: 1 }));

		await promise;

		expect(bodies.map((b) => b.page)).toEqual([1]);
	});

	it('stops once as many pages were read as page_count says, whatever the first page number', async () => {
		const { promise, bodies } = run({ ...page, firstPage: 0 }, () => ({
			items: ids(1, 10),
			page_count: 3,
		}));

		await promise;

		expect(bodies).toHaveLength(3);
	});
});

describe('paginate minIntervalMs', () => {
	it('waits before every page except the first', async () => {
		const wait = vi.fn(async () => {});
		const { promise, bodies } = run(
			{ kind: 'offset', sizeKey: 'limit', max: 2, total: 'total', minIntervalMs: 60_000 },
			(b) => ({ items: ids((b.offset as number) + 1, 2), total: 6 }),
			{},
			wait,
		);

		await promise;

		expect(bodies).toHaveLength(3);
		expect(wait.mock.calls).toEqual([[60_000], [60_000]]);
	});

	it('never waits without minIntervalMs', async () => {
		const wait = vi.fn(async () => {});
		const { promise } = run(
			{ kind: 'offset', sizeKey: 'limit', max: 2, total: 'total' },
			(b) => ({ items: ids((b.offset as number) + 1, 2), total: 4 }),
			{},
			wait,
		);

		await promise;

		expect(wait).not.toHaveBeenCalled();
	});
});
