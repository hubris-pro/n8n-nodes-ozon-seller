import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import { describe, expect, it } from 'vitest';
import { EXTRA_PROPERTIES as financeExtra } from '../nodes/OzonFinance/handlers';
import { EXTRA_PROPERTIES as sellerExtra } from '../nodes/OzonSeller/handlers';
import ozonFinance from '../nodes/shared/catalog/ozonFinance.json';
import ozonOrders from '../nodes/shared/catalog/ozonOrders.json';
import ozonSeller from '../nodes/shared/catalog/ozonSeller.json';
import ozonSupply from '../nodes/shared/catalog/ozonSupply.json';
import type { Catalog } from '../nodes/shared/catalog/types';
import type { ExtraProperties } from '../nodes/shared/properties';
import { catalogProperties, fieldProperty, operationProperties } from '../nodes/shared/properties';
import { field, operation } from './helpers';

const catalogs: Array<[string, Catalog, ExtraProperties]> = [
	['ozonSeller', ozonSeller as unknown as Catalog, sellerExtra],
	['ozonOrders', ozonOrders as unknown as Catalog, {}],
	['ozonSupply', ozonSupply as unknown as Catalog, {}],
	['ozonFinance', ozonFinance as unknown as Catalog, financeExtra],
];

const shows = (p: INodeProperties, resource: string, operationValue: string) =>
	p.displayOptions?.show?.resource?.includes(resource) &&
	p.displayOptions?.show?.operation?.includes(operationValue);

describe.each(catalogs)('catalogProperties %s', (_name, catalog, extra) => {
	const props = catalogProperties(catalog, extra);
	const resourceProp = props.find((p) => p.name === 'resource') as INodeProperties;
	const operationProps = props.filter((p) => p.name === 'operation');

	it('lists resources sorted by name with an existing default', () => {
		const options = resourceProp.options as INodePropertyOptions[];
		const names = options.map((o) => o.name);
		expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
		expect(options.map((o) => o.value)).toContain(resourceProp.default);
		expect(options).toHaveLength(catalog.resources.length);
	});

	it('has exactly one operation parameter per resource with a default that exists in its options', () => {
		expect(operationProps).toHaveLength(catalog.resources.length);
		for (const p of operationProps) {
			const values = (p.options as INodePropertyOptions[]).map((o) => o.value);
			expect(values, String(p.displayOptions?.show?.resource)).toContain(p.default);
		}
	});

	it('sorts the operations of each resource by name', () => {
		for (const p of operationProps) {
			const names = (p.options as INodePropertyOptions[]).map((o) => o.name);
			expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
		}
	});

	it('gives every paged operation Return All and Limit', () => {
		const bad = catalog.operations
			.filter((o) => o.page)
			.filter((o) => {
				const own = props.filter((p) => shows(p, o.resource, o.value));
				return !own.some((p) => p.name === 'returnAll') || !own.some((p) => p.name === 'limit');
			});
		expect(bad.map((o) => `${o.resource}.${o.value}`)).toEqual([]);
	});

	it('puts only fields of the group into each collection', () => {
		for (const op of catalog.operations) {
			for (const group of op.groups ?? []) {
				const collection = props.find(
					(p) => p.name === group.name && shows(p, op.resource, op.value),
				);
				const expected = op.fields.filter((f) => f.group === group.name).map((f) => f.name);
				if (!expected.length) {
					expect(collection).toBeUndefined();
					continue;
				}
				const names = (collection?.options as INodeProperties[]).map((o) => o.name);
				expect([...names].sort()).toEqual([...expected].sort());
			}
		}
	});

	it('adds a binary output parameter to every operation that outputs a file', () => {
		const bad = catalog.operations
			.filter((o) => o.output?.kind === 'binary')
			.filter(
				(o) => !props.some((p) => p.name === 'binaryPropertyName' && shows(p, o.resource, o.value)),
			);
		expect(bad.map((o) => `${o.resource}.${o.value}`)).toEqual([]);
	});
});

describe('operationProperties', () => {
	it('shows Limit only when Return All is off', () => {
		const op = operation({
			page: { kind: 'lastId', sizeKey: 'limit' },
			list: 'items',
		});

		const limit = operationProperties(op).find((p) => p.name === 'limit');

		expect(limit?.displayOptions?.show?.returnAll).toEqual([false]);
	});

	it('offers Download File for link outputs and hides the field name when it is off', () => {
		const op = operation({
			output: { kind: 'binary', mime: 'application/pdf', fileName: 'a.pdf', urlPath: 'url' },
		});

		const props = operationProperties(op);

		expect(props.some((p) => p.name === 'downloadFile')).toBe(true);
		expect(
			props.find((p) => p.name === 'binaryPropertyName')?.displayOptions?.show?.downloadFile,
		).toEqual([true]);
	});

	it('does not offer Download File for direct file answers', () => {
		const op = operation({
			output: { kind: 'binary', mime: 'application/pdf', fileName: 'a.pdf' },
		});

		expect(operationProperties(op).some((p) => p.name === 'downloadFile')).toBe(false);
	});

	it('skips an empty group and keeps optional fields out of the top level', () => {
		const op = operation({
			groups: [{ name: 'filters', displayName: 'Filters' }],
			fields: [
				field({ name: 'id', type: 'string', required: true }),
				field({ name: 'x', type: 'string', group: 'filters' }),
			],
		});

		const props = operationProperties(op);

		expect(props.map((p) => p.name)).toEqual(['id', 'filters']);
	});
});

