import type { IDataObject, IExecuteFunctions, INodeExecutionData } from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';
import { ozonBody, ozonRequest } from './api';
import { buildBody, getPath, parameterSource, setPath } from './body';
import type { Catalog, CatalogField, CatalogOperation } from './catalog/types';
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
		const file = await inputFile(ctx, itemIndex, field);
		if (!file) continue;
		form.append(
			field.path,
			new Blob([new Uint8Array(file.buffer)], { type: file.mimeType }),
			file.fileName ?? 'file',
		);
	}
	return form;
}

/** The input binary data a binary field names, if the field names one. */
async function inputFile(ctx: IExecuteFunctions, itemIndex: number, field: CatalogField) {
	const property = field.group
		? ((ctx.getNodeParameter(field.group, itemIndex, {}) as IDataObject)[field.name] as string)
		: (ctx.getNodeParameter(field.name, itemIndex, 'data') as string);
	if (!property) return undefined;
	const meta = ctx.helpers.assertBinaryData(itemIndex, property);
	const buffer = await ctx.helpers.getBinaryDataBuffer(itemIndex, property);
	return { buffer, mimeType: meta.mimeType, fileName: meta.fileName };
}

/** Run a catalog operation for one input item. */
export async function runOperation(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	bodyOverride?: IDataObject,
): Promise<INodeExecutionData[]> {
	const body = bodyOverride ?? buildBody(op, parameterSource(ctx, itemIndex));
	if (!bodyOverride && op.contentType !== 'multipart') {
		// Files Ozon takes as base64 text inside the JSON body.
		for (const field of op.fields.filter((f) => f.type === 'binary' && f.base64)) {
			const file = await inputFile(ctx, itemIndex, field);
			if (file) setPath(body, field.path, file.buffer.toString('base64'));
			else if (field.required) {
				throw new NodeOperationError(ctx.getNode(), `"${field.displayName}" is required.`, {
					itemIndex,
				});
			}
		}
	}
	const base = {
		path: op.path,
		method: op.method,
		write: op.write,
		premium: op.premium,
		roles: op.roles,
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
	if (op.output?.kind === 'binary' && op.output.urlPath) {
		const download = ctx.getNodeParameter('downloadFile', itemIndex, true) as boolean;
		const url = getPath(answer, op.output.urlPath);
		const items = answerItems(op, answer);
		if (!download || typeof url !== 'string' || !url) {
			if (download && items[0]) items[0].fileReady = false;
			return paired(itemIndex, items);
		}
		return [await downloadItem(ctx, itemIndex, op, url, items[0] ?? {})];
	}
	return paired(itemIndex, answerItems(op, answer));
}

/** File name from the last part of a link, without the query. */
export function fileNameFromUrl(url: string, fallback: string): string {
	try {
		const last = decodeURIComponent(new URL(url).pathname.split('/').pop() ?? '');
		return last && /\.[a-z0-9]{2,5}$/i.test(last) ? last : fallback;
	} catch {
		return fallback;
	}
}

/** Download a file Ozon links to (its CDN links need no credentials). */
export async function downloadItem(
	ctx: IExecuteFunctions,
	itemIndex: number,
	op: CatalogOperation,
	url: string,
	json: IDataObject,
): Promise<INodeExecutionData> {
	const response = (await ctx.helpers.httpRequest({
		method: 'GET',
		url,
		encoding: 'arraybuffer',
		returnFullResponse: true,
		timeout: 120_000,
	})) as { body: ArrayBuffer | Buffer; headers?: IDataObject };
	const buffer = Buffer.from(response.body as Buffer);
	const headerType = String(response.headers?.['content-type'] ?? '')
		.split(';')[0]
		.trim();
	const mime =
		headerType && headerType !== 'application/octet-stream'
			? headerType
			: (op.output?.mime ?? 'application/octet-stream');
	const fileName = fileNameFromUrl(url, op.output?.fileName ?? 'file');
	const property = ctx.getNodeParameter('binaryPropertyName', itemIndex, 'data') as string;
	const binary = await ctx.helpers.prepareBinaryData(buffer, fileName, mime);
	return {
		json: { ...json, fileName, mimeType: mime, fileSize: buffer.length },
		binary: { [property]: binary },
		pairedItem: { item: itemIndex },
	};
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

/**
 * `execute` of a catalog node: one handler per operation, generic unless hand-written. Handlers are
 * found by the catalog's `custom` name, then by "resource.operation".
 */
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
	const handler =
		(op.custom ? handlers[op.custom] : undefined) ?? handlers[`${resource}.${operation}`];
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
