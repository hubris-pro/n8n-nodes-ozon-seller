import type { IDataObject } from 'n8n-workflow';
import { buildBody, parameterSource } from '../shared/body';
import type { OperationHandler } from '../shared/execute';
import { runOperation } from '../shared/execute';
import type { ExtraProperties } from '../shared/properties';
import { CREATE_REPORT_PROPERTIES, createReport } from './reports';

/** Chat → Send File: the file comes from an input binary field and goes to Ozon as base64. */
const sendFile: OperationHandler = async (ctx, itemIndex, op) => {
	const property = ctx.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
	const meta = ctx.helpers.assertBinaryData(itemIndex, property);
	const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, property);
	const fileName = (
		(ctx.getNodeParameter('fileName', itemIndex, '') as string) ||
		meta.fileName ||
		'file'
	).trim();
	const body: IDataObject = {
		...buildBody(op, parameterSource(ctx, itemIndex)),
		base64_content: buffer.toString('base64'),
		name: fileName,
	};
	return await runOperation(ctx, itemIndex, op, body);
};

/** Hand-written operations of this node, by catalog `custom` name or "resource.operation". */
export const HANDLERS: Record<string, OperationHandler> = { sendFile, createReport };

/** Parameters the hand-written operations add. */
export const EXTRA_PROPERTIES: ExtraProperties = {
	sendFile: [
		{
			displayName: 'Input Binary Field',
			name: 'binaryPropertyName',
			type: 'string',
			default: 'data',
			required: true,
			description: 'Name of the input binary field with the file to send',
		},
		{
			displayName: 'File Name',
			name: 'fileName',
			type: 'string',
			default: '',
			description: 'Name of the file in the chat. Leave empty to use the name of the input file.',
		},
	],
	createReport: CREATE_REPORT_PROPERTIES,
};
