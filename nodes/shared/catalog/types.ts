/** Shape of nodes/shared/catalog/<node>.json, written by scripts/gen/build-catalog.mjs. */

export type FieldType =
	| 'string'
	| 'number'
	| 'boolean'
	| 'options'
	| 'multiOptions'
	| 'dateTime'
	| 'stringList'
	| 'numberList'
	| 'json'
	| 'fixedCollection'
	| 'binary';

export interface FieldOption {
	name: string;
	value: string | number;
	description?: string;
}

export interface CatalogField {
	/** Parameter name in the node; unique inside the operation. */
	name: string;
	displayName: string;
	type: FieldType;
	/** Where the value goes in the request body: "filter.visibility"; children: a key of the item. */
	path: string;
	required?: boolean;
	/** Collection the field lives in when it is optional ("additionalFields", "filters", …). */
	group?: string;
	description?: string;
	default: unknown;
	options?: FieldOption[];
	integer?: boolean;
	dateOnly?: boolean;
	jsonKind?: 'array' | 'object';
	example?: unknown;
	/** Fields of one item of a list of objects (type fixedCollection). */
	children?: CatalogField[];
	/** The item field is required by Ozon. */
	itemRequired?: boolean;
	/** A binary field sent inside the JSON body as base64 text. */
	base64?: boolean;
}

export interface CatalogGroup {
	name: string;
	displayName: string;
}

export type PageKind = 'lastId' | 'cursor' | 'offset' | 'page' | 'pageToken';

export interface CatalogPage {
	kind: PageKind;
	/** Request key of the page size: "limit" or "page_size". */
	sizeKey?: string;
	max?: number;
	/** Smallest page size Ozon accepts (e.g. 20 for reviews). */
	min?: number;
	/** The only page sizes Ozon accepts, when it lists them. */
	sizes?: number[];
	sizeRequired?: boolean;
	/** Answer path of the next token ("last_id", "result.last_id", "cursor"). */
	next?: string;
	hasNext?: string;
	total?: string;
	pageCount?: string;
	/** Number of the first page for kind "page": 0 or 1. */
	firstPage?: number;
	/** Element key whose last value is the next `last_id` when the answer has no token. */
	lastIdFrom?: string;
	/** Pause between pages, for methods with a per-minute limit. */
	minIntervalMs?: number;
}

export interface CatalogOutput {
	kind: 'binary';
	mime: string;
	fileName: string;
	/** Answer field with the file as base64, when the answer is JSON. */
	base64Path?: string;
	/** Answer field with a link to the file, when Ozon answers with a link. */
	urlPath?: string;
}

export interface CatalogOperation {
	resource: string;
	value: string;
	name: string;
	action: string;
	description: string;
	method: 'POST' | 'GET';
	path: string;
	/** Changes data: never repeated after a server error. */
	write: boolean;
	beta?: boolean;
	/** Subscription the method needs, e.g. "Premium Plus or Premium Pro". */
	premium?: string;
	/** Without the subscription the method still works, with limited data. */
	premiumPartial?: boolean;
	/** Narrowest API key roles that open the method (any one is enough; Admin always works); ["any"]: every role. */
	roles?: string[];
	contentType?: 'multipart';
	groups?: CatalogGroup[];
	fields: CatalogField[];
	page?: CatalogPage;
	/** Answer path of the list that becomes the output items. */
	list?: string;
	/** Wrap scalar list elements as `{ [listKey]: value }`. */
	listKey?: string;
	/** Output this answer field instead of the whole answer. */
	unwrap?: string;
	output?: CatalogOutput;
	/** Hand-written handler in the node replaces the generic one. */
	custom?: string;
	/** Objects Ozon requires in the body even when empty ("filter"): sent as `{}` when nothing fills them. */
	objects?: string[];
}

export interface CatalogResource {
	value: string;
	name: string;
}

export interface Catalog {
	node: string;
	source: string;
	resources: CatalogResource[];
	operations: CatalogOperation[];
}
