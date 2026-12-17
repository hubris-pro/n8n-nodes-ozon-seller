import type { IDataObject } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import type { ParameterSource } from '../nodes/shared/body';
import { buildBody, convertValue, getPath, setPath } from '../nodes/shared/body';
import { field, operation } from './helpers';

function source(values: IDataObject = {}, timeZone = 'Europe/Moscow'): ParameterSource {
	return {
		get: (name, fallback) => (name in values ? values[name] : fallback),
		timeZone,
		fail: (message) => {
			throw new Error(message);
		},
	};
}

const convert = (f: ReturnType<typeof field>, value: unknown, tz?: string) =>
	convertValue(f, value, source({}, tz));

describe('convertValue scalars', () => {
	it('keeps a string and drops an empty one', () => {
		const f = field({ name: 's', type: 'string' });
		expect(convert(f, 'abc')).toBe('abc');
		expect(convert(f, '')).toBeUndefined();
	});

	it('converts numeric text to a number', () => {
		expect(convert(field({ name: 'n', type: 'number' }), '12.5')).toBe(12.5);
	});

	it('keeps zero as a value', () => {
		expect(convert(field({ name: 'n', type: 'number' }), 0)).toBe(0);
	});

	it('fails on a number that is not a number', () => {
		expect(() =>
			convert(field({ name: 'n', type: 'number', displayName: 'Price' }), 'abc'),
		).toThrow('"Price" must be a number, got "abc".');
	});

	it('reads a boolean from true and "true" only', () => {
		const f = field({ name: 'b', type: 'boolean' });
		expect(convert(f, true)).toBe(true);
		expect(convert(f, 'true')).toBe(true);
		expect(convert(f, 'false')).toBe(false);
		expect(convert(f, undefined)).toBe(false);
	});

	it('passes an option through and drops an empty one', () => {
		const f = field({ name: 'o', type: 'options' });
		expect(convert(f, 'ALL')).toBe('ALL');
		expect(convert(f, '')).toBeUndefined();
	});

	it('accepts multiOptions as an array', () => {
		expect(convert(field({ name: 'm', type: 'multiOptions' }), ['A', 'B'])).toEqual(['A', 'B']);
	});

	it('splits multiOptions given as a string', () => {
		expect(convert(field({ name: 'm', type: 'multiOptions' }), 'A, B')).toEqual(['A', 'B']);
	});

	it('drops an empty multiOptions', () => {
		expect(convert(field({ name: 'm', type: 'multiOptions' }), [])).toBeUndefined();
	});

	it('passes binary field names as text', () => {
		expect(convert(field({ name: 'f', type: 'binary' }), 'data')).toBe('data');
	});
});

describe('convertValue lists', () => {
	const strings = field({ name: 'l', type: 'stringList' });
	const numbers = field({ name: 'l', type: 'numberList', displayName: 'IDs' });

	it('splits a string list on commas', () => {
		expect(convert(strings, 'a, b ,c')).toEqual(['a', 'b', 'c']);
	});

	it('splits a string list on newlines and semicolons', () => {
		expect(convert(strings, 'a\nb;c')).toEqual(['a', 'b', 'c']);
	});

	it('takes an array as it is and stringifies the elements', () => {
		expect(convert(strings, [1, 'b'])).toEqual(['1', 'b']);
	});

	it('drops an empty list', () => {
		expect(convert(strings, ' , ')).toBeUndefined();
	});

	it('parses a number list from text', () => {
		expect(convert(numbers, '1, 2\n3')).toEqual([1, 2, 3]);
	});

	it('accepts a single number as a number list', () => {
		expect(convert(numbers, 7)).toEqual([7]);
	});

	it('fails on an invalid number in a number list', () => {
		expect(() => convert(numbers, '1, x')).toThrow('"IDs" must list numbers, got "x".');
	});
});

