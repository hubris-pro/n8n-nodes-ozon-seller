import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it, vi } from 'vitest';
import { pickNew, SEEN_MAX, toMs, type PollState } from '../nodes/OzonSellerPollTrigger/lib/state';
import {
	EVENTS,
	OzonSellerPollTrigger,
	MAX_POLL_PAGES,
	POLL_RATE_HINT,
} from '../nodes/OzonSellerPollTrigger/OzonSellerPollTrigger.node';
import { fakeContext, ok, type Responder } from './helpers';

vi.mock('n8n-workflow', async (orig) => ({
	...(await orig<typeof import('n8n-workflow')>()),
	sleep: vi.fn(async () => {}),
}));

const trigger = new OzonSellerPollTrigger();

function poll(
	params: IDataObject,
	respond: Responder,
	staticData: IDataObject = {},
	mode: 'trigger' | 'manual' = 'trigger',
) {
	const made = fakeContext(params, respond, { staticData, mode });
	return { ...made, run: () => trigger.poll.call(made.ctx) };
}

const review = (id: string, minute: number) => ({
	id,
	published_at: new Date(Date.UTC(2026, 11, 17, 10, minute)).toISOString(),
});

describe('pickNew', () => {
	const c = (id: string, t: number) => ({ id, t, json: { id } });

	it('reports nothing on the first call, remembers the IDs and sets the floor to 0', () => {
		const state: PollState = {};

		expect(pickNew(state, [c('a', 10), c('b', 20)])).toEqual([]);
		expect(state.floor).toBe(0);
		expect(state.seen?.map((e) => e.id).sort()).toEqual(['a', 'b']);
	});

	it('reports an element that shows up late with an older date than the first poll saw', () => {
		const state: PollState = {};
		pickNew(state, [c('b', 20)]);

		expect(pickNew(state, [c('late', 5), c('b', 20)]).map((x) => x.id)).toEqual(['late']);
	});

	it('reports unseen items oldest first, once', () => {
		const state: PollState = {};
		pickNew(state, [c('a', 10)]);

		expect(pickNew(state, [c('c', 30), c('b', 20), c('a', 10)]).map((x) => x.id)).toEqual([
			'b',
			'c',
		]);
		expect(pickNew(state, [c('c', 30), c('b', 20)])).toEqual([]);
	});

	it('forgets IDs beyond the limit and never reports them again', () => {
		const state: PollState = {};
		pickNew(state, [c('old', 1)]);
		const many = Array.from({ length: SEEN_MAX + 5 }, (_, k) => c(`n${k}`, 100 + k));
		pickNew(state, many);

		expect(state.seen).toHaveLength(SEEN_MAX);
		expect(pickNew(state, [c('old', 1)])).toEqual([]);
	});

	it('toMs reads ISO text, seconds and milliseconds', () => {
		expect(toMs('2026-12-17T10:00:00Z')).toBe(Date.UTC(2026, 11, 17, 10));
		expect(toMs(1_800_000_000)).toBe(1_800_000_000_000);
		expect(toMs(1_800_000_000_000)).toBe(1_800_000_000_000);
		expect(toMs('')).toBeUndefined();
	});
});