describe('extra properties of custom handlers', () => {
	it('adds the Send File parameters with merged displayOptions', () => {
		const props = catalogProperties(ozonSeller as unknown as Catalog, sellerExtra);

		const input = props.find(
			(p) => p.name === 'binaryPropertyName' && shows(p, 'chat', 'sendFile'),
		);
		const name = props.find((p) => p.name === 'fileName' && shows(p, 'chat', 'sendFile'));

		expect(input?.displayOptions?.show).toEqual({ resource: ['chat'], operation: ['sendFile'] });
		expect(name?.displayOptions?.show).toEqual({ resource: ['chat'], operation: ['sendFile'] });
	});

	it('adds the report parameters to every createReport operation, keeping their own conditions', () => {
		const catalog = ozonFinance as unknown as Catalog;
		const props = catalogProperties(catalog, financeExtra);
		const reports = catalog.operations.filter((o) => o.custom === 'createReport');

		expect(reports.length).toBeGreaterThan(0);
		for (const op of reports) {
			const wait = props.find((p) => p.name === 'waitForReport' && shows(p, op.resource, op.value));
			const minutes = props.find(
				(p) => p.name === 'waitMinutes' && shows(p, op.resource, op.value),
			);
			const target = props.find(
				(p) => p.name === 'binaryPropertyName' && shows(p, op.resource, op.value),
			);
			expect(wait).toBeDefined();
			expect(minutes?.displayOptions?.show?.waitForReport).toEqual([true]);
			expect(target?.displayOptions?.show).toMatchObject({
				waitForReport: [true],
				downloadFile: [true],
				resource: [op.resource],
				operation: [op.value],
			});
		}
	});

	it('does not add the extra parameters to other operations', () => {
		const catalog = ozonSeller as unknown as Catalog;
		const props = catalogProperties(catalog, sellerExtra);

		const other = props.filter((p) => p.name === 'fileName' && !shows(p, 'chat', 'sendFile'));

		expect(other).toEqual([]);
	});
});

describe('fieldProperty', () => {
	it('turns a binary field into an input binary field parameter', () => {
		const p = fieldProperty(field({ name: 'file', type: 'binary', displayName: 'File' }));

		expect(p).toMatchObject({
			type: 'string',
			default: 'data',
			displayName: 'File (Input Binary Field)',
		});
	});

	it('uses a JSON array default for array json fields', () => {
		const p = fieldProperty(field({ name: 'x', type: 'json', jsonKind: 'array' }));

		expect(p.default).toBe('[]');
	});
});

describe('subscription notes', () => {
	const seller = catalogProperties(ozonSeller as unknown as Catalog, sellerExtra);
	const finance = catalogProperties(ozonFinance as unknown as Catalog, financeExtra);
	const operationOption = (props: INodeProperties[], resource: string, value: string) =>
		(
			props.find(
				(p) => p.name === 'operation' && p.displayOptions?.show?.resource?.[0] === resource,
			)?.options as INodePropertyOptions[]
		).find((o) => o.value === value) as INodePropertyOptions;
	const noticeOf = (props: INodeProperties[], resource: string, value: string) =>
		props.find(
			(p) =>
				p.name === 'subscriptionNotice' &&
				p.displayOptions?.show?.resource?.[0] === resource &&
				p.displayOptions?.show?.operation?.[0] === value,
		);

	it('marks a method that needs a subscription in its name and starts its description with it', () => {
		const option = operationOption(seller, 'question', 'getAll');

		expect(option.name).toMatch(/\(Premium\)$/);
		expect(option.action).toBe('Get many questions (Premium)');
		expect(option.description).toMatch(/^Works only with the Premium Plus subscription\./);
	});

	it('shows a notice when such an operation is chosen', () => {
		expect(noticeOf(seller, 'review', 'getAll')?.displayName).toContain(
			'Works only with the Review Management or Premium Pro subscription.',
		);
	});

	it('tells about limited data, without the name mark, for a method that works without it', () => {
		const option = operationOption(finance, 'analytics', 'analyticsData');

		expect(option.name).not.toContain('(Premium)');
		expect(noticeOf(finance, 'analytics', 'analyticsData')?.displayName).toContain('limited data');
	});

	it('names the subscription of a resource whose every operation needs it', () => {
		const resources = seller.find((p) => p.name === 'resource')?.options as INodePropertyOptions[];

		expect(resources.find((r) => r.value === 'question')?.description).toBe(
			'Works only with the Premium Plus subscription',
		);
		expect(resources.find((r) => r.value === 'product')?.description).toBeUndefined();
	});

	it('starts the description with the key role after the subscription', () => {
		const option = operationOption(seller, 'question', 'getAll');

		expect(option.description).toMatch(
			/^Works only with the Premium Plus subscription\. API key role: Question read only or Question \(Admin also works\)\./,
		);
	});

	it('leaves operations any account can use without a mark or notice', () => {
		expect(operationOption(seller, 'product', 'getAll').name).not.toContain('Premium');
		expect(noticeOf(seller, 'product', 'getAll')).toBeUndefined();
	});
});