describe('convertValue dates', () => {
	it('reads a naive date-time in Europe/Moscow and returns UTC', () => {
		const f = field({ name: 'd', type: 'dateTime' });
		expect(convert(f, '2026-12-01T10:00:00', 'Europe/Moscow')).toBe('2026-12-01T07:00:00.000Z');
	});

	it('reads a naive date-time in UTC as it is', () => {
		const f = field({ name: 'd', type: 'dateTime' });
		expect(convert(f, '2026-12-01T10:00:00', 'UTC')).toBe('2026-12-01T10:00:00.000Z');
	});

	it('keeps an explicit offset', () => {
		const f = field({ name: 'd', type: 'dateTime' });
		expect(convert(f, '2026-12-01T10:00:00+05:00', 'Europe/Moscow')).toBe(
			'2026-12-01T05:00:00.000Z',
		);
	});

	it('returns a date-only field as YYYY-MM-DD', () => {
		const f = field({ name: 'd', type: 'dateTime', dateOnly: true });
		expect(convert(f, '2026-12-01')).toBe('2026-12-01');
	});

	it('shows the local date for a date-only field given an instant', () => {
		const f = field({ name: 'd', type: 'dateTime', dateOnly: true });
		expect(convert(f, '2026-12-01T22:00:00Z', 'Europe/Moscow')).toBe('2026-12-02');
	});

	it('fails on text that is not a date', () => {
		const f = field({ name: 'd', type: 'dateTime', displayName: 'From' });
		expect(() => convert(f, 'tomorrow-ish')).toThrow('"From" is not a date: "tomorrow-ish".');
	});
});

describe('convertValue json', () => {
	it('parses a JSON string', () => {
		expect(convert(field({ name: 'j', type: 'json' }), '{"a":1}')).toEqual({ a: 1 });
	});

	it('wraps a single object into an array for array fields', () => {
		const f = field({ name: 'j', type: 'json', jsonKind: 'array' });
		expect(convert(f, '{"a":1}')).toEqual([{ a: 1 }]);
	});

	it('keeps an array of an array field as it is', () => {
		const f = field({ name: 'j', type: 'json', jsonKind: 'array' });
		expect(convert(f, '[1,2]')).toEqual([1, 2]);
	});

	it('accepts an object that is already parsed', () => {
		expect(convert(field({ name: 'j', type: 'json' }), { a: 1 })).toEqual({ a: 1 });
	});

	it('drops empty arrays and objects', () => {
		expect(convert(field({ name: 'j', type: 'json' }), '{}')).toBeUndefined();
		expect(convert(field({ name: 'j', type: 'json', jsonKind: 'array' }), '[]')).toBeUndefined();
	});

	it('fails on invalid JSON', () => {
		expect(() => convert(field({ name: 'j', type: 'json', displayName: 'Data' }), '{oops')).toThrow(
			'"Data" is not valid JSON.',
		);
	});
});

describe('convertValue fixedCollection', () => {
	const rows = field({
		name: 'items',
		type: 'fixedCollection',
		children: [
			field({ name: 'sku', type: 'number', path: 'sku', default: 0, itemRequired: true }),
			field({ name: 'price', type: 'string', path: 'price.value', default: '' }),
			field({ name: 'flag', type: 'boolean', path: 'flag', default: false }),
			field({ name: 'kind', type: 'options', path: 'kind', default: 'A' }),
			field({ name: 'tags', type: 'multiOptions', path: 'tags', default: [] }),
		],
	});

	it('turns rows filled with defaults into objects with only what the user set', () => {
		const value = {
			items: [
				{ sku: 5, price: '10', flag: false, kind: 'A', tags: [] },
				{ sku: 6, price: '', flag: true, kind: 'B', tags: ['x'] },
			],
		};

		expect(convert(rows, value)).toEqual([
			{ sku: 5, price: { value: '10' } },
			{ sku: 6, flag: true, kind: 'B', tags: ['x'] },
		]);
	});

	it('leaves out an optional value equal to its default', () => {
		const value = { items: [{ sku: 1, price: '', flag: false, kind: 'A', tags: [] }] };

		expect(convert(rows, value)).toEqual([{ sku: 1 }]);
	});

	it('leaves out an optional value that is undefined', () => {
		expect(convert(rows, { items: [{ sku: 1 }] })).toEqual([{ sku: 1 }]);
	});

	it('always sends a required child, even when it equals the default', () => {
		expect(convert(rows, { items: [{ sku: 0, flag: false }] })).toEqual([{ sku: 0 }]);
	});

	it('sends an optional boolean that differs from its default, including a true default turned off', () => {
		const onByDefault = field({
			name: 'items',
			type: 'fixedCollection',
			children: [field({ name: 'on', type: 'boolean', path: 'on', default: true })],
		});

		expect(convert(onByDefault, { items: [{ on: false }, { on: true }] })).toEqual([{ on: false }]);
	});

	it('drops rows without values and an empty collection', () => {
		expect(convert(rows, { items: [{ price: '', flag: false }] })).toBeUndefined();
		expect(convert(rows, {})).toBeUndefined();
	});
});

