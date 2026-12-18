import type {
	IDataObject,
	IExecuteFunctions,
	IHookFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	ILoadOptionsFunctions,
	IPollFunctions,
	IWebhookFunctions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, sleep } from 'n8n-workflow';
import { describeOzonError, errorHint, isObj, parseBody } from './errors';

export type OzonContext =
	| IExecuteFunctions
	| IPollFunctions
	| IHookFunctions
	| ILoadOptionsFunctions
	| IWebhookFunctions;

export const CREDENTIAL = 'ozonSellerApi';
export const BASE_URL = 'https://api-seller.ozon.ru';
const REQUEST_TIMEOUT_MS = 120_000;

/** Retries on 429 when Ozon asks to wait at most this long. */
export const MAX_RATE_LIMIT_WAIT_S = 10;
/** Ozon's per-method limits are often lower than 50 per second: a few patient retries are needed. */
/** Pauses before the retries of a 429: about a minute in all, since some limits count per minute. */
export const RATE_LIMIT_BACKOFF_S = [1, 2, 4, 8, 15, 30];
/** Pauses before the retries of a request that only reads and failed with 5xx. */
export const SERVER_ERROR_DELAYS_MS = [1000, 3000];

export interface OzonRequest {
	path: string;
	method?: IHttpRequestMethods;
	body?: IDataObject | FormData;
	/** The request changes data: never repeated after a server error. */
	write?: boolean;
	/** The answer is a file: the body comes back as a Buffer. */
	binary?: boolean;
	/** False in triggers: exactly one request, no waiting. */
	retry?: boolean;
	/** Subscription the method needs, used in error texts. */
	premium?: string;
	/** API key roles that open the method, used in error texts. */
	roles?: string[];
	/** Text added to rate-limit errors, e.g. advice about the poll interval. */
	rateLimitHint?: string;
	itemIndex?: number;
}

export interface OzonResponse<T = unknown> {
	statusCode: number;
	headers: IDataObject;
	body: T;
}

interface FullResponse {
	statusCode: number;
	headers?: IDataObject;
	body: unknown;
}

export function header(headers: IDataObject | undefined, name: string): string | undefined {
	if (!headers) return undefined;
	const key = Object.keys(headers).find((k) => k.toLowerCase() === name);
	const value = key === undefined ? undefined : headers[key];
	if (value === undefined || value === null) return undefined;
	return Array.isArray(value) ? String(value[0]) : String(value);
}

/** Seconds from `Retry-After` (number of seconds or an HTTP date). */
export function retryAfterSeconds(
	headers: IDataObject | undefined,
	now = Date.now(),
): number | undefined {
	const raw = header(headers, 'retry-after');
	if (raw === undefined) return undefined;
	const seconds = Number(raw);
	if (Number.isFinite(seconds) && seconds >= 0) return seconds;
	const date = Date.parse(raw);
	return Number.isNaN(date) ? undefined : Math.max(0, Math.ceil((date - now) / 1000));
}

function toJson(body: unknown): JsonObject {
	const parsed = parseBody(body);
	if (isObj(parsed)) return parsed as JsonObject;
	return { body: parsed === undefined ? '' : String(parsed) } as JsonObject;
}

export function apiError(
	ctx: OzonContext,
	request: Pick<OzonRequest, 'path' | 'premium' | 'roles' | 'itemIndex'>,
	statusCode: number,
	body: unknown,
): NodeApiError {
	const info = describeOzonError(body);
	const message = info.message
		? `Ozon (${request.path}): ${info.message}`
		: `Ozon (${request.path}) answered with HTTP ${statusCode}`;
	const description = [
		...info.details,
		errorHint({
			statusCode,
			message: info.message,
			premium: request.premium,
			roles: request.roles,
		}),
	]
		.filter(Boolean)
		.join('\n');
	return new NodeApiError(ctx.getNode(), toJson(body), {
		message,
		// Without a description n8n repeats Ozon's message under the title.
		description: description || fallbackDescription(statusCode),
		httpCode: String(statusCode),
		itemIndex: request.itemIndex,
	});
}

function fallbackDescription(statusCode: number): string {
	if (statusCode === 400)
		return 'Ozon rejected the request: correct the field the message names and run again.';
	return `Ozon answered with HTTP ${statusCode}.`;
}

