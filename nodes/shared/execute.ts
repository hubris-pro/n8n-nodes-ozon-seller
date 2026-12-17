import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { ozonBody, ozonRequest } from './api';
import { buildBody, getPath, parameterSource } from './body';
import type { Catalog, CatalogOperation } from './catalog/types';
import { listOf, paginate } from './pagination';

/** A hand-written operation; it may call `runOperation` for the generic part. */
export type OperationHandler = (
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
) => Promise<INodeExecutionData[]>;

const paired = (itemIndex: number, list: IDataObject[]): INodeExecutionData[] =>
	list.map((json) => ({ json, pairedItem: { item: itemIndex } }));

/** Turn a successful JSON answer into output items. */
export function answerItems(op: CatalogOperation, answer: unknown): IDataObject[] {
	if (op.list) return listOf(answer, op);
	const value = op.unwrap ? getPath(answer, op.unwrap) : answer;
	if (Array.isArray(value)) {
		return value.map((v) =>
			v !== null && typeof v === 'object' ? (v as IDataObject) : { value: v },
		);
	}
	if (value === undefined || value === null || value === '') return [{ success: true }];
	if (typeof value !== 'object') return [{ result: value as string | number | boolean }];
	return [value as IDataObject];
}

async function multipartBody(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	body: IDataObject,
): Promise<FormData> {
	const form = new FormData();
	for (const [key, value] of Object.entries(body)) {
		if (value === undefined || value === null) continue;
		form.append(key, typeof value === 'object' ? JSON.stringify(value) : String(value));
	}
	for (const field of op.fields.filter((f) => f.type === 'binary')) {
		const property = field.group
			? ((ctx.getNodeParameter(field.group, itemIndex, {}) as IDataObject)[field.name] as string)
			: (ctx.getNodeParameter(field.name, itemIndex, 'data') as string);
		if (!property) continue;
		const meta = ctx.helpers.assertBinaryData(itemIndex, property);
		const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, property);
		form.append(
			field.path,
			new Blob([new Uint8Array(buffer)], { type: meta.mimeType }),
			meta.fileName ?? 'file',
		);
	}
	return form;
}

/** Run a catalog operation for one input item. */
export async function runOperation(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	bodyOverride?: IDataObject,
): Promise<INodeExecutionData[]> {
	const body = bodyOverride ?? buildBody(op, parameterSource(ctx, itemIndex));
	const base = {
		path: op.path,
		method: op.method,
		write: op.write,
		premium: op.premium,
		itemIndex,
	};

	if (op.page) {
		const returnAll = ctx.getNodeParameter('returnAll', itemIndex, false) as boolean;
		const limit = returnAll ? 0 : (ctx.getNodeParameter('limit', itemIndex, 50) as number);
		const list = await paginate(
			op,
			body,
			async (pageBody) => await ozonBody(ctx, { ...base, body: pageBody }),
			returnAll,
			limit,
		);
		return paired(itemIndex, list);
	}

	if (op.output?.kind === 'binary' && !op.output.base64Path && !op.output.urlPath) {
		const response = await ozonRequest<Buffer>(ctx, { ...base, body, binary: true });
		return [await fileItem(ctx, itemIndex, op, Buffer.from(response.body))];
	}

	const requestBody =
		op.contentType === 'multipart' ? await multipartBody(ctx, itemIndex, op, body) : body;
	const answer = await ozonBody<unknown>(ctx, { ...base, body: requestBody });

	if (op.output?.kind === 'binary' && op.output.base64Path) {
		const content = getPath(answer, op.output.base64Path);
		if (typeof content !== 'string' || !content) {
			throw new NodeOperationError(ctx.getNode(), 'Ozon returned no file in the answer.', {
				itemIndex,
				description: JSON.stringify(answer).slice(0, 500),
			});
		}
		return [await fileItem(ctx, itemIndex, op, Buffer.from(content, 'base64'), answer)];
	}
	return paired(itemIndex, answerItems(op, answer));
}

/** An output item with a file in the binary field the user chose. */
export async function fileItem(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	buffer: Buffer,
	answer?: unknown,
	fileName?: string,
): Promise<INodeExecutionData> {
	const property = ctx.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
	const mime = op.output?.mime ?? 'application/octet-stream';
	const name = fileName ?? op.output?.fileName ?? 'file';
	const binary = await ctx.helpers.prepareBinaryData(buffer, name, mime);
	const json: IDataObject = { fileName: name, mimeType: mime, fileSize: buffer.length };
	if (answer && typeof answer === 'object') {
		for (const [k, v] of Object.entries(answer as IDataObject)) {
			if (k !== op.output?.base64Path) json[k] = v;
		}
	}
	return { json, binary: { [property]: binary }, pairedItem: { item: itemIndex } };
}

/** `execute` of a catalog node: one handler per operation, generic unless hand-written. */
export async function executeCatalog(
	ctx: IExecuteFunctions,
	catalog: Catalog,
	handlers: Record<string, OperationHandler> = {},
): Promise<INodeExecutionData[][]> {
	const items = ctx.getInputData();
	const resource = ctx.getNodeParameter('resource', 0) as string;
	const operation = ctx.getNodeParameter('operation', 0) as string;
	const op = catalog.operations.find((o) => o.resource === resource && o.value === operation);
	if (!op) {
		throw new NodeOperationError(ctx.getNode(), `Unsupported operation: ${resource}.${operation}`);
	}
	const handler = handlers[`${resource}.${operation}`];
	const returnData: INodeExecutionData[] = [];
	for (let i = 0; i < items.length; i++) {
		try {
			returnData.push(...(handler ? await handler(ctx, i, op) : await runOperation(ctx, i, op)));
		} catch (error) {
			if (ctx.continueOnFail()) {
				returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
				continue;
			}
			const known = error instanceof NodeApiError || error instanceof NodeOperationError;
			const wrapped = known
				? (error as NodeApiError | NodeOperationError)
				: new NodeOperationError(ctx.getNode(), error as Error, { itemIndex: i });
			if (wrapped.context.itemIndex === undefined) wrapped.context.itemIndex = i;
			throw wrapped;
		}
	}
	return [returnData];
}
