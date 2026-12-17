/* eslint-disable @n8n/community-nodes/no-restricted-imports, @n8n/community-nodes/no-restricted-globals, @n8n/community-nodes/no-dangerous-functions -- a test, never shipped: it runs the generator script in a temp dir */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import ozonFinance from '../nodes/shared/catalog/ozonFinance.json';
import ozonOrders from '../nodes/shared/catalog/ozonOrders.json';
import ozonSeller from '../nodes/shared/catalog/ozonSeller.json';
import ozonSupply from '../nodes/shared/catalog/ozonSupply.json';
import type { Catalog, CatalogField } from '../nodes/shared/catalog/types';

const ROOT = resolve(__dirname, '..');

const catalogs: Array<[string, Catalog]> = [
	['ozonSeller', ozonSeller as unknown as Catalog],
	['ozonOrders', ozonOrders as unknown as Catalog],
	['ozonSupply', ozonSupply as unknown as Catalog],
	['ozonFinance', ozonFinance as unknown as Catalog],
];

const CYRILLIC = /[\u0400-\u04FF]/;
const dup = (values: string[]) => values.filter((v, i) => values.indexOf(v) !== i);
const label = (op: { resource: string; value: string }) => `${op.resource}.${op.value}`;

function allFields(fields: CatalogField[]): CatalogField[] {
	return fields.flatMap((f) => [f, ...allFields(f.children ?? [])]);
}

describe.each(catalogs)('catalog %s', (_name, catalog) => {
	it('has unique resource values and unique resource+operation pairs', () => {
		expect(dup(catalog.resources.map((r) => r.value))).toEqual([]);
		expect(dup(catalog.operations.map(label))).toEqual([]);
	});

	it('uses only declared resources in operations', () => {
		const known = new Set(catalog.resources.map((r) => r.value));
		expect(catalog.operations.filter((o) => !known.has(o.resource)).map(label)).toEqual([]);
	});

	it('gives every operation a name, action, description and a versioned path', () => {
		const bad = catalog.operations.filter(
			(o) => !o.name || !o.action || !o.description || !o.path.startsWith('/v'),
		);
		expect(bad.map(label)).toEqual([]);
	});

	it('gives every field a name, path, type and default', () => {
		const bad = catalog.operations.flatMap((o) =>
			allFields(o.fields)
				.filter(
					(f) => !f.name || !f.path || !f.type || !('default' in f) || f.default === undefined,
				)
				.map((f) => `${label(o)}:${f.name}`),
		);
		expect(bad).toEqual([]);
	});

	it('keeps field names unique inside an operation, groups included', () => {
		const bad = catalog.operations
			.filter((o) => dup(o.fields.map((f) => f.name)).length > 0)
			.map((o) => `${label(o)}: ${dup(o.fields.map((f) => f.name)).join(',')}`);
		expect(bad).toEqual([]);
	});

	it('sorts options by name and keeps option names unique', () => {
		const bad: string[] = [];
		for (const o of catalog.operations) {
			for (const f of allFields(o.fields)) {
				const names = (f.options ?? []).map((x) => x.name);
				const sorted = [...names].sort((a, b) => a.localeCompare(b));
				if (names.join('|') !== sorted.join('|') || dup(names).length) {
					bad.push(`${label(o)}:${f.name}`);
				}
			}
		}
		expect(bad).toEqual([]);
	});

	it('contains no Cyrillic text', () => {
		const text = JSON.stringify(catalog);
		const found = text.match(/.{0,30}[\u0400-\u04FF]+.{0,10}/g) ?? [];
		expect(CYRILLIC.test(text) ? found.slice(0, 5) : []).toEqual([]);
	});

	it('declares every group a field refers to', () => {
		const bad = catalog.operations.flatMap((o) => {
			const groups = new Set((o.groups ?? []).map((g) => g.name));
			return o.fields
				.filter((f) => f.group && !groups.has(f.group))
				.map((f) => `${label(o)}:${f.name}`);
		});
		expect(bad).toEqual([]);
	});

	it('starts the action of every getAll operation with "Get many"', () => {
		const bad = catalog.operations.filter(
			(o) => o.value === 'getAll' && !o.action.startsWith('Get many'),
		);
		expect(bad.map(label)).toEqual([]);
	});

	it('gives every paged operation a list path', () => {
		const bad = catalog.operations.filter((o) => o.page && !o.list);
		expect(bad.map(label)).toEqual([]);
	});

	it('gives every paged operation a page kind', () => {
		const kinds = ['lastId', 'cursor', 'offset', 'page', 'pageToken'];
		expect(
			catalog.operations.filter((o) => o.page && !kinds.includes(o.page.kind)).map(label),
		).toEqual([]);
	});
});

describe('catalog generator', () => {
	const spec = resolve(ROOT, '.specs/seller.ru.openapi.json');
	const names = catalogs.map(([name]) => name);

	// The generator writes next to itself, so it runs in a copy: the repository stays untouched.
	function rebuild(): Record<string, string> {
		const dir = mkdtempSync(join(tmpdir(), 'ozon-catalog-'));
		try {
			cpSync(resolve(ROOT, 'scripts/gen'), join(dir, 'scripts/gen'), {
				recursive: true,
				filter: (src) => !src.includes(`${sep}out`),
			});
			cpSync(resolve(ROOT, '.specs'), join(dir, '.specs'), { recursive: true });
			const built = spawnSync('node', ['scripts/gen/build-catalog.mjs'], {
				cwd: dir,
				encoding: 'utf8',
			});
			expect(built.status, built.stderr).toBe(0);
			return Object.fromEntries(
				names.map((n) => [n, readFileSync(join(dir, `nodes/shared/catalog/${n}.json`), 'utf8')]),
			);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	}

	it.skipIf(!existsSync(spec))(
		'is deterministic: a rebuild gives the committed catalogs (git diff would be empty)',
		() => {
			const rebuilt = rebuild();
			for (const n of names) {
				const current = readFileSync(resolve(ROOT, `nodes/shared/catalog/${n}.json`), 'utf8');
				// Compared as data: the committed files may be formatted by prettier, the generator's output is not.
				expect(JSON.parse(rebuilt[n]), n).toEqual(JSON.parse(current));
			}
		},
		120_000,
	);
});
