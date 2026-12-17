import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestOptions,
	IPollFunctions,
	IWebhookFunctions,
} from 'n8n-workflow';
import { vi } from 'vitest';
import type { CatalogField, CatalogOperation } from '../nodes/shared/catalog/types';

export interface Call {
	credential: string;
	method: string;
	url: string;
	/** Path without host, e.g. /v1/chat/send/file. */
	path: string;
	/** Request body: objects as sent, JSON strings parsed. */
	body: unknown;
	options: IHttpRequestOptions;
}

export interface FakeResponse {
	statusCode?: number;
	headers?: IDataObject;
	body?: unknown;
}

export type Responder = (call: Call) => FakeResponse | Promise<FakeResponse>;

export interface FakeOptions {
	timezone?: string;
	mode?: string;
	webhookUrl?: string;
	staticData?: IDataObject;
	input?: IDataObject[];
	continueOnFail?: boolean;
	/** Extra answers of `helpers.httpRequest` (file downloads). */
	download?: (options: IHttpRequestOptions) => unknown;
	/** Webhook pieces. */
	request?: IDataObject;
	bodyData?: IDataObject;
}

export interface FakeResponseObject {
	status: ReturnType<typeof vi.fn>;
	json: ReturnType<typeof vi.fn>;
}

function parseBody(body: unknown): unknown {
	if (typeof body !== 'string') return body;
	try {
		return JSON.parse(body);
	} catch {
		return body;
	}
}

/**
 * Fake n8n context. Parameters come from a map; the Ozon API is replaced by `respond`; only HTTP
 * is mocked. It serves execute, poll, hook and webhook functions alike.
 */
export function fakeContext(params: IDataObject, respond: Responder, options: FakeOptions = {}) {
	const calls: Call[] = [];
	const staticData: IDataObject = options.staticData ?? {};
	const res: FakeResponseObject = { status: vi.fn(), json: vi.fn() };
	res.status.mockReturnValue(res);
	res.json.mockReturnValue(res);
	const helpers = {
		httpRequestWithAuthentication: vi.fn(
			async (credential: string, request: IHttpRequestOptions) => {
				const url = new URL(String(request.url));
				const call: Call = {
					credential,
					method: String(request.method),
					url: String(request.url),
					path: url.pathname,
					body: parseBody(request.body),
					options: request,
				};
				calls.push(call);
				const response = await respond(call);
				return {
					statusCode: response.statusCode ?? 200,
					headers: response.headers ?? {},
					body: response.body,
				};
			},
		),
		httpRequest: vi.fn(async (request: IHttpRequestOptions) => {
			if (!options.download) throw new Error(`Unexpected download ${String(request.url)}`);
			return options.download(request);
		}),
		assertBinaryData: vi.fn((_i: number, name: string) => ({
			fileName: `${name}.pdf`,
			mimeType: 'application/pdf',
		})),
		getBinaryDataBuffer: vi.fn(async () => Buffer.from('file-bytes')),
		prepareBinaryData: vi.fn(async (buffer: Buffer, fileName: string, mimeType: string) => ({
			data: buffer.toString('base64'),
			fileName,
			mimeType,
		})),
	};
	const ctx = {
		getNode: () => ({
			id: '1',
			name: 'Ozon Seller',
			type: 'ozonSeller',
			typeVersion: 1,
			position: [0, 0],
			parameters: {},
		}),
		// Execute functions call (name, itemIndex, fallback); the others call (name, fallback).
		getNodeParameter: (name: string, indexOrFallback?: unknown, fallback?: unknown) => {
			const value = params[name];
			if (value !== undefined) return value;
			return typeof indexOrFallback === 'number' ? fallback : indexOrFallback;
		},
		getInputData: () => (options.input ?? [{}]).map((json) => ({ json })),
		continueOnFail: () => options.continueOnFail ?? false,
		getTimezone: () => options.timezone ?? 'Europe/Moscow',
		getWorkflowStaticData: () => staticData,
		getMode: () => options.mode ?? 'trigger',
		getNodeWebhookUrl: () => options.webhookUrl ?? 'https://n8n.example.com/webhook/abc/webhook',
		getRequestObject: () => options.request ?? {},
		getResponseObject: () => res,
		getBodyData: () => options.bodyData ?? {},
		helpers,
	};
	return {
		ctx: ctx as unknown as IExecuteFunctions & IPollFunctions & IHookFunctions & IWebhookFunctions,
		calls,
		helpers,
		staticData,
		res,
	};
}

/** Answers keyed by "METHOD /path"; unknown requests fail the test. */
export function routes(
	map: Record<string, FakeResponse | ((call: Call) => FakeResponse)>,
): Responder {
	return (call) => {
		const entry = map[`${call.method} ${call.path}`];
		if (entry === undefined) throw new Error(`Unexpected request ${call.method} ${call.path}`);
		return typeof entry === 'function' ? entry(call) : entry;
	};
}

export const ok = (body: unknown): FakeResponse => ({ statusCode: 200, body });

/** Calls to a path, in order. */
export const callsTo = (calls: Call[], path: string) => calls.filter((c) => c.path === path);

export const field = (partial: Partial<CatalogField> & Pick<CatalogField, 'name' | 'type'>) =>
	({
		displayName: partial.name,
		path: partial.name,
		default: '',
		...partial,
	}) as CatalogField;

export const operation = (partial: Partial<CatalogOperation> = {}): CatalogOperation =>
	({
		resource: 'thing',
		value: 'get',
		name: 'Get',
		action: 'Get a thing',
		description: 'Get a thing',
		method: 'POST',
		path: '/v1/thing/get',
		write: false,
		fields: [],
		...partial,
	}) as CatalogOperation;
