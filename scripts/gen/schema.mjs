// Helpers to read the Ozon OpenAPI documents: references, merged objects, texts.

export function makeDeref(spec) {
	const schemas = spec.components?.schemas ?? {};
	return function deref(schema) {
		let current = schema;
		for (let guard = 0; current && current.$ref && guard < 30; guard++) {
			current = schemas[current.$ref.split('/').pop()];
		}
		if (!current) return current;
		if (current.allOf) {
			const merged = { type: 'object', properties: {}, required: [] };
			for (const part of current.allOf) {
				const p = deref(part) ?? {};
				Object.assign(merged.properties, p.properties ?? {});
				merged.required.push(...(p.required ?? []));
				if (p.description && !merged.description) merged.description = p.description;
			}
			for (const [key, value] of Object.entries(current)) {
				if (key !== 'allOf' && !(key in merged)) merged[key] = value;
			}
			return merged;
		}
		return current;
	};
}

/** Resolve `#/components/requestBodies/...` and `#/components/responses/...` references. */
function resolveComponent(spec, value) {
	if (!value?.$ref) return value;
	const [, , kind, name] = value.$ref.split('/');
	return spec.components?.[kind]?.[name] ?? value;
}

/** The POST (or GET) operation of every path, with its HTTP method and references resolved. */
export function operationsOf(spec) {
	const result = new Map();
	for (const [path, item] of Object.entries(spec.paths ?? {})) {
		for (const method of ['post', 'get']) {
			if (item[method]) {
				const raw = item[method];
				const op = {
					...raw,
					requestBody: resolveComponent(spec, raw.requestBody),
					responses: Object.fromEntries(
						Object.entries(raw.responses ?? {}).map(([code, r]) => [code, resolveComponent(spec, r)]),
					),
				};
				result.set(path, { method: method.toUpperCase(), op });
				break;
			}
		}
	}
	return result;
}

export function requestSchema(op) {
	const content = op.requestBody?.content ?? {};
	return content['application/json']?.schema ?? content['multipart/form-data']?.schema;
}

export function requestContentType(op) {
	const content = op.requestBody?.content ?? {};
	if (content['application/json']) return 'json';
	if (content['multipart/form-data']) return 'multipart';
	return 'none';
}

export function responseInfo(op) {
	const ok = op.responses?.['200'] ?? op.responses?.default;
	const content = ok?.content ?? {};
	const types = Object.keys(content);
	return { types, schema: content['application/json']?.schema };
}

/** Plain text from Ozon markdown/HTML: no links, tags, tables or code marks. */
const LOOKALIKES = { а: 'a', е: 'e', о: 'o', с: 'c', р: 'p', х: 'x', у: 'y', А: 'A', Е: 'E', О: 'O', С: 'C', Р: 'P', Х: 'X', Т: 'T', М: 'M', К: 'K', В: 'B', Н: 'H' };

export function plainText(text) {
	if (!text) return '';
	return String(text)
		// Ozon's English texts have a few Cyrillic look-alike letters inside Latin words
		.replace(/(^|[\sA-Za-z])([аеосрхуАЕОСРХТМКВН])(?=[\sA-Za-z.,]|$)/g, (m, before, letter) => before + LOOKALIKES[letter])
		.replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
		.replace(/<br\s*\/?>/gi, ' ')
		.replace(/<[^>]+>/g, ' ')
		.replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
		.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
		.replace(/\|[^\n]*\|/g, ' ')
		.replace(/`([^`]*)`/g, '$1')
		.replace(/\*\*([^*]+)\*\*/g, '$1')
		.replace(/[#>]+\s/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
}

/** First sentences of a description, at most `max` characters, ending cleanly. */
export function shortText(text, max = 300) {
	const plain = plainText(text)
		.replace(/\s-\s[^.]*$/, '')
		.trim();
	if (!plain) return '';
	const sentences = plain.match(/[^.!?]+[.!?]+(\s|$)/g) ?? [plain];
	let out = '';
	for (const sentence of sentences) {
		if ((out + sentence).trim().length > max) break;
		out += sentence;
		if (out.length > max * 0.6) break;
	}
	out = (out || plain.slice(0, max)).trim();
	if (out.length > max) out = out.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
	if (!/[.!?…]$/.test(out)) out += '.';
	return out;
}

/**
 * Per-value descriptions from a field description written as a list:
 * "- `ALL`: all products, - `VISIBLE` — visible ones".
 */
export function enumDescriptions(text) {
	const result = {};
	if (!text) return result;
	const re = /`([^`]+)`\s*(?:—|-|–|:)\s*([^`\n]+?)(?=(?:[;,.]?\s*-?\s*`[^`]+`\s*(?:—|-|–|:))|\n|$)/g;
	for (const match of String(text).matchAll(re)) {
		const value = match[1].trim();
		const description = plainText(match[2]).replace(/[;,.\s]+$/, '');
		if (value && description && !(value in result)) result[value] = description;
	}
	return result;
}
