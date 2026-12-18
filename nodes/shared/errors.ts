/** What an Ozon error answer says. */
export interface OzonErrorInfo {
	message?: string;
	/** gRPC status code from the body (5 NotFound, 7 PermissionDenied, …). */
	code?: number | string;
	details: string[];
}

type Obj = Record<string, unknown>;

export const isObj = (value: unknown): value is Obj =>
	!!value && typeof value === 'object' && !Array.isArray(value) && !Buffer.isBuffer(value);

const text = (value: unknown): string | undefined => {
	if (typeof value === 'string') return value.trim() || undefined;
	if (typeof value === 'number') return String(value);
	return undefined;
};

/** Parse JSON from a string or buffer body; other bodies are returned as they are. */
export function parseBody(body: unknown): unknown {
	if (Buffer.isBuffer(body) || body instanceof ArrayBuffer) {
		body = Buffer.from(body as Buffer).toString('utf8');
	}
	if (typeof body !== 'string') return body;
	const trimmed = body.trim();
	if (!trimmed) return undefined;
	try {
		return JSON.parse(trimmed) as unknown;
	} catch {
		return trimmed;
	}
}

function detailLine(item: unknown): string | undefined {
	if (typeof item === 'string') return item;
	if (!isObj(item)) return undefined;
	const main = text(item.message) ?? text(item.description) ?? text(item.value) ?? text(item.error);
	const field = text(item.field) ?? text(item.path);
	const code = text(item.code);
	const line = [field ? `${field}:` : undefined, main, code && main ? `(${code})` : code]
		.filter(Boolean)
		.join(' ');
	return line || JSON.stringify(item).slice(0, 300);
}

/**
 * Ozon answers errors as `{ code, message, details: [{ typeUrl, value }] }`; a few methods wrap it in
 * `{ error: { code, message, details } }`, gateways answer with plain text.
 */
export function describeOzonError(rawBody: unknown): OzonErrorInfo {
	const parsed = parseBody(rawBody);
	if (typeof parsed === 'string') return { message: parsed.slice(0, 500), details: [] };
	if (!isObj(parsed)) return { details: [] };
	const body = isObj(parsed.error) ? parsed.error : parsed;
	const details = (Array.isArray(body.details) ? body.details : [])
		.map(detailLine)
		.filter((line): line is string => !!line && line !== '{}');
	const message = text(body.message) ?? text(body.error) ?? details.shift();
	// Ozon often repeats the message as the only detail.
	const extra = details.filter((line) => line !== message);
	const code =
		typeof body.code === 'number' || typeof body.code === 'string' ? body.code : undefined;
	return { message, code, details: extra };
}

export interface HintContext {
	statusCode: number;
	message?: string;
	/** Subscription the method needs, from the catalog. */
	premium?: string;
	/** API key roles that open the method, from the catalog. */
	roles?: string[];
}

/** Which role to give the key, when the catalog knows it. */
function roleAdvice(roles: string[] | undefined): string {
	if (!roles?.length || roles[0] === 'any')
		return 'Generate a key with the needed role (or the Admin role)';
	if (roles.length === 1 && roles[0] === 'Admin') return 'Generate a key with the Admin role';
	return `Generate a key with the role ${roles.join(' or ')} (or Admin)`;
}

/** What the user should do about an error, in plain words. */
export function errorHint({
	statusCode,
	message = '',
	premium,
	roles,
}: HintContext): string | undefined {
	const m = message.toLowerCase();
	if (m.includes('company is blocked')) {
		return 'Ozon has blocked API access for this seller account. Contact Ozon seller support from the seller account and quote the Client ID; the key itself is fine.';
	}
	if (m.includes('invalid api-key')) {
		return 'The Client ID and API key do not match, or the key was deleted. Copy both again from Settings → Seller API in the seller account.';
	}
	if (m.includes('deactivated')) {
		return 'The API key expired or was turned off (keys live 3 months). Generate a new key in Settings → Seller API and update the credential.';
	}
	if (m.includes('missing a required role') || (statusCode === 403 && /\brole\b/.test(m))) {
		return `The API key has no role for this method. ${roleAdvice(roles)} in Settings → Seller API.`;
	}
	if (m.includes('restricted to specific ip')) {
		return 'The API key works only from certain IP addresses. Add the IP address of your n8n server to the key or remove the restriction.';
	}
	if (m.includes('chat disabled')) {
		return `Chats with buyers are switched off for this seller account. Ozon allows them only with the ${premium ?? 'Premium Plus or Premium Pro'} subscription and for some kinds of sellers; check the subscription and the chat settings in the seller account.`;
	}
	if (m.includes('subscription') || m.includes('premium')) {
		return premium
			? `This method needs the ${premium} subscription in the seller account.`
			: 'This method needs an Ozon Premium subscription in the seller account.';
	}
	if (m.includes('circle is open')) {
		return 'Ozon temporarily stopped this method because of too many requests. It starts working again in a few minutes.';
	}
	if (statusCode === 403 && premium) {
		return `Access denied. This method needs the ${premium} subscription, and the API key needs a role for it.`;
	}
	if (statusCode === 403) {
		return roles?.length && roles[0] !== 'any'
			? `Access denied. Check that the API key has the role ${roles.join(' or ')} (or Admin) and that the seller account may use this method.`
			: 'Access denied. Check that the API key has a role for this method and that the seller account may use it.';
	}
	if (statusCode === 404)
		return 'Not found. Check the IDs in the request: Ozon answers 404 for objects of another seller too.';
	return undefined;
}
