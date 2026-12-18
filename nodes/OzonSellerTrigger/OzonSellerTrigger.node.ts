import type {
	IDataObject,
	IHookFunctions,
	INodeType,
	INodeTypeDescription,
	IWebhookFunctions,
	IWebhookResponseData,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError, sleep } from 'n8n-workflow';
import { version as APP_VERSION } from '../../package.json';
import { ozonBody } from '../shared/api';
import { isOzonAddress, requestAddress } from './lib/ip';

/** Push notification types a URL can subscribe to (from /v1/notification/set). */
export const EVENTS = [
	{ name: 'Chat Closed', value: 'TYPE_CHAT_CLOSED', description: 'A chat was closed' },
	{
		name: 'Chat Message Edited',
		value: 'TYPE_UPDATE_MESSAGE',
		description: 'A message in a chat was edited',
	},
	{
		name: 'Chat Message Read',
		value: 'TYPE_MESSAGE_READ',
		description: 'A buyer or support read your message',
	},
	{
		name: 'FBO Shipment Cancelled',
		value: 'TYPE_FBO_POSTING_CANCELLED',
		description: 'An FBO shipment was cancelled',
	},
	{
		name: 'FBO Shipment Delivery Date Changed',
		value: 'TYPE_FBO_POSTING_DELIVERY_DATE_CHANGED',
		description: 'The delivery date of an FBO shipment changed',
	},
	{
		name: 'FBO Shipment Status Changed',
		value: 'TYPE_FBO_POSTING_STATE_CHANGED',
		description: 'The status of an FBO shipment changed',
	},
	{
		name: 'FBO Stock Changed',
		value: 'TYPE_FBO_STOCKS_CHANGED',
		description: 'Stock changed in Ozon warehouses',
	},
	{ name: 'New Chat Message', value: 'TYPE_NEW_MESSAGE', description: 'A new message in a chat' },
	{ name: 'New FBO Shipment', value: 'TYPE_FBO_POSTING_NEW', description: 'A new FBO shipment' },
	{ name: 'New Order', value: 'TYPE_ORDER_NEW', description: 'A new Ozon Logistics order' },
	{ name: 'New Shipment', value: 'TYPE_NEW_POSTING', description: 'A new FBS or rFBS shipment' },
	{
		name: 'Order Cancelled',
		value: 'TYPE_ORDER_CANCELLED',
		description: 'An Ozon Logistics order was cancelled',
	},
	{
		name: 'Order Status Changed',
		value: 'TYPE_ORDER_STATE_CHANGED',
		description: 'The status of an Ozon Logistics order changed',
	},
	{
		name: 'Product Created',
		value: 'TYPE_CREATE_ITEM',
		description: 'A product was created, or its creation failed',
	},
	{
		name: 'Product Created or Updated',
		value: 'TYPE_CREATE_OR_UPDATE_ITEM',
		description: 'A product was created or updated, or processing failed',
	},
	{
		name: 'Product Updated',
		value: 'TYPE_UPDATE_ITEM',
		description: 'A product was updated, or its update failed',
	},
	{
		name: 'Shipment Cancelled',
		value: 'TYPE_POSTING_CANCELLED',
		description: 'An FBS or rFBS shipment was cancelled',
	},
	{
		name: 'Shipment Cutoff Date Changed',
		value: 'TYPE_CUTOFF_DATE_CHANGED',
		description: 'The date by which to ship changed',
	},
	{
		name: 'Shipment Delivery Date Changed',
		value: 'TYPE_DELIVERY_DATE_CHANGED',
		description: 'The delivery date of a shipment changed',
	},
	{
		name: 'Shipment Status Changed',
		value: 'TYPE_STATE_CHANGED',
		description: 'The status of an FBS or rFBS shipment changed',
	},
	{
		name: 'Stock Changed',
		value: 'TYPE_STOCKS_CHANGED',
		description: 'Stock changed in your warehouses',
	},
];

const PING = 'TYPE_PING';
const APP_NAME = 'n8n-nodes-ozon-seller';

