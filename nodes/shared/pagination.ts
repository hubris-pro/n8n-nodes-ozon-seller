import type { IDataObject } from 'n8n-workflow';
import type { CatalogOperation } from './catalog/types';
import { getPath } from './body';

/** Page size when Ozon does not document a maximum. */
export const DEFAULT_PAGE_SIZE = 50;
/** Guard against an API that keeps answering with the same page. */
export const MAX_PAGES = 2000;

export type FetchPage = (body: IDataObject) => Promise<unknown>;

/** Elements of the list in an answer; a single object becomes a list of one. */
export function listOf(
	answer: unknown,
	op: Pick<CatalogOperation, 'list' | 'listKey'>,
): IDataObject[] {
	const raw = getPath(answer, op.list);
	const list = Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw];
	return list.map((element) =>
		element !== null && typeof element === 'object'
			? (element as IDataObject)
			: ({ [op.listKey ?? 'value']: element } as IDataObject),
	);
}

const nonEmpty = (value: unknown) =>
	value !== undefined && value !== null && value !== '' && value !== 0 && value !== '0';

/** A page size Ozon accepts that covers `remaining` when possible. */
export function pageSize(
	page: NonNullable<CatalogOperation['page']>,
	remaining: number,
	maxSize: number,
): number {
	if (page.sizes?.length) {
		return page.sizes.find((size) => size >= remaining) ?? page.sizes[page.sizes.length - 1];
	}
	return Math.min(Math.max(remaining, page.min ?? 1), maxSize);
}

/**
 * Collects the elements of a paginated Ozon list. `limit` is ignored when `returnAll` is set.
 * Stops when Ozon says there is no next page, the next token is missing or repeats, or a page
 * comes back shorter than asked.
 */
export async function paginate(
	op: CatalogOperation,
	baseBody: IDataObject,
	fetchPage: FetchPage,
	returnAll: boolean,
	limit: number,
): Promise<IDataObject[]> {
	const page = op.page;
	if (!page) throw new Error(`${op.path} has no pagination`);
	const maxSize = page.sizes?.length
		? page.sizes[page.sizes.length - 1]
		: page.max && page.max > 0
			? page.max
			: DEFAULT_PAGE_SIZE;
	const results: IDataObject[] = [];
	let token: unknown;
	let offset = 0;
	let pageNumber = 1;
	const seenTokens = new Set<string>();

	for (let i = 0; i < MAX_PAGES; i++) {
		const remaining = returnAll ? maxSize : Math.min(maxSize, limit - results.length);
		if (remaining <= 0) break;
		const wanted = pageSize(page, remaining, maxSize);
		const body: IDataObject = { ...baseBody };
		if (page.sizeKey) body[page.sizeKey] = wanted;
		if (page.kind === 'lastId' && nonEmpty(token)) body.last_id = token as string;
		if ((page.kind === 'cursor' || page.kind === 'pageToken') && nonEmpty(token)) {
			body[page.kind === 'cursor' ? 'cursor' : 'page_token'] = token as string;
		}
		if (page.kind === 'offset') body.offset = offset;
		if (page.kind === 'page') body.page = pageNumber;

		const answer = await fetchPage(body);
		const elements = listOf(answer, op);
		results.push(...elements);
		if (!returnAll && results.length >= limit) break;
		if (elements.length === 0) break;

		const hasNext = page.hasNext ? getPath(answer, page.hasNext) : undefined;
		if (hasNext === false) break;
		const short = elements.length < wanted;

		if (page.kind === 'offset') {
			offset += elements.length;
			const total = page.total ? Number(getPath(answer, page.total)) : NaN;
			if (Number.isFinite(total) && offset >= total) break;
			if (hasNext === undefined && short) break;
			continue;
		}
		if (page.kind === 'page') {
			pageNumber++;
			const count = page.pageCount ? Number(getPath(answer, page.pageCount)) : NaN;
			if (Number.isFinite(count) && pageNumber > count) break;
			if (!Number.isFinite(count) && hasNext === undefined && short) break;
			continue;
		}
		// lastId, cursor, pageToken
		let next = page.next ? getPath(answer, page.next) : undefined;
		if (!nonEmpty(next) && page.kind === 'lastId') {
			const last = elements[elements.length - 1];
			next = last?.id ?? last?.last_id;
		}
		if (!nonEmpty(next)) break;
		const key = String(next);
		if (seenTokens.has(key)) break;
		seenTokens.add(key);
		if (hasNext === undefined && short) break;
		token = next;
	}
	return returnAll ? results : results.slice(0, limit);
}
