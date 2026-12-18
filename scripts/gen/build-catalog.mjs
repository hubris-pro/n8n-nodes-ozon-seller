#!/usr/bin/env node
// Builds nodes/shared/catalog/<node>.json from the official Ozon Seller API documents in .specs/.
// Structure comes from the Russian document (it is the most complete), texts from the English one,
// texts of methods missing in English from scripts/gen/translations.json.
//
//   node scripts/gen/build-catalog.mjs            build; fails if a text has no translation
//   node scripts/gen/build-catalog.mjs --report   also write scripts/gen/out/missing-translations.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	enumDescriptions,
	makeDeref,
	operationsOf,
	plainText,
	requestContentType,
	requestSchema,
	responseInfo,
	shortText,
} from './schema.mjs';
import {
	EXCLUDE,
	KEEP_DEPRECATED,
	KEEP_PATHS,
	NODES,
	OPERATIONS,
	RESOURCES,
	WORDS,
} from './overrides.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const REPORT = process.argv.includes('--report');
const readJson = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

const ru = readJson('.specs/seller.ru.openapi.json');
const en = readJson('.specs/seller.en.openapi.json');
// Roles of Ozon API keys with their methods, from /v1/roles of a key that has every role.
const ROLES = readJson('scripts/gen/roles.json').roles;
const BROAD_ROLES = ['Admin', 'Admin read only'];
// Role names the seller account shows in Russian only.
const ROLE_NAMES = { 'Сервис Бухгалтерия': 'Accounting Service' };

/** The narrowest key roles that open a method; Admin is named only when nothing narrower does. */
function rolesOf(apiPath) {
	const all = ROLES.filter((r) => r.methods.includes(apiPath)).map(
		(r) => ROLE_NAMES[r.name] ?? r.name,
	);
	const narrow = all.filter((r) => !BROAD_ROLES.includes(r));
	// A method nearly every role opens (/v1/roles) works with a key of any role.
	if (narrow.length > 6) return ['any'];
	if (narrow.length)
		return narrow.sort(
			(a, b) => Number(/read.?only/i.test(b)) - Number(/read.?only/i.test(a)) || a.localeCompare(b),
		);
	if (all.includes('Admin read only')) return ['Admin read only'];
	return all.length ? ['Admin'] : undefined;
}

const translationsFile = path.join(ROOT, 'scripts/gen/translations.json');
const translations = fs.existsSync(translationsFile)
	? JSON.parse(fs.readFileSync(translationsFile, 'utf8'))
	: {};
const derefRu = makeDeref(ru);
const derefEn = makeDeref(en);
const opsRu = operationsOf(ru);
const opsEn = operationsOf(en);

const missing = {};
const warnings = [];

// ---------- naming ----------

const words = (text) =>
	String(text)
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.split(/[^A-Za-z0-9]+/)
		.filter(Boolean);

function camel(parts) {
	const list = parts.flatMap(words).map((w) => w.toLowerCase());
	return list.map((w, i) => (i === 0 ? w : w[0].toUpperCase() + w.slice(1))).join('');
}

function humanize(key) {
	return words(key)
		.map((w) => WORDS[w.toLowerCase()] ?? w[0].toUpperCase() + w.slice(1).toLowerCase())
		.join(' ');
}

const SMALL = new Set([
	'a',
	'an',
	'and',
	'as',
	'at',
	'by',
	'for',
	'from',
	'in',
	'into',
	'of',
	'on',
	'or',
	'the',
	'to',
	'with',
	'via',
	'per',
]);

function titleCase(sentence) {
	return sentence
		.replace(/\s*\((version|версия) \d+\)\s*/gi, ' ')
		.replace(/[.\s]+$/, '')
		.trim()
		.split(/\s+/)
		.map((w, i) => {
			const bare = w.toLowerCase().replace(/[^a-z0-9]/g, '');
			if (WORDS[bare] && bare === w.toLowerCase()) return WORDS[bare];
			if (i > 0 && SMALL.has(w.toLowerCase())) return w.toLowerCase();
			if (/[A-Z].*[A-Z]/.test(w) || /\d/.test(w)) return w;
			return w[0].toUpperCase() + w.slice(1);
		})
		.join(' ');
}

function sentenceCase(text) {
	const t = text
		.replace(/\s*\((version|версия) \d+\)\s*/gi, ' ')
		.replace(/[.\s]+$/, '')
		.trim();
	return t[0].toUpperCase() + t.slice(1);
}

// ---------- texts ----------

function note(pathKey, kind, key, ruText) {
	missing[pathKey] ??= {};
	if (!plainText(ruText)) return;
	if (kind === 'field') {
		missing[pathKey].fields ??= {};
		missing[pathKey].fields[key] = plainText(ruText).slice(0, 600);
	} else {
		missing[pathKey][kind] = plainText(ruText).slice(0, kind === 'description' ? 900 : 300);
	}
}

/** The English schema node at a field path like "filter.visibility" or "prices[].offer_id". */
function enFieldSchema(rootSchema, fieldPath) {
	let node = derefEn(rootSchema);
	for (const segment of fieldPath.split('.')) {
		const isArray = segment.endsWith('[]');
		const key = isArray ? segment.slice(0, -2) : segment;
		node = derefEn(node?.properties?.[key]);
		if (!node) return undefined;
		if (isArray) node = derefEn(node.items);
	}
	return node;
}

