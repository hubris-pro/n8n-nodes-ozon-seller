import type { INodeProperties, INodePropertyOptions } from 'n8n-workflow';
import type { Catalog, CatalogField, CatalogOperation } from './catalog/types';

/** Extra parameters of hand-written handlers, by `custom` name or by "resource.operation". */
export type ExtraProperties = Record<string, INodeProperties[]>;

const LIST_HINT = 'Separate several values with commas.';

function exampleText(example: unknown): string | undefined {
	if (example === undefined) return undefined;
	const text = JSON.stringify(example);
	return text.length > 220 ? `${text.slice(0, 217)}…` : text;
}

function describe(field: CatalogField): string | undefined {
	const parts = [field.description];
	if (field.type === 'stringList' || field.type === 'numberList') parts.push(LIST_HINT);
	if (field.type === 'json') {
		const example = exampleText(field.example);
		if (example) parts.push(`Example: ${example}`);
	}
	const text = parts.filter(Boolean).join(' ');
	return text || undefined;
}

/** One catalog field as an n8n parameter (without displayOptions). */
export function fieldProperty(field: CatalogField): INodeProperties {
	const base = {
		displayName: field.displayName,
		name: field.name,
		description: describe(field),
		...(field.required ? { required: true } : {}),
	};
	switch (field.type) {
		case 'string':
			return { ...base, type: 'string', default: (field.default as string) ?? '' };
		case 'binary':
			return {
				...base,
				displayName: `${field.displayName} (Input Binary Field)`,
				type: 'string',
				default: 'data',
				description:
					`Name of the input binary field with the file. ${field.description ?? ''}`.trim(),
			};
		case 'number':
			return {
				...base,
				type: 'number',
				default: typeof field.default === 'number' ? field.default : 0,
				...(field.integer ? { typeOptions: { numberPrecision: 0 } } : {}),
			};
		case 'boolean':
			return { ...base, type: 'boolean', default: field.default === true };
		case 'options':
			return {
				...base,
				type: 'options',
				options: (field.options ?? []) as INodePropertyOptions[],
				default: field.default as string,
			};
		case 'multiOptions':
			return {
				...base,
				type: 'multiOptions',
				options: (field.options ?? []) as INodePropertyOptions[],
				default: [],
			};
		case 'dateTime':
			return { ...base, type: 'dateTime', default: '' };
		case 'stringList':
		case 'numberList':
			return {
				...base,
				type: 'string',
				default: '',
				placeholder:
					field.type === 'numberList' || /(ids|skus|numbers)$/i.test(field.name)
						? 'e.g. 123456, 789012'
						: 'e.g. first, second',
			};
		case 'json':
			return {
				...base,
				type: 'json',
				default: field.jsonKind === 'array' ? '[]' : '{}',
			};
		case 'fixedCollection':
			return {
				...base,
				type: 'fixedCollection',
				typeOptions: { multipleValues: true },
				placeholder: 'Add Item',
				default: {},
				options: [
					{
						displayName: 'Item',
						name: 'items',
						values: (field.children ?? []).map((child) => {
							const property = fieldProperty(child);
							if (child.itemRequired)
								property.description = `Required. ${property.description ?? ''}`.trim();
							return property;
						}),
					},
				],
			};
	}
}

const byName = <T extends { name: string }>(a: T, b: T) => a.name.localeCompare(b.name);

/** What the operation needs from the seller's subscription, or undefined when any account can use it. */
export function premiumNote(op: CatalogOperation): string | undefined {
	if (!op.premium) return undefined;
	return op.premiumPartial
		? `Without the ${op.premium} subscription Ozon returns limited data.`
		: `Works only with the ${op.premium} subscription.`;
}

/** Which API key role the operation needs. */
export function roleNote(op: CatalogOperation): string | undefined {
	if (!op.roles?.length) return undefined;
	if (op.roles[0] === 'any') return 'Works with an API key of any role.';
	if (op.roles.length === 1 && op.roles[0] === 'Admin') return 'API key role: Admin.';
	return `API key role: ${op.roles.join(' or ')} (Admin also works).`;
}

function operationDescription(op: CatalogOperation): string {
	// The subscription and the key role come first: the operation list shows only the start.
	const notes = [premiumNote(op), roleNote(op), op.description];
	if (op.beta) notes.push('Beta method: Ozon may change it without notice.');
	return notes.filter(Boolean).join(' ');
}

