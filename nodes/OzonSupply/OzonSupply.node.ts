import type {
	IExecuteFunctions,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
} from 'n8n-workflow';
import { NodeConnectionTypes } from 'n8n-workflow';
import catalogJson from '../shared/catalog/ozonSupply.json';
import type { Catalog } from '../shared/catalog/types';
import { executeCatalog } from '../shared/execute';
import { catalogProperties } from '../shared/properties';
import { EXTRA_PROPERTIES, HANDLERS } from './handlers';

const catalog = catalogJson as unknown as Catalog;

export class OzonSupply implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Ozon Supply',
		name: 'ozonSupply',
		icon: { light: 'file:../../icons/ozon.svg', dark: 'file:../../icons/ozon.svg' },
		group: ['transform'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Manage Ozon warehouses, FBO and FBP supplies, cargo places and delivery areas',
		defaults: { name: 'Ozon Supply' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'ozonSellerApi', required: true }],
		properties: catalogProperties(catalog, EXTRA_PROPERTIES),
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		return await executeCatalog(this, catalog, HANDLERS);
	}
}