function enFieldDescription(apiPath, rootSchemaEn, fieldPath, rawEn) {
	if (rawEn?.description) return rawEn.description;
	const t = translations[apiPath]?.fields?.[fieldPath];
	if (t !== undefined) return t;
	return undefined;
}

// ---------- selection ----------

const unversioned = (p) => p.replace(/^\/v\d+\//, '/');
const versionOf = (p) => Number(/^\/v(\d+)\//.exec(p)?.[1] ?? 0);

/** Date the documents were taken; methods Ozon turned off before it are left out. */
const SOURCE_DATE = '2026-12-17';
const MONTHS = {
	января: 1,
	февраля: 2,
	марта: 3,
	апреля: 4,
	мая: 5,
	июня: 6,
	июля: 7,
	августа: 8,
	сентября: 9,
	октября: 10,
	ноября: 11,
	декабря: 12,
};

/** "YYYY-MM-DD" when Ozon turns the method off, from a warning in its description. */
function retirementDate(op) {
	const text = op.description ?? '';
	const m =
		/будет отключ\S*\s+(\d{1,2})\s+(\S+)\s+(\d{4})/.exec(text) ??
		/(\d{1,2})\s+(\S+)\s+(\d{4})\s+года?\s+(?:метод\s+)?будет отключ/.exec(text);
	if (!m || !MONTHS[m[2]]) return undefined;
	return `${m[3]}-${String(MONTHS[m[2]]).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

function selectPaths() {
	const groups = new Map();
	for (const [p, { op }] of opsRu) {
		if (EXCLUDE.has(p)) continue;
		const retired = retirementDate(op);
		if (retired && retired <= SOURCE_DATE) {
			warnings.push(`turned off by Ozon on ${retired}, left out: ${p}`);
			continue;
		}
		if (op.deprecated && !KEEP_DEPRECATED.has(p)) continue;
		const key = unversioned(p);
		if (!groups.has(key)) groups.set(key, []);
		groups.get(key).push(p);
	}
	const chosen = [];
	for (const list of groups.values()) {
		list.sort((a, b) => versionOf(b) - versionOf(a));
		chosen.push(list[0], ...list.slice(1).filter((p) => KEEP_PATHS.has(p)));
	}
	const dropped = [...opsRu.keys()].filter(
		(p) => opsRu.get(p).op.deprecated && !chosen.includes(p),
	);
	const orphans = dropped.filter((p) => !chosen.some((c) => unversioned(c) === unversioned(p)));
	if (orphans.length)
		warnings.push(`deprecated without a newer version, left out: ${orphans.join(', ')}`);
	return chosen.sort();
}

function resourceOf(p) {
	for (const rule of RESOURCES) {
		if (rule.paths.some((re) => re.test(p))) return rule;
	}
	return undefined;
}

// ---------- fields ----------

const PAGE_KEYS = new Set([
	'last_id',
	'cursor',
	'offset',
	'page',
	'page_size',
	'limit',
	'page_token',
]);
const SCALARS = new Set(['string', 'integer', 'number', 'boolean']);

function kindOf(schema) {
	const s = derefRu(schema);
	if (!s) return 'unknown';
	if (s.type === 'array' || (s.items && !s.properties)) {
		const item = derefRu(s.items);
		if (item && (item.properties || item.type === 'object' || item.oneOf)) return 'objectList';
		return 'scalarList';
	}
	if (s.properties || s.type === 'object') return s.properties ? 'object' : 'json';
	if (SCALARS.has(s.type) || s.enum) return 'scalar';
	return 'scalar';
}

const isSimpleObject = (schema) => {
	const s = derefRu(schema);
	return Object.values(s?.properties ?? {}).every((v) => {
		const k = kindOf(v);
		return k === 'scalar' || k === 'scalarList';
	});
};

const GROUP_NAMES = {
	filter: ['filters', 'Filters'],
	filters: ['filters', 'Filters'],
	with: ['include', 'Include'],
};

const DATE_TEXT = /YYYY-MM-DD/;

/** Value at a dotted path of the request example Ozon gives for the method. */
function exampleAt(example, path) {
	let node = example;
	for (const key of path.split('.')) {
		if (node === null || typeof node !== 'object' || Array.isArray(node)) return undefined;
		node = node[key];
	}
	return node;
}
const DATE_ONLY_TEXT = /YYYY-MM-DD(?!T|\s*[Hh])/;

function scalarField(ctx, key, schemaRu, segs, required, group) {
	const s = derefRu(schemaRu);
	const fieldPath = segs.join('.');
	const rawEn = enFieldSchema(ctx.enRoot, fieldPath);
	const descEn = enFieldDescription(ctx.apiPath, ctx.enRoot, fieldPath, rawEn);
	const ruDesc = schemaRu.description || s.description || '';
	if (descEn === undefined && ruDesc) note(ctx.apiPath, 'field', fieldPath, ruDesc);
	const text = descEn ?? ruDesc;
	const field = {
		name: camel(segs.map((x) => x.replace('[]', ''))),
		displayName: humanize(ctx.displayPrefix.concat(key).join(' ')),
		path: fieldPath,
		required: required || undefined,
		group: required ? undefined : group,
		description: shortText(text, 300) || undefined,
	};
	const list = s.type === 'array' || (s.items && !s.properties);
	const item = list ? (derefRu(s.items) ?? {}) : s;
	// Description, pattern and the request example tell a date sent as a plain string.
	const sample = exampleAt(ctx.requestExample, fieldPath);
	const dateHints = [
		ruDesc,
		text,
		s.pattern ?? '',
		typeof sample === 'string' && /^(YYYY-MM-DD|\d{4}-\d{2}-\d{2})$/.test(sample)
			? 'YYYY-MM-DD'
			: '',
	].join(' ');
	const enumValues = item.enum;
	const enumText = enumDescriptions(
		descEn ?? (rawEn?.items ? derefEn(rawEn.items)?.description : '') ?? '',
	);
	if (enumValues?.length) {
		field.type = list ? 'multiOptions' : 'options';
		field.options = enumValues
			.map((value) => ({
				name: humanizeValue(value),
				value,
				description: enumText[value] ? optionText(enumText[value]) : undefined,
			}))
			.sort((a, b) => a.name.localeCompare(b.name));
		dedupeOptionNames(field.options);
		field.default = list ? [] : (s.default ?? enumValues[0]);
		if (field.description) field.description = stripEnumList(field.description, enumValues);
	} else if (list) {
		field.type = item.type === 'integer' || item.type === 'number' ? 'numberList' : 'stringList';
		field.default = '';
	} else if (s.type === 'boolean') {
		field.type = 'boolean';
		field.default = s.default ?? false;
		field.description = booleanDescription(field.description, field.displayName);
	} else if (s.type === 'integer' || s.type === 'number') {
		field.type = 'number';
		field.default = typeof s.default === 'number' ? s.default : 0;
		if (s.type === 'integer') field.integer = true;
	} else if (
		s.format === 'date-time' ||
		s.format === 'date' ||
		(s.type === 'string' && DATE_TEXT.test(dateHints))
	) {
		// A date picker also for strings whose description asks for YYYY-MM-DD; several methods take a
		// plain date although the schema says date-time.
		field.type = 'dateTime';
		field.default = '';
		if (s.format === 'date' || DATE_ONLY_TEXT.test(dateHints)) field.dateOnly = true;
	} else if (s.format === 'binary' || s.format === 'byte') {
		field.type = 'binary';
		field.default = 'data';
		// "byte" is a file sent as base64 text.
		if (s.format === 'byte') field.base64 = true;
	} else {
		field.type = 'string';
		field.default = typeof s.default === 'string' ? s.default : '';
	}
	return field;
}

function optionText(text) {
	const t = shortText(text, 200).replace(/[.;,\s]+$/, '');
	return t ? t[0].toUpperCase() + t.slice(1) : undefined;
}

const VALUE_NAMES = { asc: 'Ascending', desc: 'Descending' };

function humanizeValue(value) {
	if (VALUE_NAMES[String(value).toLowerCase()]) return VALUE_NAMES[String(value).toLowerCase()];
	let v = String(value);
	// camelCase values ("descriptionType", "modelID") read as words.
	if (/^[a-z]+[A-Z][A-Za-z0-9]*$/.test(v))
		v = v.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
	if (/^[A-Z0-9_]+$/.test(v) || /^[a-z0-9_ -]+$/.test(v)) {
		return v
			.toLowerCase()
			.split(/[_\s-]+/)
			.filter(Boolean)
			.map((w, i) => WORDS[w] ?? (i === 0 ? w[0].toUpperCase() + w.slice(1) : w))
			.join(' ');
	}
	return v;
}

function dedupeOptionNames(options) {
	const seen = new Map();
	for (const o of options) seen.set(o.name, (seen.get(o.name) ?? 0) + 1);
	for (const o of options) if (seen.get(o.name) > 1) o.name = `${o.name} (${o.value})`;
}

/** A field description without the list of its values: the options describe them. */
function stripEnumList(text, values) {
	let cut = text.length;
	for (const value of values) {
		const re = new RegExp(
			`(?:^|[\\s:,;(])-?\\s*${String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*(?:—|–|-|:)`,
		);
		const m = re.exec(text);
		if (m && m.index < cut) cut = m.index;
	}
	const head = text
		.slice(0, cut)
		.replace(/[\s:,;—–-]+$/, '')
		.trim();
	if (!head) return undefined;
	return /[.!?]$/.test(head) ? head : `${head}.`;
}

function booleanDescription(description, displayName) {
	const base = (description ?? '')
		.replace(/^`?true`?,?\s*(if|when)\s*/i, '')
		.replace(/^(if|when)\s+/i, '');
	if (/^whether /i.test(base)) return base;
	if (!base) return `Whether to set ${displayName.toLowerCase()}`;
	return `Whether ${base[0].toLowerCase()}${base.slice(1)}`;
}

/**
 * Ozon validates more than its documents mark as required: a list with `minItems` (or a `required: true`
 * written inside the property) fails when left out, and the top-level `filter` object must be sent even
 * when empty ("Filter: value is required").
 */
function mustBePresent(schemaRu, key, depth) {
	const s = derefRu(schemaRu) ?? {};
	if (schemaRu?.required === true || s.required === true) return true;
	if ((schemaRu?.minItems ?? s.minItems ?? 0) >= 1) return true;
	return depth === 0 && key === 'filter' && kindOf(schemaRu) === 'object';
}

/** Fields of an object schema; nested objects are flattened, deeper parts become JSON fields. */
function objectFields(ctx, schemaRu, prefix, parentRequired, group, depth, out) {
	const s = derefRu(schemaRu);
	const required = new Set(s?.oneOf ? [] : (s?.required ?? []));
	const keys = Object.keys(s?.properties ?? {}).sort();
	for (const key of keys) {
		if (depth === 0 && ctx.pageKeys.has(key)) continue;
		const child = s.properties[key];
		const segs = [...prefix, key];
		const kind = kindOf(child);
		const isRequired = parentRequired && (required.has(key) || mustBePresent(child, key, depth));
		if (ctx.asList.includes(segs.join('.'))) {
			// Documented as an object, but Ozon takes a list of such objects: a JSON list field.
			const fieldPath = segs.join('.');
			const descEn = enFieldDescription(
				ctx.apiPath,
				ctx.enRoot,
				fieldPath,
				enFieldSchema(ctx.enRoot, fieldPath),
			);
			out.push({
				name: camel(segs),
				displayName: humanize(ctx.displayPrefix.concat(key).join(' ')),
				path: fieldPath,
				type: 'json',
				jsonKind: 'array',
				required: isRequired || undefined,
				group: isRequired ? undefined : group,
				description: shortText(descEn ?? child.description ?? '', 300) || undefined,
				default: '[]',
				example: [exampleOf(child)],
			});
			continue;
		}
		if (kind === 'scalar' || kind === 'scalarList') {
			out.push(scalarField(ctx, key, child, segs, isRequired, group));
		} else if (kind === 'object' && depth < 3) {
			const [groupName, groupLabel] = GROUP_NAMES[key] ?? [camel([key]), humanize(key)];
			const childGroup = depth === 0 ? groupName : group;
			if (isRequired) ctx.objects.push(segs.join('.'));
			if (depth === 0 && !ctx.groups.has(groupName)) ctx.groups.set(groupName, groupLabel);
			const saved = ctx.displayPrefix;
			ctx.displayPrefix = depth === 0 && GROUP_NAMES[key] ? [] : depth === 0 ? [] : [...saved, key];
			objectFields(ctx, child, segs, isRequired, childGroup, depth + 1, out);
			ctx.displayPrefix = saved;
		} else if (kind === 'objectList' && depth < 2 && isSimpleObject(derefRu(child).items)) {
			const itemsRu = derefRu(derefRu(child).items);
			const itemRequired = new Set(itemsRu.required ?? []);
			const children = [];
			const saved = ctx.displayPrefix;
			ctx.displayPrefix = [];
			for (const childKey of Object.keys(itemsRu.properties ?? {}).sort()) {
				const f = scalarField(
					ctx,
					childKey,
					itemsRu.properties[childKey],
					[...segs.slice(0, -1), `${key}[]`, childKey],
					false,
					undefined,
				);
				f.name = camel([childKey]);
				f.path = childKey;
				if (itemRequired.has(childKey)) f.itemRequired = true;
				children.push(f);
			}
			ctx.displayPrefix = saved;
			const fieldPath = segs.join('.');
			const rawEn = enFieldSchema(ctx.enRoot, fieldPath);
			const descEn = enFieldDescription(ctx.apiPath, ctx.enRoot, fieldPath, rawEn);
			if (descEn === undefined && child.description)
				note(ctx.apiPath, 'field', fieldPath, child.description);
			out.push({
				name: camel(segs),
				displayName: humanize(ctx.displayPrefix.concat(key).join(' ')),
				path: fieldPath,
				type: 'fixedCollection',
				required: isRequired || undefined,
				group: isRequired ? undefined : group,
				description: shortText(descEn ?? child.description ?? '', 300) || undefined,
				default: {},
				children,
			});
		} else {
			const fieldPath = segs.join('.');
			const rawEn = enFieldSchema(ctx.enRoot, fieldPath);
			const descEn = enFieldDescription(ctx.apiPath, ctx.enRoot, fieldPath, rawEn);
			const ruDesc = child.description || derefRu(child)?.description || '';
			if (descEn === undefined && ruDesc) note(ctx.apiPath, 'field', fieldPath, ruDesc);
			out.push({
				name: camel(segs),
				displayName: humanize(ctx.displayPrefix.concat(key).join(' ')),
				path: fieldPath,
				type: 'json',
				jsonKind: kind === 'objectList' || kind === 'scalarList' ? 'array' : 'object',
				required: isRequired || undefined,
				group: isRequired ? undefined : group,
				description: shortText(descEn ?? ruDesc, 300) || undefined,
				default: kind === 'objectList' ? '[]' : '{}',
				example: exampleOf(child),
			});
		}
	}
}

/** A small JSON example of a schema, shown as the placeholder of JSON fields. */
function exampleOf(schema, depth = 0) {
	const s = derefRu(schema);
	if (!s || depth > 6) return undefined;
	if (s.example !== undefined && depth > 0) return s.example;
	if (s.type === 'array' || s.items) {
		const item = exampleOf(s.items, depth + 1);
		return item === undefined ? [] : [item];
	}
	if (s.properties) {
		const out = {};
		for (const [k, v] of Object.entries(s.properties).slice(0, 8)) out[k] = exampleOf(v, depth + 1);
		return out;
	}
	if (s.enum) return s.enum[0];
	if (s.type === 'integer' || s.type === 'number') return 0;
	if (s.type === 'boolean') return false;
	return '';
}

// ---------- pagination and answers ----------

function maxOf(schemaRu, schemaEn) {
	const s = derefRu(schemaRu);
	if (typeof s?.maximum === 'number') return s.maximum;
	const texts = [schemaRu?.description, s?.description, schemaEn?.description]
		.filter(Boolean)
		.join(' ');
	const m =
		/(?:maximum|max\.?|up to|не больше|максимум|максимальное(?: значение)?(?: —)?|до)\s*(?:is|—|-|:)?\s*`?(\d[\d\s]*)`?/i.exec(
			texts,
		);
	return m ? Number(m[1].replace(/\s/g, '')) : undefined;
}

function minOf(schemaRu, schemaEn) {
	const s = derefRu(schemaRu);
	const texts = [schemaRu?.description, s?.description, schemaEn?.description]
		.filter(Boolean)
		.join(' ');
	const m = /(?:minimum|минимум)\s*(?:is|—|-|:)?\s*`?(\d+)/i.exec(texts);
	const fromText = m ? Number(m[1]) : undefined;
	const fromSchema = typeof s?.minimum === 'number' ? s.minimum : undefined;
	const min = Math.max(fromText ?? 0, fromSchema ?? 0);
	return min > 1 ? min : undefined;
}

function findKeyPath(schema, names, depth = 0) {
	const s = derefRu(schema);
	if (!s?.properties || depth > 1) return undefined;
	for (const name of names) if (s.properties[name]) return name;
	for (const [k, v] of Object.entries(s.properties)) {
		const sub = findKeyPath(v, names, depth + 1);
		if (sub) return `${k}.${sub}`;
	}
	return undefined;
}

/** Schema of one element of the list at `listPath` of an answer. */
function listItemSchema(respSchema, listPath) {
	let node = derefRu(respSchema);
	for (const key of (listPath ?? '').split('.').filter(Boolean)) {
		node = derefRu(node?.properties?.[key]);
		if (node?.items) node = derefRu(node.items);
	}
	return node;
}

function listPathOf(respSchema) {
	const s = derefRu(respSchema);
	if (!s?.properties) return undefined;
	const candidates = (container, prefix) => {
		const c = derefRu(container);
		const entries = Object.entries(c?.properties ?? {});
		const lists = entries.filter(([k, v]) => kindOf(v) === 'objectList' && !/^errors?$/.test(k));
		// Split only a container whose other properties are counters and cursors, not data.
		const META =
			/^(has_next|last_id|cursor|next_cursor|page|page_token|next_page_token|offset|counter|timestamp)$|(^|_)(count|total)(_|$)/;
		const others = entries.filter(([k]) => !lists.some(([l]) => l === k) && !META.test(k));
		if (lists.length !== 1 || others.length) return [];
		return lists.map(([k]) => (prefix ? `${prefix}.${k}` : k));
	};
	const keys = Object.keys(s.properties);
	if (keys.length === 1 && keys[0] === 'result') {
		const r = derefRu(s.properties.result);
		if (kindOf(r) === 'objectList') return 'result';
		const inner = candidates(r, 'result');
		return inner.length === 1 ? inner[0] : undefined;
	}
	const top = candidates(s, '');
	if (top.length === 1) return top[0];
	return undefined;
}

function paginationOf(rootRu, rootEn, respSchema) {
	const s = derefRu(rootRu);
	const keys = new Set(Object.keys(s?.properties ?? {}));
	let kind;
	if (keys.has('last_id')) kind = 'lastId';
	else if (keys.has('cursor')) kind = 'cursor';
	else if (keys.has('page_token')) kind = 'pageToken';
	else if (keys.has('offset')) kind = 'offset';
	else if (keys.has('page') && (keys.has('page_size') || keys.has('limit'))) kind = 'page';
	if (!kind) return undefined;
	const sizeKey = keys.has('page_size') ? 'page_size' : keys.has('limit') ? 'limit' : undefined;
	const sizeRu = sizeKey ? s.properties[sizeKey] : undefined;
	const sizeEn = sizeKey ? derefEn(rootEn)?.properties?.[sizeKey] : undefined;
	const page = {
		kind,
		sizeKey,
		max: sizeKey ? (maxOf(sizeRu, sizeEn) ?? derefRu(sizeRu)?.default) : undefined,
		min: sizeKey ? minOf(sizeRu, sizeEn) : undefined,
		sizes:
			sizeKey && derefRu(sizeRu)?.enum
				? [...derefRu(sizeRu).enum].sort((a, b) => a - b)
				: undefined,
		sizeRequired: sizeKey ? (s.required ?? []).includes(sizeKey) : undefined,
		next:
			kind === 'lastId'
				? findKeyPath(respSchema, ['last_id'])
				: kind === 'cursor'
					? findKeyPath(respSchema, ['cursor', 'next_cursor'])
					: kind === 'pageToken'
						? findKeyPath(respSchema, ['page_token', 'next_page_token'])
						: undefined,
		hasNext: findKeyPath(respSchema, ['has_next']),
		total: findKeyPath(respSchema, ['total', 'total_count', 'count']),
		pageCount: kind === 'page' ? findKeyPath(respSchema, ['page_count']) : undefined,
		firstPage: kind === 'page' ? firstPageOf(s.properties.page) : undefined,
		lastIdFrom: kind === 'lastId' ? lastIdSourceOf(s.properties.last_id) : undefined,
	};
	return page;
}

/** 0 when the method counts pages from zero (or takes the number of pages to skip), else 1. */
function firstPageOf(schemaRu) {
	const s = derefRu(schemaRu);
	const text = `${schemaRu?.description ?? ''} ${s?.description ?? ''}`;
	if (
		s?.minimum === 0 ||
		s?.default === 0 ||
		/(Минимум|минимальное значение)\s*—\s*`?0|пропустить/i.test(text)
	)
		return 0;
	return 1;
}

/** Element key whose last value is the next `last_id`, when Ozon says so ("последнее значение `products.sku`"). */
function lastIdSourceOf(schemaRu) {
	const text = `${schemaRu?.description ?? ''} ${derefRu(schemaRu)?.description ?? ''}`;
	const m = /(?:последнее значение|на странице\s*—)\s*`([a-z_.]+)`/i.exec(text);
	return m ? m[1].split('.').pop() : undefined;
}

// ---------- operations ----------

const WRITE_VERBS =
	/^(create|update|delete|remove|set|add|bind|unbind|link|archive|unarchive|upload|send|mark|approve|accept|decline|reject|cancel|generate|enable|disable|start|stop|repeat|leave|connect|change|edit|move|transfer|split|pass|confirm|register|registrate|toggle|activate|deactivate|fill|place|put|reset|open|import|indicate|specify|perform|collect|assemble|reschedule|verify|check and save|save|turn|call|pause|resume|unpause|validate)\b/i;
const READ_VERBS =
	/^(get|list|info|information|search|check|number|available|count|chat history|details|directory|tree|status|find|question details|products with|certificate information|competitor|strategy info|possible|characteristic|category|report|analytics|data|sales|balance|transaction|total|summary|shipment list|warehouse|clusters?|delivery|points?|returns?|stocks?|barcode value|value of|label|act|acts|lists?|order|posting)\b/i;
const READ_LAST =
	/^(list|get|info|search|count|status|tree|values|attribute|history|summary|totals|map|top|candidates|types|details|data|limit|description|is-enabled|params|options|timetable|rules|counter|bundle|available_warehouses|accordance-types|rating-by-sku|subscription|wrong-volume|discounted|restrictions|get-by-barcode|get-pdf|get-png|get-barcode|get-postings|get-container-labels|change-restrictions|competitors|by-day|json|text|turnover|stocks|prices|balance|compensation|decompensation|mutual-settlement|buyout|document-b2b-sales|realization)$/;

/** Changes data: never repeated after a server error. Decided by the English name first. */
function isWrite(p, summaryEn) {
	const summary = (summaryEn ?? '').trim();
	// Creating a task (a report, labels, a draft) is a write even when its name reads like "Get … report".
	if (/\/create$|^\/v\d\/report\//.test(p) && !/\/(info|list)$/.test(p)) return true;
	if (WRITE_VERBS.test(summary)) return !/^check\b(?! and save)/i.test(summary);
	if (READ_VERBS.test(summary)) return false;
	return !READ_LAST.test(p.split('/').pop());
}

function premiumOf(op) {
	const text = `${op.description ?? ''} ${(op.tags ?? []).join(' ')}`;
	const found = [];
	if (/Управление отзывами/.test(text)) found.push('Review Management');
	if (/Premium Plus/.test(text)) found.push('Premium Plus');
	if (/Premium Pro/.test(text)) found.push('Premium Pro');
	if (!found.length && (op.tags ?? []).includes('Premium')) found.push('Premium');
	return found.length ? found.join(' or ') : undefined;
}

/** The method works without the subscription, with limited data ("для продавцов без подписки…"). */
function premiumPartialOf(op) {
	return /без подписки|Полная аналитика доступна/i.test(op.description ?? '') || undefined;
}

function buildOperation(p) {
	const { method, op } = opsRu.get(p);
	const enEntry = opsEn.get(p);
	const opEn = enEntry?.op;
	const rule = resourceOf(p);
	if (!rule) {
		warnings.push(`no resource for ${p}`);
		return undefined;
	}
	const fix = OPERATIONS[p] ?? {};
	const t = translations[p] ?? {};
	let summary = opEn?.summary ?? t.summary;
	if (!summary) {
		note(p, 'summary', '', op.summary ?? '');
		summary = op.summary ?? p;
	}
	let descriptionText = opEn ? (opEn.description ?? '') : t.description;
	if (descriptionText === undefined && plainText(op.description))
		note(p, 'description', '', op.description);
	if (descriptionText === undefined) descriptionText = '';

	const rootRu = requestSchema(op);
	const rootEn = opEn ? requestSchema(opEn) : undefined;
	const resp = responseInfo(op);
	const detected = fix.page === false ? undefined : paginationOf(rootRu, rootEn, resp.schema);
	const page = detected && fix.page ? { ...detected, ...fix.page } : detected;
	if (page?.kind === 'lastId' && !page.next && !page.lastIdFrom) {
		// Without a token in the answer, the next last_id is the "id" of the last element.
		const keys = Object.keys(
			listItemSchema(resp.schema, fix.list ?? listPathOf(resp.schema))?.properties ?? {},
		);
		if (keys.includes('id')) page.lastIdFrom = 'id';
	}
	if (page?.kind === 'lastId' && !page.next && !page.lastIdFrom) {
		warnings.push(`${p}: no way to find the next last_id, Return All reads one page`);
	}
	const ctx = {
		apiPath: p,
		enRoot: rootEn,
		groups: new Map(),
		pageKeys: new Set(
			page
				? [
						page.kind === 'lastId'
							? 'last_id'
							: page.kind === 'pageToken'
								? 'page_token'
								: page.kind,
						page.sizeKey,
					].filter(Boolean)
				: [],
		),
		displayPrefix: [],
		objects: [],
		asList: fix.asList ?? [],
		requestExample: op.requestBody?.content?.['application/json']?.example,
	};
	const fields = [];
	if (rootRu) objectFields(ctx, rootRu, [], true, 'additionalFields', 0, fields);
	if (fix.omit)
		fields.splice(0, fields.length, ...fields.filter((f) => !fix.omit.includes(f.path)));
	for (const f of fields) {
		if (fix.require?.includes(f.path)) {
			f.required = true;
			delete f.group;
		}
	}
	// A required path naming an object (its fields stay optional) makes the object always sent.
	for (const path of fix.require ?? []) {
		if (!fields.some((f) => f.path === path) && fields.some((f) => f.path.startsWith(`${path}.`))) {
			if (!ctx.objects.includes(path)) ctx.objects.push(path);
		}
	}
	const missingRequired = (fix.require ?? []).filter(
		(path) => !fields.some((f) => f.path === path || f.path.startsWith(`${path}.`)),
	);
	if (missingRequired.length)
		throw new Error(`${p}: require names unknown fields ${missingRequired.join(', ')}`);
	if (fields.some((f) => f.group === 'additionalFields'))
		ctx.groups.set('additionalFields', 'Additional Fields');

	const binaryTypes = resp.types.filter((x) => x !== 'application/json' && x !== 'example');
	const list = fix.list !== undefined ? fix.list || undefined : listPathOf(resp.schema);
	const respRoot = derefRu(resp.schema);
	const unwrap =
		respRoot?.properties &&
		Object.keys(respRoot.properties).length === 1 &&
		respRoot.properties.result
			? 'result'
			: undefined;

	const resourceName = rule.name;
	const operation = {
		resource: rule.value,
		value: fix.value ?? camel(unversioned(p).split('/')),
		name: fix.name ?? titleCase(summary),
		action: fix.action ?? sentenceCase(summary),
		description:
			(fix.description ?? (shortText(descriptionText, 400) || `${sentenceCase(summary)}.`)) +
			(retirementDate(op) ? ` Ozon turns this method off on ${retirementDate(op)}.` : ''),
		method,
		path: p,
		write: fix.write ?? isWrite(p, opEn?.summary ?? t.summary ?? ''),
		beta: (op.tags ?? []).includes('BetaMethod') || undefined,
		premium: premiumOf(op),
		roles: rolesOf(p),
		premiumPartial: premiumOf(op) ? premiumPartialOf(op) : undefined,
		contentType: requestContentType(op) === 'multipart' && !fix.json ? 'multipart' : undefined,
		groups: [...ctx.groups]
			.filter(([name]) => fields.some((f) => f.group === name))
			.map(([name, displayName]) => ({ name, displayName })),
		fields,
		page,
		list: page || fix.list !== undefined || list ? list : undefined,
		listKey: fix.listKey,
		unwrap: list ? undefined : unwrap,
		output:
			fix.output ??
			(binaryTypes.length
				? { kind: 'binary', mime: binaryTypes[0], fileName: fileNameOf(p, binaryTypes[0]) }
				: undefined),
		custom: fix.custom,
		objects: ctx.objects.length ? ctx.objects : undefined,
	};
	if (!operation.groups.length) delete operation.groups;
	if (operation.name.toLowerCase() === resourceName.toLowerCase())
		operation.name = titleCase(summary);
	return operation;
}

function fileNameOf(p, mime) {
	const ext = mime.includes('pdf')
		? 'pdf'
		: mime.includes('png')
			? 'png'
			: mime.includes('csv')
				? 'csv'
				: 'bin';
	return `${p.split('/').filter(Boolean).slice(1).join('-')}.${ext}`;
}

// ---------- write ----------

function clean(value) {
	if (Array.isArray(value)) return value.map(clean);
	if (value && typeof value === 'object') {
		const out = {};
		for (const [k, v] of Object.entries(value)) if (v !== undefined) out[k] = clean(v);
		return out;
	}
	return value;
}

const selected = selectPaths();
// An override for a method that is not in the catalog (renamed, retired) would be lost silently.
const stale = Object.keys(OPERATIONS).filter((p) => !selected.includes(p));
if (stale.length) throw new Error(`overrides name methods not in the catalog: ${stale.join(', ')}`);
const byNode = {};
for (const p of selected) {
	const operation = buildOperation(p);
	if (!operation) continue;
	const rule = resourceOf(p);
	byNode[rule.node] ??= { resources: new Map(), operations: [] };
	byNode[rule.node].resources.set(rule.value, rule.name);
	byNode[rule.node].operations.push(operation);
}

/**
 * n8n keeps the value of a parameter when the user switches to another operation that has a
 * parameter of the same name. Make sure one name always means one kind of parameter in a node.
 */
function signature(field) {
	if (field.type === 'options' || field.type === 'multiOptions') {
		return `${field.type}:${(field.options ?? [])
			.map((o) => o.value)
			.sort()
			.join('|')}`;
	}
	if (field.type === 'fixedCollection')
		return `fixedCollection:${(field.children ?? []).map(signature).join(',')}`;
	if (field.type === 'json') return `json:${field.jsonKind}`;
	return field.type;
}
function separateNames(operations) {
	const owner = new Map();
	// Named operations (the ones people use most) claim plain names first.
	const ordered = [...operations].sort(
		(a, b) => Number(!OPERATIONS[a.path]?.name) - Number(!OPERATIONS[b.path]?.name),
	);
	const claim = (name, sig) => {
		if (!owner.has(name)) owner.set(name, sig);
		return owner.get(name) === sig;
	};
	// Collections first: a field never takes the name of a collection of another operation.
	for (const op of ordered) for (const group of op.groups ?? []) claim(group.name, 'collection');
	for (const op of ordered) {
		for (const field of op.fields) {
			if (claim(field.name, signature(field))) continue;
			const suffix =
				field.type === 'fixedCollection'
					? 'Items'
					: field.type === 'json'
						? 'Json'
						: field.type[0].toUpperCase() + field.type.slice(1);
			let name = `${field.name}${suffix}`;
			for (let n = 2; !claim(name, signature(field)); n++) name = `${field.name}${suffix}${n}`;
			field.name = name;
		}
	}
}

// unique values inside a resource
for (const { operations } of Object.values(byNode)) {
	separateNames(operations);
	const seen = new Map();
	for (const o of operations) {
		const key = `${o.resource}.${o.value}`;
		if (seen.has(key))
			throw new Error(`duplicate operation ${key}: ${seen.get(key)} and ${o.path}`);
		seen.set(key, o.path);
	}
	const names = new Map();
	for (const o of operations) {
		const key = `${o.resource}.${o.name}`;
		if (names.has(key)) o.name = `${o.name} (${o.path.split('/')[1]})`;
		names.set(key, o.path);
	}
}

const outDir = path.join(ROOT, 'nodes/shared/catalog');
fs.mkdirSync(outDir, { recursive: true });
let total = 0;
for (const node of Object.keys(NODES)) {
	const data = byNode[node];
	if (!data) continue;
	const order = RESOURCES.filter((r) => r.node === node).map((r) => r.value);
	const resources = [...data.resources]
		.map(([value, name]) => ({ value, name }))
		.sort((a, b) => a.name.localeCompare(b.name));
	const operations = data.operations.sort(
		(a, b) => order.indexOf(a.resource) - order.indexOf(b.resource) || a.name.localeCompare(b.name),
	);
	total += operations.length;
	const catalog = clean({ node, source: SOURCE_DATE, resources, operations });
	const cyrillic = JSON.stringify(catalog).match(/[^"]{0,40}[\u0400-\u04FF][^"]{0,40}/);
	if (cyrillic) throw new Error(`${node}: Russian text left in the catalog: ${cyrillic[0]}`);
	fs.writeFileSync(path.join(outDir, `${node}.json`), JSON.stringify(catalog, null, '\t') + '\n');
	console.log(`${node}: ${resources.length} resources, ${operations.length} operations`);
}
console.log(`total ${total} operations`);
for (const w of warnings) console.warn(`warning: ${w}`);

const missingCount = Object.keys(missing).length;
if (REPORT || missingCount) {
	const dir = path.join(ROOT, 'scripts/gen/out');
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(
		path.join(dir, 'missing-translations.json'),
		JSON.stringify(missing, null, '\t') + '\n',
	);
}
if (missingCount) {
	const fieldCount = Object.values(missing).reduce(
		(n, m) => n + Object.keys(m.fields ?? {}).length,
		0,
	);
	console.error(
		`missing English texts: ${missingCount} methods, ${fieldCount} fields → scripts/gen/out/missing-translations.json`,
	);
	if (!REPORT) process.exitCode = 1;
}