interface Endpoint {
	id: number;
	url: string;
	types: string[];
	/** False when the seller, Ozon (unavailable URL) or Ozon staff switched the URL off. */
	enabled?: boolean;
	disableReason?: string;
	reasonDetails?: string;
}

interface PushType {
	type?: string;
	seller_endpoint?: { id?: number | string; url?: string };
}

const typeName = (type: string) => EVENTS.find((e) => e.value === type)?.name ?? type;

/** Types of a URL from /v1/notification/list: plain strings or `{ type }` objects. */
function typesOf(raw: unknown): string[] {
	if (!Array.isArray(raw)) return [];
	return raw
		.map((t) => (typeof t === 'string' ? t : String((t as IDataObject)?.type ?? '')))
		.filter(Boolean);
}

export async function listEndpoints(ctx: IHookFunctions): Promise<Endpoint[]> {
	const endpoints: Endpoint[] = [];
	for (let offset = 0; offset < 1000; offset += 100) {
		const answer = await ozonBody<IDataObject>(ctx, {
			path: '/v1/notification/list',
			body: { limit: 100, offset },
		});
		const urls = (answer.urls as IDataObject[] | undefined) ?? [];
		for (const u of urls) {
			endpoints.push({
				id: Number(u.id),
				url: String(u.url ?? ''),
				types: typesOf(u.types),
				enabled: u.enable !== false,
				disableReason: u.disable_reason ? String(u.disable_reason) : undefined,
				reasonDetails: u.reason_details ? String(u.reason_details) : undefined,
			});
		}
		if (urls.length < 100) break;
	}
	return endpoints;
}

/** Ozon shows a new or deleted URL in its list only after a few seconds. */
export const LIST_DELAYS_MS = [1000, 2000, 4000, 8000];

/** The endpoint `match` finds once Ozon's list shows it (or still shows it), waiting out the delay. */
export async function waitForEndpoint(
	ctx: IHookFunctions,
	match: (endpoint: Endpoint) => boolean,
): Promise<Endpoint | undefined> {
	for (let attempt = 0; ; attempt++) {
		const found = (await listEndpoints(ctx)).find(match);
		if (found || attempt >= LIST_DELAYS_MS.length) return found;
		await sleep(LIST_DELAYS_MS[attempt]);
	}
}

const isNotFound = (error: unknown) =>
	error instanceof NodeApiError &&
	(error.httpCode === '404' || /not found|не найден/i.test(error.message ?? ''));

/** Which URL each notification type goes to now. */
export async function typeOwners(ctx: IHookFunctions): Promise<Map<string, Endpoint>> {
	const answer = await ozonBody<IDataObject>(ctx, {
		path: '/v1/notification/push-type/list',
		body: {},
	});
	const owners = new Map<string, Endpoint>();
	for (const t of (answer.types as PushType[] | undefined) ?? []) {
		const endpoint = t.seller_endpoint;
		if (t.type && endpoint?.url) {
			owners.set(t.type, { id: Number(endpoint.id), url: endpoint.url, types: [] });
		}
	}
	return owners;
}

/** The other webhook URL of the same trigger: n8n serves tests at /webhook-test/, production at /webhook/. */
export function siblingUrl(url: string): string {
	return url.includes('/webhook-test/')
		? url.replace('/webhook-test/', '/webhook/')
		: url.replace('/webhook/', '/webhook-test/');
}

/** Types of `wanted` that another URL receives now, with that URL. */
export function conflicts(
	wanted: string[],
	owners: Map<string, Endpoint>,
	ownUrl: string,
): Array<{ type: string; endpoint: Endpoint }> {
	return wanted
		.map((type) => ({ type, endpoint: owners.get(type) }))
		.filter(
			(c): c is { type: string; endpoint: Endpoint } => !!c.endpoint && c.endpoint.url !== ownUrl,
		);
}