describe('setPath and getPath', () => {
	it('creates nested objects on the way', () => {
		const target: IDataObject = {};
		setPath(target, 'filter.visibility', 'ALL');
		expect(target).toEqual({ filter: { visibility: 'ALL' } });
	});

	it('reads nested values and returns undefined for a missing branch', () => {
		expect(getPath({ a: { b: 1 } }, 'a.b')).toBe(1);
		expect(getPath({ a: 1 }, 'a.b.c')).toBeUndefined();
		expect(getPath({ a: 1 }, undefined)).toEqual({ a: 1 });
	});
});

describe('buildBody', () => {
	it('sends an object Ozon requires as {} when no field fills it', () => {
		const op = operation({
			groups: [{ name: 'filters', displayName: 'Filters' }],
			fields: [field({ name: 'status', type: 'string', path: 'filter.status', group: 'filters' })],
			objects: ['filter'],
		});

		const body = buildBody(op, source({}));

		expect(body).toEqual({ filter: {} });
	});

	it('keeps the fields of a required object when they are filled', () => {
		const op = operation({
			groups: [{ name: 'filters', displayName: 'Filters' }],
			fields: [field({ name: 'status', type: 'string', path: 'filter.status', group: 'filters' })],
			objects: ['filter'],
		});

		const body = buildBody(op, source({ filters: { status: 'NEW' } }));

		expect(body).toEqual({ filter: { status: 'NEW' } });
	});

	it('puts fields at their paths, nested ones included', () => {
		const op = operation({
			fields: [
				field({ name: 'visibility', type: 'options', path: 'filter.visibility', default: 'ALL' }),
				field({ name: 'offerId', type: 'string', path: 'offer_id' }),
			],
		});

		const body = buildBody(op, source({ offerId: 'A1' }));

		expect(body).toEqual({ filter: { visibility: 'ALL' }, offer_id: 'A1' });
	});

	it('takes group fields only when the user added them', () => {
		const op = operation({
			groups: [
				{ name: 'additionalFields', displayName: 'Additional Fields' },
				{ name: 'filters', displayName: 'Filters' },
			],
			fields: [
				field({ name: 'note', type: 'string', group: 'additionalFields' }),
				field({ name: 'status', type: 'string', path: 'filter.status', group: 'filters' }),
				field({ name: 'limitless', type: 'boolean', group: 'filters' }),
			],
		});

		const body = buildBody(
			op,
			source({ additionalFields: { note: 'hi' }, filters: { status: 'NEW' } }),
		);

		expect(body).toEqual({ note: 'hi', filter: { status: 'NEW' } });
	});

	it('leaves a group out when nothing was added', () => {
		const op = operation({
			groups: [{ name: 'filters', displayName: 'Filters' }],
			fields: [field({ name: 'status', type: 'string', group: 'filters' })],
		});

		expect(buildBody(op, source())).toEqual({});
	});

	it('fails when a required field is empty', () => {
		const op = operation({
			fields: [field({ name: 'chatId', type: 'string', displayName: 'Chat ID', required: true })],
		});

		expect(() => buildBody(op, source({ chatId: '' }))).toThrow('"Chat ID" is required.');
	});

	it('does not fail on a required boolean', () => {
		const op = operation({
			fields: [field({ name: 'flag', type: 'boolean', required: true, default: false })],
		});

		expect(buildBody(op, source())).toEqual({ flag: false });
	});

	it('skips binary fields', () => {
		const op = operation({ fields: [field({ name: 'file', type: 'binary', default: 'data' })] });

		expect(buildBody(op, source({ file: 'data' }))).toEqual({});
	});
});
