import type {
	IDataObject,
	INodeExecutionData,
	INodeType,
	INodeTypeDescription,
	IPollFunctions,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import { ozonBody } from '../shared/api';
import { getPath } from '../shared/body';
import { pickNew, stateFor, toMs, type Candidate } from './lib/state';

export const POLL_RATE_HINT = 'Make the poll interval of the trigger longer.';
const DAY_MS = 24 * 3600 * 1000;

interface EventSpec {
	name: string;
	description: string;
	path: string;
	list: string;
	body: (now: number, options: IDataObject) => IDataObject;
	id: (json: IDataObject) => string;
	/** Creation time of an element; `undefined` means "now" (Ozon gives no time for it). */
	time?: (json: IDataObject) => number | undefined;
	premium?: string;
	nothing: string;
}

const windowStart = (now: number, options: IDataObject) =>
	new Date(now - Math.max(1, Number(options.lookbackDays) || 7) * DAY_MS).toISOString();

export const EVENTS: Record<string, EventSpec> = {
	newReview: {
		name: 'New Review',
		description: 'A buyer published a review',
		path: '/v2/review/list',
		list: 'reviews',
		body: () => ({ limit: 100, sort_dir: 'DESC', filters: { status: 'ALL' } }),
		id: (j) => String(j.id),
		time: (j) => toMs(j.published_at),
		premium: 'Review Management or Premium Pro',
		nothing: 'There are no reviews yet, so there is nothing to show',
	},
	newQuestion: {
		name: 'New Question',
		description: 'A buyer asked a question about a product',
		path: '/v1/question/list',
		list: 'questions',
		body: () => ({ sort_dir: 'DESC', filter: { status: 'ALL' } }),
		id: (j) => String(j.id),
		time: (j) => toMs(j.published_at),
		premium: 'Premium Plus',
		nothing: 'There are no questions yet, so there is nothing to show',
	},
	newChatMessage: {
		name: 'New Chat Message',
		description: 'A chat got a new unread message (one item per chat)',
		path: '/v3/chat/list',
		list: 'chats',
		body: () => ({ limit: 100, filter: { chat_status: 'Opened', unread_only: true } }),
		id: (j) => `${String(getPath(j, 'chat.chat_id'))}:${String(j.last_message_id)}`,
		nothing: 'No chat has unread messages now, so there is nothing to show',
	},
	newFbsShipment: {
		name: 'New FBS Shipment',
		description: 'A new FBS or rFBS shipment',
		path: '/v4/posting/fbs/list',
		list: 'postings',
		body: (now, options) => ({
			limit: 1000,
			sort_dir: 'DESC',
			filter: { since: windowStart(now, options), to: new Date(now).toISOString() },
		}),
		id: (j) => String(j.posting_number),
		time: (j) => toMs(j.in_process_at),
		nothing: 'There are no FBS shipments in the chosen period, so there is nothing to show',
	},
	newFboShipment: {
		name: 'New FBO Shipment',
		description: 'A new FBO shipment',
		path: '/v3/posting/fbo/list',
		list: 'postings',
		body: (now, options) => ({
			limit: 1000,
			sort_dir: 'DESC',
			filter: { since: windowStart(now, options), to: new Date(now).toISOString() },
		}),
		id: (j) => String(j.posting_number),
		time: (j) => toMs(j.created_at),
		nothing: 'There are no FBO shipments in the chosen period, so there is nothing to show',
	},
	newReturn: {
		name: 'New Return',
		description: 'A new FBO or FBS return',
		path: '/v1/returns/list',
		list: 'returns',
		body: (now, options) => ({
			limit: 500,
			filter: {
				logistic_return_date: {
					time_from: windowStart(now, options),
					time_to: new Date(now).toISOString(),
				},
			},
		}),
		id: (j) => String(j.id),
		time: (j) => toMs(getPath(j, 'logistic.return_date')),
		nothing: 'There are no returns in the chosen period, so there is nothing to show',
	},
	newCancellationRequest: {
		name: 'New rFBS Cancellation Request',
		description: 'A buyer asked to cancel an rFBS shipment and it waits for your decision',
		path: '/v2/conditional-cancellation/list',
		list: 'result',
		body: () => ({ limit: 500, filters: { state: 'ON_APPROVAL' } }),
		id: (j) => String(j.cancellation_id),
		nothing: 'No cancellation request waits for a decision now, so there is nothing to show',
	},
	newDiscountRequest: {
		name: 'New Discount Request',
		description: 'A buyer asked for a discount on a product',
		path: '/v2/actions/discounts-task/list',
		list: 'tasks',
		body: () => ({ limit: 50, status: 'NEW' }),
		id: (j) => String(j.id),
		time: (j) => toMs(j.created_at),
		nothing: 'There are no new discount requests, so there is nothing to show',
	},
};

const PERIOD_EVENTS = ['newFbsShipment', 'newFboShipment', 'newReturn'];

/** Elements of an answer as candidates for the trigger. */
export function candidates(spec: EventSpec, answer: unknown, now: number): Candidate[] {
	const raw = getPath(answer, spec.list);
	const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as IDataObject[];
	return list.map((json) => ({ id: spec.id(json), t: spec.time?.(json) ?? now, json }));
}

export class OzonSellerPollTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Ozon Seller Poll Trigger',
		name: 'ozonSellerPollTrigger',
		icon: { light: 'file:../../icons/ozon.svg', dark: 'file:../../icons/ozon.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["event"]}}',
		description:
			'Starts the workflow on new Ozon reviews, questions, chat messages, shipments, returns and requests (checked by polling)',
		defaults: { name: 'Ozon Seller Poll Trigger' },
		polling: true,
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'ozonSellerApi', required: true }],
		properties: [
			{
				displayName: 'Event',
				name: 'event',
				type: 'options',
				noDataExpression: true,
				options: Object.entries(EVENTS)
					.map(([value, e]) => ({ name: e.name, value, description: e.description }))
					.sort((a, b) => a.name.localeCompare(b.name)),
				default: 'newReview',
			},
			{
				displayName:
					'Reviews need the Review Management or Premium Pro subscription, questions need Premium Plus. For chat messages, shipments and orders the Ozon Seller Trigger (push notifications) reacts instantly.',
				name: 'subscriptionNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Look Back (Days)',
						name: 'lookbackDays',
						type: 'number',
						typeOptions: { minValue: 1, maxValue: 90 },
						default: 7,
						description: 'How many days back each poll looks for shipments or returns',
						displayOptions: { show: { '/event': PERIOD_EVENTS } },
					},
				],
			},
		],
	};

	async poll(this: IPollFunctions): Promise<INodeExecutionData[][] | null> {
		const event = this.getNodeParameter('event') as string;
		const options = this.getNodeParameter('options', {}) as IDataObject;
		const spec = EVENTS[event];
		if (!spec) throw new NodeOperationError(this.getNode(), `Unknown event: ${event}`);
		const manual = this.getMode() === 'manual';
		const now = Date.now();
		// One request per poll: no waiting on 429 or 5xx, and advice about the poll interval.
		const answer = await ozonBody<unknown>(this, {
			path: spec.path,
			body: spec.body(now, options),
			retry: false,
			premium: spec.premium,
			rateLimitHint: POLL_RATE_HINT,
		});
		const found = candidates(spec, answer, now);

		if (manual) {
			if (found.length === 0) throw new NodeOperationError(this.getNode(), spec.nothing);
			const latest = found.reduce((a, b) => (b.t >= a.t ? b : a));
			return [[{ json: latest.json }]];
		}

		const state = stateFor(this.getWorkflowStaticData('node'), event);
		const fresh = pickNew(state, found, now);
		if (fresh.length === 0) return null;
		return [fresh.map((c) => ({ json: c.json }))];
	}
}