export class OzonSellerTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Ozon Seller Trigger',
		name: 'ozonSellerTrigger',
		icon: { light: 'file:../../icons/ozon.svg', dark: 'file:../../icons/ozon.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["events"].join(", ")}}',
		// n8n lists this trigger and the Ozon Seller node as one entry with this description: it names both.
		description:
			'Manage products, prices, stocks, promotions, orders, supplies, finances, reviews and buyer chat on Ozon, and start workflows on Ozon push notifications',
		defaults: { name: 'Ozon Seller Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [{ name: 'ozonSellerApi', required: true }],
		webhooks: [
			{
				name: 'default',
				httpMethod: 'POST',
				responseMode: 'onReceived',
				path: 'webhook',
			},
		],
		properties: [
			{
				displayName:
					'Ozon sends each notification type to one URL only. If a type already goes to another service (for example a CRM), activating this trigger fails unless "Take Over Events" is on. Events taken over are not given back when the trigger is switched off.',
				name: 'ownershipNotice',
				type: 'notice',
				default: '',
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				options: EVENTS,
				default: ['TYPE_NEW_MESSAGE'],
				description: 'Notifications that start the workflow',
			},
			{
				displayName: 'Options',
				name: 'options',
				type: 'collection',
				placeholder: 'Add Option',
				default: {},
				options: [
					{
						displayName: 'Take Over Events',
						name: 'takeOver',
						type: 'boolean',
						default: false,
						description:
							'Whether to move the chosen events here from another URL that receives them now. The other service stops getting them.',
					},
					{
						displayName: 'Only Ozon IP Addresses',
						name: 'checkIp',
						type: 'boolean',
						default: false,
						description:
							'Whether to ignore requests that do not come from the IP addresses Ozon sends notifications from. Behind a reverse proxy, n8n must be set up to see the real client address (N8N_PROXY_HOPS).',
					},
				],
			},
		],
	};

	webhookMethods = {
		default: {
			async checkExists(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const wanted = [...(this.getNodeParameter('events') as string[])].sort();
				const own = (await listEndpoints(this)).find((e) => e.url === url);
				if (!own) return false;
				this.getWorkflowStaticData('node').endpointId = own.id;
				// A URL Ozon switched off (n8n was unreachable, for example) must be set up again.
				if (own.enabled === false) return false;
				return JSON.stringify([...own.types].sort()) === JSON.stringify(wanted);
			},

			async create(this: IHookFunctions): Promise<boolean> {
				const url = this.getNodeWebhookUrl('default') as string;
				const wanted = this.getNodeParameter('events') as string[];
				const options = this.getNodeParameter('options', {}) as IDataObject;
				if (!wanted.length) {
					throw new NodeOperationError(this.getNode(), 'Choose at least one event');
				}
				const taken = conflicts(wanted, await typeOwners(this), url);
				const ownOther = taken.filter((c) => c.endpoint.url === siblingUrl(url));
				if (ownOther.length) {
					// Never move events away from this workflow's own production URL for a test run.
					throw new NodeOperationError(
						this.getNode(),
						'This workflow is active and already receives these events',
						{
							description:
								'Ozon sends each event to one URL, and the production URL of this workflow has them now. Deactivate the workflow to listen for test events, or test with other events.',
						},
					);
				}
				if (taken.length && options.takeOver !== true) {
					throw new NodeOperationError(this.getNode(), 'Some events already go to another URL', {
						description: `${taken
							.map((c) => `${typeName(c.type)} → ${c.endpoint.url}`)
							.join(
								'\n',
							)}\nOzon sends each event to one URL. Turn on "Take Over Events" to move them here (the other service stops getting them), or choose other events.`,
					});
				}
				const endpoints = await listEndpoints(this);
				const own = endpoints.find((e) => e.url === url);
				if (own?.enabled === false && own.disableReason === 'ADMIN') {
					throw new NodeOperationError(
						this.getNode(),
						'Ozon staff switched off notifications to this URL',
						{
							description:
								`${own.reasonDetails ?? ''}\nContact Ozon seller support to switch it on again.`.trim(),
						},
					);
				}

				// Take the events from other URLs first: Ozon may refuse an event another URL still has.
				const touched: Endpoint[] = [];
				for (const { type, endpoint } of taken) {
					const other = endpoints.find((e) => e.id === endpoint.id);
					if (!other) continue;
					if (!touched.includes(other))
						touched.push({ ...other, types: [...other.types] } as Endpoint);
					other.types = other.types.filter((t) => t !== type);
				}
				for (const before of touched) {
					const other = endpoints.find((e) => e.id === before.id) as Endpoint;
					// A URL left without events is switched off instead of being sent an empty list.
					await ozonBody(this, {
						path: other.types.length ? '/v1/notification/update' : '/v1/notification/enable',
						body: other.types.length
							? { id: other.id, url: other.url, types: other.types }
							: { id: other.id, enabled: false },
						write: true,
					});
				}

				let failure: Error | undefined;
				try {
					if (own) {
						await ozonBody(this, {
							path: '/v1/notification/update',
							body: { id: own.id, url, types: wanted },
							write: true,
						});
						if (own.enabled === false) {
							await ozonBody(this, {
								path: '/v1/notification/enable',
								body: { id: own.id, enabled: true },
								write: true,
							});
						}
						this.getWorkflowStaticData('node').endpointId = own.id;
					} else {
						await ozonBody(this, {
							path: '/v1/notification/set',
							body: { url, types: wanted },
							write: true,
						});
						// Keep the id for the deactivation: the list may not show the URL for a few seconds.
						const created = await waitForEndpoint(this, (e) => e.url === url);
						if (created) this.getWorkflowStaticData('node').endpointId = created.id;
					}
				} catch (error) {
					failure = error as Error;
				}
				if (failure) {
					// Give the other URLs their events back, so a failed activation takes nothing away.
					for (const before of touched) {
						await ozonBody(this, {
							path: '/v1/notification/update',
							body: { id: before.id, url: before.url, types: before.types },
							write: true,
						}).catch(() => undefined);
						if (
							before.enabled !== false &&
							!(endpoints.find((e) => e.id === before.id) as Endpoint).types.length
						) {
							await ozonBody(this, {
								path: '/v1/notification/enable',
								body: { id: before.id, enabled: true },
								write: true,
							}).catch(() => undefined);
						}
					}
					throw failure instanceof NodeApiError
						? failure
						: new NodeOperationError(this.getNode(), failure);
				}
				return true;
			},

			async delete(this: IHookFunctions): Promise<boolean> {
				const data = this.getWorkflowStaticData('node');
				const url = this.getNodeWebhookUrl('default') as string;
				const stored = data.endpointId as number | undefined;
				// Without a stored id, wait for the list: a URL set a moment ago may not be listed yet.
				const id = stored ?? (await waitForEndpoint(this, (e) => e.url === url))?.id;
				if (id !== undefined) {
					try {
						await ozonBody(this, {
							path: '/v1/notification/delete',
							body: { id },
							write: true,
						});
					} catch (error) {
						// Already gone: the user may have removed the URL in the seller account.
						if (!isNotFound(error)) {
							throw error instanceof NodeApiError
								? error
								: new NodeOperationError(this.getNode(), error as Error);
						}
					}
				}
				delete data.endpointId;
				return true;
			},
		},
	};

	async webhook(this: IWebhookFunctions): Promise<IWebhookResponseData> {
		const req = this.getRequestObject();
		const res = this.getResponseObject();
		const options = this.getNodeParameter('options', {}) as IDataObject;
		if (options.checkIp === true && !isOzonAddress(requestAddress(req))) {
			res
				.status(403)
				.json({ error: { code: 'ERROR_UNKNOWN', message: 'forbidden', details: null } });
			return { noWebhookResponse: true };
		}
		const body = (this.getBodyData() ?? {}) as IDataObject;
		const type = String(body.message_type ?? '');
		if (type === PING) {
			res
				.status(200)
				.json({ version: APP_VERSION, name: APP_NAME, time: new Date().toISOString() });
			return { noWebhookResponse: true };
		}
		res.status(200).json({ result: true });
		const events = this.getNodeParameter('events') as string[];
		if (!events.includes(type)) return { noWebhookResponse: true };
		return {
			noWebhookResponse: true,
			workflowData: [[{ json: { event: type, receivedAt: new Date().toISOString(), ...body } }]],
		};
	}
}