describe('Ozon Seller Poll Trigger', () => {
	it('returns null on the first poll and remembers; the second returns only new reviews, oldest first', async () => {
		const staticData: IDataObject = {};
		let list = [review('b', 2), review('a', 1)];
		const respond: Responder = () => ok({ reviews: list });

		const first = poll({ event: 'newReview' }, respond, staticData);
		expect(await first.run()).toBeNull();
		expect(first.calls).toHaveLength(1);

		list = [review('d', 4), review('c', 3), review('b', 2)];
		const second = poll({ event: 'newReview' }, respond, staticData);
		const result = await second.run();

		expect(result?.[0].map((i) => i.json.id)).toEqual(['c', 'd']);
	});

	it('returns null when the second poll finds nothing new', async () => {
		const staticData: IDataObject = {};
		const respond: Responder = () => ok({ reviews: [review('a', 1)] });
		await poll({ event: 'newReview' }, respond, staticData).run();

		expect(await poll({ event: 'newReview' }, respond, staticData).run()).toBeNull();
	});

	it('starts over when the chosen event changes', async () => {
		const staticData: IDataObject = {};
		await poll({ event: 'newReview' }, () => ok({ reviews: [review('a', 1)] }), staticData).run();

		const other = poll(
			{ event: 'newQuestion' },
			() => ok({ questions: [review('q', 1)] }),
			staticData,
		);

		expect(await other.run()).toBeNull();
		expect(staticData.event).toBe('newQuestion');
	});

	it('returns the latest item in manual mode', async () => {
		const { run } = poll(
			{ event: 'newReview' },
			() => ok({ reviews: [review('a', 1), review('c', 3), review('b', 2)] }),
			{},
			'manual',
		);

		const result = await run();

		expect(result?.[0].map((i) => i.json.id)).toEqual(['c']);
	});

	it('throws the "nothing" text in manual mode when the list is empty', async () => {
		const { run } = poll({ event: 'newReview' }, () => ok({ reviews: [] }), {}, 'manual');

		await expect(run()).rejects.toThrow('There are no reviews yet, so there is nothing to show');
	});

	it('does not touch the stored state in manual mode', async () => {
		const staticData: IDataObject = {};
		await poll(
			{ event: 'newReview' },
			() => ok({ reviews: [review('a', 1)] }),
			staticData,
			'manual',
		).run();

		expect(staticData).toEqual({});
	});

	it('fails on an unknown event', async () => {
		const { run } = poll({ event: 'nope' }, () => ok({}));

		await expect(run()).rejects.toThrow('Unknown event: nope');
	});

	it('combines chat_id and last_message_id into the item id', async () => {
		const staticData: IDataObject = {};
		const chat = (last: string) => ({ chat: { chat_id: 'C1' }, last_message_id: last });
		let chats = [chat('m1')];
		const respond: Responder = () => ok({ chats });
		await poll({ event: 'newChatMessage' }, respond, staticData).run();

		chats = [chat('m2')];
		const result = await poll({ event: 'newChatMessage' }, respond, staticData).run();

		expect(result?.[0]).toHaveLength(1);
		expect((staticData.seen as Array<{ id: string }>).map((s) => s.id).sort()).toEqual([
			'C1:m1',
			'C1:m2',
		]);
	});

	it('passes retry false: a 429 fails at once with the poll interval advice', async () => {
		const { run, calls } = poll({ event: 'newReview' }, () => ({
			statusCode: 429,
			headers: { 'Retry-After': '1' },
			body: {},
		}));

		await expect(run()).rejects.toMatchObject({
			message: expect.stringContaining('rate limit'),
			description: expect.stringContaining(POLL_RATE_HINT),
		});
		expect(calls).toHaveLength(1);
	});

	it('does not retry a 5xx either', async () => {
		const { run, calls } = poll({ event: 'newReview' }, () => ({ statusCode: 503, body: {} }));

		await expect(run()).rejects.toBeDefined();
		expect(calls).toHaveLength(1);
	});
});

describe('request bodies per event', () => {
	const bodyOf = async (event: string, options: IDataObject = {}) => {
		const { run, calls } = poll({ event, options }, () => ok({}));
		await run();
		return { path: calls[0].path, body: calls[0].body as IDataObject };
	};

	it('asks reviews 100 at a time, newest first', async () => {
		expect(await bodyOf('newReview')).toEqual({
			path: '/v2/review/list',
			body: { limit: 100, sort_dir: 'DESC', filters: { status: 'ALL' } },
		});
	});

	it('asks only NEW discount requests, 50 at a time', async () => {
		expect(await bodyOf('newDiscountRequest')).toEqual({
			path: '/v2/actions/discounts-task/list',
			body: { limit: 50, status: 'NEW' },
		});
	});

	it('asks unread opened chats', async () => {
		const { body } = await bodyOf('newChatMessage');

		expect(body).toEqual({ limit: 100, filter: { chat_status: 'OPENED', unread_only: true } });
	});

	it('asks cancellation requests that wait for approval', async () => {
		const { body } = await bodyOf('newCancellationRequest');

		expect(body.filters).toEqual({ state: 'ON_APPROVAL' });
	});

	it('builds the FBS window from lookbackDays up to now', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
		try {
			const { path, body } = await bodyOf('newFbsShipment', { lookbackDays: 3 });

			expect(path).toBe('/v4/posting/fbs/list');
			expect(body.filter).toEqual({
				since: '2026-12-14T12:00:00.000Z',
				to: '2026-12-17T12:00:00.000Z',
			});
			expect(body.limit).toBe(100);
		} finally {
			vi.useRealTimers();
		}
	});

	it('looks back 7 days by default for FBO shipments and returns', async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
		try {
			const fbo = await bodyOf('newFboShipment');
			const returns = await bodyOf('newReturn');
			expect(fbo.body.limit).toBe(100);

			expect((fbo.body.filter as IDataObject).since).toBe('2026-12-10T12:00:00.000Z');
			expect(returns.body.filter).toEqual({
				logistic_return_date: {
					time_from: '2026-12-10T12:00:00.000Z',
					time_to: '2026-12-17T12:00:00.000Z',
				},
			});
		} finally {
			vi.useRealTimers();
		}
	});

	it('has a spec for every event of the dropdown', () => {
		const options = trigger.description.properties.find((p) => p.name === 'event')
			?.options as Array<{ value: string }>;

		expect(options.map((o) => o.value).sort()).toEqual(Object.keys(EVENTS).sort());
	});
});