/** "(Premium)" marks methods that refuse to work without a subscription, in the operation and action lists. */
const premiumMark = (op: CatalogOperation, text: string) =>
	op.premium && !op.premiumPartial ? `${text} (Premium)` : text;

/** A subscription every operation of the resource needs, named in the resource list. */
function resourceSubscription(catalog: Catalog, resource: string): string | undefined {
	const ops = catalog.operations.filter((o) => o.resource === resource);
	const levels = new Set(ops.map((o) => (o.premiumPartial ? undefined : o.premium)));
	return levels.size === 1 ? [...levels][0] : undefined;
}

/** Parameters of one operation: required fields, collections, pagination, file output. */
export function operationProperties(
	op: CatalogOperation,
	extra: INodeProperties[] = [],
): INodeProperties[] {
	const show = { resource: [op.resource], operation: [op.value] };
	const props: INodeProperties[] = [];
	const note = premiumNote(op);
	if (note) {
		props.push({
			displayName: op.premiumPartial
				? `${note} Connect it in the seller account to get all of it.`
				: `${note} Without it Ozon refuses the request. Connect it in the seller account.`,
			name: 'subscriptionNotice',
			type: 'notice',
			default: '',
			displayOptions: { show },
		});
	}
	for (const field of op.fields.filter((f) => !f.group)) {
		props.push({ ...fieldProperty(field), displayOptions: { show } });
	}
	if (op.page) {
		props.push(
			{
				displayName: 'Return All',
				name: 'returnAll',
				type: 'boolean',
				default: false,
				description: 'Whether to return all results or only up to a given limit',
				displayOptions: { show },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { ...show, returnAll: [false] } },
			},
		);
	}
	for (const group of op.groups ?? []) {
		const options = op.fields
			.filter((f) => f.group === group.name)
			.map(fieldProperty)
			.sort((a, b) => a.displayName.localeCompare(b.displayName));
		if (!options.length) continue;
		props.push({
			displayName: group.displayName,
			name: group.name,
			type: 'collection',
			placeholder: group.name === 'filters' ? 'Add Filter' : 'Add Field',
			default: {},
			options,
			displayOptions: { show },
		});
	}
	if (op.output?.kind === 'binary') {
		const download = !!op.output.urlPath;
		if (download) {
			props.push({
				displayName: 'Download File',
				name: 'downloadFile',
				type: 'boolean',
				default: true,
				description: 'Whether to download the file Ozon links to and put it in a binary field',
				displayOptions: { show },
			});
		}
		props.push({
			displayName: 'Put Output File in Field',
			name: 'binaryPropertyName',
			type: 'string',
			default: 'data',
			required: true,
			description: 'Name of the output binary field to put the file in',
			displayOptions: { show: download ? { ...show, downloadFile: [true] } : show },
		});
	}
	for (const property of extra) {
		props.push({
			...property,
			displayOptions: { show: { ...show, ...(property.displayOptions?.show ?? {}) } },
		});
	}
	return props;
}

/** Resource, operation and field parameters of a whole node. */
export function catalogProperties(
	catalog: Catalog,
	extra: ExtraProperties = {},
): INodeProperties[] {
	const resources = [...catalog.resources].sort(byName);
	const firstResource = resources[0].value;
	const props: INodeProperties[] = [
		{
			displayName: 'Resource',
			name: 'resource',
			type: 'options',
			noDataExpression: true,
			options: resources.map((r) => {
				const subscription = resourceSubscription(catalog, r.value);
				return subscription
					? {
							name: r.name,
							value: r.value,
							description: `Works only with the ${subscription} subscription`,
						}
					: { name: r.name, value: r.value };
			}),
			default: firstResource,
		},
	];
	for (const resource of resources) {
		const ops = catalog.operations.filter((o) => o.resource === resource.value);
		const options = ops
			.map((o) => ({
				name: premiumMark(o, o.name),
				value: o.value,
				action: premiumMark(o, o.action),
				description: operationDescription(o),
			}))
			.sort(byName);
		const firstOperation = options[0].value;
		props.push({
			displayName: 'Operation',
			name: 'operation',
			type: 'options',
			noDataExpression: true,
			displayOptions: { show: { resource: [resource.value] } },
			options,
			default: firstOperation,
		});
	}
	for (const op of catalog.operations) {
		props.push(
			...operationProperties(op, [
				...((op.custom && extra[op.custom]) || []),
				...(extra[`${op.resource}.${op.value}`] ?? []),
			]),
		);
	}
	return props;
}