function rateLimitError(
	ctx: OzonContext,
	request: OzonRequest,
	response: FullResponse,
): NodeApiError {
	const wait = retryAfterSeconds(response.headers);
	const when =
		wait === undefined
			? 'Retry later.'
			: `Retry in ${Math.ceil(wait)} s${wait >= 60 ? ` (≈ ${Math.ceil(wait / 60)} min)` : ''}.`;
	const info = describeOzonError(response.body);
	const description = [
		info.message,
		...info.details,
		'Ozon allows 50 requests per second per Client ID, and some methods have their own lower limits.',
		request.rateLimitHint,
	]
		.filter(Boolean)
		.join('\n');
	return new NodeApiError(ctx.getNode(), toJson(response.body), {
		message: `Ozon rate limit reached for ${request.path}. ${when}`,
		description,
		httpCode: '429',
		itemIndex: request.itemIndex,
	});
}

async function send(ctx: OzonContext, request: OzonRequest): Promise<FullResponse> {
	const method = request.method ?? 'POST';
	const isForm = typeof FormData !== 'undefined' && request.body instanceof FormData;
	const options: IHttpRequestOptions = {
		method,
		url: `${BASE_URL}${request.path}`,
		headers: {
			Accept: request.binary ? '*/*' : 'application/json',
			...(method !== 'GET' && !isForm ? { 'Content-Type': 'application/json' } : {}),
		},
		json: !request.binary && !isForm,
		returnFullResponse: true,
		ignoreHttpStatusErrors: true,
		timeout: REQUEST_TIMEOUT_MS,
		...(method === 'GET' ? {} : { body: request.body ?? {} }),
		...(request.binary ? { encoding: 'arraybuffer' as const } : {}),
	};
	try {
		return (await ctx.helpers.httpRequestWithAuthentication.call(
			ctx,
			CREDENTIAL,
			options,
		)) as FullResponse;
	} catch (error) {
		throw new NodeApiError(ctx.getNode(), error as JsonObject, { itemIndex: request.itemIndex });
	}
}

const isCircleOpen = (body: unknown) =>
	/circle is open/i.test(describeOzonError(body).message ?? '');

/**
 * Call an Ozon Seller API method:
 * - 429: waits and repeats (6 times, backing off 1–30 s, about a minute in all) when Ozon asks for at
 *   most 10 s, otherwise fails at once;
 * - 5xx and "Circle is open": repeated twice (after 1 and 3 s) for requests that only read;
 * - other errors: a NodeApiError with Ozon's text and advice on what to do.
 */
export async function ozonRequest<T = unknown>(
	ctx: OzonContext,
	request: OzonRequest,
): Promise<OzonResponse<T>> {
	const retry = request.retry !== false;
	let rateLimitRetries = 0;
	let serverRetries = 0;
	for (;;) {
		const response = await send(ctx, request);
		const status = response.statusCode;
		if (status === 429) {
			const wait = retryAfterSeconds(response.headers) ?? 1;
			if (
				retry &&
				wait <= MAX_RATE_LIMIT_WAIT_S &&
				rateLimitRetries < RATE_LIMIT_BACKOFF_S.length
			) {
				// Ozon asks for 1 s even when the method's own limit needs longer.
				const backoff = RATE_LIMIT_BACKOFF_S[rateLimitRetries];
				rateLimitRetries++;
				await sleep(Math.max(wait, backoff) * 1000);
				continue;
			}
			throw rateLimitError(ctx, request, response);
		}
		const transient = status >= 500 || (status >= 400 && isCircleOpen(response.body));
		if (transient) {
			if (retry && !request.write && serverRetries < SERVER_ERROR_DELAYS_MS.length) {
				await sleep(SERVER_ERROR_DELAYS_MS[serverRetries]);
				serverRetries++;
				continue;
			}
			throw apiError(ctx, request, status, response.body);
		}
		if (status >= 400) throw apiError(ctx, request, status, response.body);
		return {
			statusCode: status,
			headers: response.headers ?? {},
			body: (request.binary ? response.body : parseBody(response.body)) as T,
		};
	}
}

/** Shortcut for the body of a successful answer. */
export async function ozonBody<T = IDataObject>(
	ctx: OzonContext,
	request: OzonRequest,
): Promise<T> {
	return (await ozonRequest<T>(ctx, request)).body;
}