describe('reading several pages', () => {
	const chat = (id: string, last: string) => ({ chat: { chat_id: id }, last_message_id: last });

	/** Pages of a cursor list: page n has cursor `c<n+1>` and has_next until the last one. */
	const chatPages = (pages: ReturnType<typeof chat>[][]): Responder => {
		return (call) => {
			const cursor = (call.body as IDataObject).cursor as string | undefined;
			const n = cursor ? Number(cursor.slice(1)) : 0;
			return ok({
				chats: pages[n] ?? [],
				cursor: `c${n + 1}`,
				has_next: n + 1 < pages.length,
			});
		};
	};

	it('has a page description with a way to the next page for every event', () => {
		for (const [event, spec] of Object.entries(EVENTS)) {
			expect(['lastId', 'cursor'], event).toContain(spec.page.kind);
			expect(typeof spec.page.newestFirst, event).toBe('boolean');
			expect(Boolean(spec.page.next || spec.page.lastIdFrom), event).toBe(true);
		}
	});

	it('reads all pages of a list that is not newest first, on the first poll too', async () => {
		const respond = chatPages([[chat('a', '1')], [chat('b', '1')], [chat('c', '1')]]);
		const { run, calls, staticData } = poll({ event: 'newChatMessage' }, respond);

		expect(await run()).toBeNull();

		expect(calls).toHaveLength(3);
		expect((calls[1].body as IDataObject).cursor).toBe('c1');
		expect((staticData.seen as unknown[]).length).toBe(3);
	});

	it('reports an element from a later page on the next poll', async () => {
		const staticData: IDataObject = {};
		await poll(
			{ event: 'newChatMessage' },
			chatPages([[chat('a', '1')], [chat('b', '1')]]),
			staticData,
		).run();

		const result = await poll(
			{ event: 'newChatMessage' },
			chatPages([[chat('a', '1')], [chat('b', '1')], [chat('c', '1')]]),
			staticData,
		).run();

		expect(result?.[0].map((i) => (i.json.chat as IDataObject).chat_id)).toEqual(['c']);
	});

	it('reads at most MAX_POLL_PAGES pages', async () => {
		const respond: Responder = (call) =>
			ok({
				chats: [chat(String((call.body as IDataObject).cursor ?? 'start'), '1')],
				cursor: `c${Math.random()}`,
				has_next: true,
			});
		const { run, calls } = poll({ event: 'newChatMessage' }, respond);

		await run();

		expect(MAX_POLL_PAGES).toBe(10);
		expect(calls).toHaveLength(MAX_POLL_PAGES);
	});

	it('reads one page of a newest-first list on the first poll, even if Ozon has more', async () => {
		const { run, calls } = poll({ event: 'newReview' }, () =>
			ok({ reviews: [review('a', 1)], last_id: 'L1', has_next: true }),
		);

		await run();

		expect(calls).toHaveLength(1);
	});

	it('stops a newest-first list at the first page that holds a known id', async () => {
		const staticData: IDataObject = {};
		await poll(
			{ event: 'newReview' },
			() => ok({ reviews: [review('a', 1)], has_next: false }),
			staticData,
		).run();
		const pages: Record<string, IDataObject[]> = {
			'': [review('d', 4), review('c', 3)],
			L1: [review('b', 2), review('a', 1)],
			L2: [review('z', 0)],
		};
		const respond: Responder = (call) => {
			const key = String((call.body as IDataObject).last_id ?? '');
			return ok({ reviews: pages[key], last_id: key === '' ? 'L1' : 'L2', has_next: true });
		};
		const next = poll({ event: 'newReview' }, respond, staticData);

		const result = await next.run();

		expect(next.calls).toHaveLength(2);
		expect(result?.[0].map((i) => i.json.id)).toEqual(['b', 'c', 'd']);
	});

	it('stops when has_next is false', async () => {
		const staticData: IDataObject = {};
		await poll({ event: 'newReview' }, () => ok({ reviews: [review('a', 1)] }), staticData).run();
		const next = poll(
			{ event: 'newReview' },
			() => ok({ reviews: [review('b', 2)], last_id: 'L', has_next: false }),
			staticData,
		);

		await next.run();

		expect(next.calls).toHaveLength(1);
	});

	it('follows lastIdFrom when the answer has no token', async () => {
		const respond: Responder = (call) => {
			const last = (call.body as IDataObject).last_id;
			const tasks = last === undefined ? [{ id: 7 }] : last === 7 ? [{ id: 3 }] : [];
			return ok({ tasks });
		};
		const { run, calls } = poll({ event: 'newDiscountRequest' }, respond);

		await run();

		expect(calls.map((c) => (c.body as IDataObject).last_id)).toEqual([undefined, 7, 3]);
	});

	it('reads one page in manual mode', async () => {
		const { run, calls } = poll(
			{ event: 'newChatMessage' },
			chatPages([[chat('a', '1')], [chat('b', '1')]]),
			{},
			'manual',
		);

		await run();

		expect(calls).toHaveLength(1);
	});
});
