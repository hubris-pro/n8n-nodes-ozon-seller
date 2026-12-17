// Hand-made decisions the OpenAPI documents cannot give: which node and resource an operation
// belongs to, human names of the key operations, and fixes of the automatic detection.

export const NODES = {
	ozonSeller: 'Products, prices, stocks, promotions, reviews, questions and buyer chat',
	ozonOrders: 'FBS, rFBS and FBO orders, shipping, returns and cancellations',
	ozonSupply: 'Warehouses, FBO and FBP supplies, cargo places and delivery areas',
	ozonFinance: 'Transactions, financial reports, analytics and invoices',
};

/** First matching rule wins. `name` is the resource name shown in the editor. */
export const RESOURCES = [
	// Ozon Seller
	{ node: 'ozonSeller', value: 'account', name: 'Account', paths: [/^\/v1\/roles$/, /^\/v1\/seller\//] },
	{ node: 'ozonSeller', value: 'sellerRating', name: 'Seller Rating', paths: [/^\/v1\/rating\//] },
	{ node: 'ozonSeller', value: 'notificationUrl', name: 'Push Notification URL', paths: [/^\/v1\/notification\//] },
	{ node: 'ozonSeller', value: 'category', name: 'Category', paths: [/^\/v1\/description-category\//, /^\/v1\/product\/placement-zone\//] },
	{ node: 'ozonSeller', value: 'barcode', name: 'Barcode', paths: [/^\/v1\/barcode\//] },
	{ node: 'ozonSeller', value: 'certificate', name: 'Certificate', paths: [/^\/v\d\/product\/certific/, /^\/v1\/brand\//] },
	{ node: 'ozonSeller', value: 'marking', name: 'Marking', paths: [/^\/v1\/product\/marking\//] },
	{
		node: 'ozonSeller',
		value: 'price',
		name: 'Price',
		paths: [
			/^\/v\d\/product\/import\/prices$/,
			/^\/v\d\/product\/info\/prices$/,
			/^\/v\d\/product\/action\/timer\//,
			/^\/v\d\/product\/info\/discounted$/,
			/^\/v\d\/product\/update\/discount$/,
			/^\/v\d\/product\/prices\/details$/,
		],
	},
	{
		node: 'ozonSeller',
		value: 'stock',
		name: 'Stock',
		paths: [
			/^\/v\d\/products\/stocks$/,
			/^\/v\d\/product\/info\/stocks$/,
			/^\/v\d\/product\/info\/warehouse\/stocks$/,
			/^\/v\d\/product\/info\/stocks-by-warehouse\//,
			/^\/v\d\/product\/digital\/stocks\/import$/,
		],
	},
	{ node: 'ozonSeller', value: 'product', name: 'Product', paths: [/^\/v\d\/products?\//] },
	{ node: 'ozonSeller', value: 'discountRequest', name: 'Discount Request', paths: [/^\/v\d\/actions\/discounts-task\//] },
	{ node: 'ozonSeller', value: 'ozonPromotion', name: 'Ozon Promotion', paths: [/^\/v\d\/actions(\/|$)/] },
	{ node: 'ozonSeller', value: 'sellerPromotion', name: 'Seller Promotion', paths: [/^\/v1\/seller-actions\//] },
	{ node: 'ozonSeller', value: 'pricingStrategy', name: 'Pricing Strategy', paths: [/^\/v1\/pricing-strategy\//] },
	{ node: 'ozonSeller', value: 'reviewCollection', name: 'Review Collection', paths: [/^\/v1\/review\/first-reviews-collection\//] },
	{ node: 'ozonSeller', value: 'review', name: 'Review', paths: [/^\/v\d\/review\//] },
	{ node: 'ozonSeller', value: 'question', name: 'Question', paths: [/^\/v1\/question\//] },
	{ node: 'ozonSeller', value: 'chat', name: 'Chat', paths: [/^\/v\d\/chat\//] },

	// Ozon Orders
	{ node: 'ozonOrders', value: 'pass', name: 'Pass', paths: [/^\/v1\/pass\//, /^\/v1\/carriage\/pass\//, /^\/v1\/return\/pass\//] },
	{ node: 'ozonOrders', value: 'fbsContainer', name: 'FBS Cargo Place', paths: [/^\/v1\/carriage\/container\//] },
	{
		node: 'ozonOrders',
		value: 'fbsAssembly',
		name: 'FBS Assembly',
		paths: [/^\/v\d\/posting\/fbs\/ship/, /^\/v\d\/fbs\/posting\/product\/exemplar\//, /^\/v1\/assembly\/fbs\//],
	},
	{
		node: 'ozonOrders',
		value: 'fbsShipment',
		name: 'FBS Shipment',
		paths: [
			/^\/v\d\/carriage\//,
			/^\/v\d\/posting\/fbs\/act\//,
			/^\/v\d\/posting\/fbs\/digital\/act\//,
			/^\/v1\/posting\/carriage-available\//,
			/^\/v1\/assembly\/carriage\//,
		],
	},
	{
		node: 'ozonOrders',
		value: 'rfbsDelivery',
		name: 'rFBS Delivery',
		paths: [/^\/v\d\/fbs\/posting\/(tracking-number|delivering|last-mile|delivered)/, /^\/v1\/posting\/fbs\/timeslot\//, /^\/v1\/posting\/cutoff\//],
	},
	{
		node: 'ozonOrders',
		value: 'fbsPosting',
		name: 'FBS Posting',
		paths: [/^\/v\d\/posting\/fbs\//, /^\/v\d\/posting\/multiboxqty\//, /^\/v1\/posting\/global\//, /^\/v1\/posting\/unpaid-legal\//],
	},
	{ node: 'ozonOrders', value: 'fboPosting', name: 'FBO Posting', paths: [/^\/v\d\/posting\/fbo\//] },
	{ node: 'ozonOrders', value: 'rfbsReturn', name: 'rFBS Return', paths: [/^\/v\d\/returns\/rfbs\//] },
	{ node: 'ozonOrders', value: 'returnShipment', name: 'Return Shipment', paths: [/^\/v1\/return\/giveout\//, /^\/v1\/returns\/company\//, /^\/v1\/return\/box\//] },
	{ node: 'ozonOrders', value: 'return', name: 'Return', paths: [/^\/v1\/returns\//] },
	{ node: 'ozonOrders', value: 'cancellation', name: 'rFBS Cancellation', paths: [/^\/v\d\/conditional-cancellation\//] },
	{ node: 'ozonOrders', value: 'digitalPosting', name: 'Digital Posting', paths: [/^\/v\d\/posting\/digital\//] },
	{ node: 'ozonOrders', value: 'receipt', name: 'Receipt', paths: [/^\/v1\/receipts\//] },
	{
		node: 'ozonOrders',
		value: 'logisticsOrder',
		name: 'Ozon Logistics Order',
		paths: [/^\/v\d\/order\//, /^\/v1\/posting\/(cancel|marks)/, /^\/v1\/cancel-reason\//],
	},
	{ node: 'ozonOrders', value: 'logisticsDelivery', name: 'Ozon Logistics Delivery', paths: [/^\/v\d\/delivery\//] },

	// Ozon Supply
	{ node: 'ozonSupply', value: 'fbsWarehouse', name: 'FBS Warehouse Setup', paths: [/^\/v1\/warehouse\/fbs\//] },
	{ node: 'ozonSupply', value: 'rfbsWarehouse', name: 'rFBS Warehouse Setup', paths: [/^\/v1\/warehouse\/(erfbs|rfbs)\//] },
	{ node: 'ozonSupply', value: 'deliveryPolygon', name: 'Delivery Polygon', paths: [/^\/v\d\/polygon\//] },
	{ node: 'ozonSupply', value: 'fboSupplyAct', name: 'FBO Supply Act', paths: [/^\/v1\/supply-order\/act\//] },
	{ node: 'ozonSupply', value: 'fboSupplyOrder', name: 'FBO Supply Order', paths: [/^\/v\d\/supply-order\//, /^\/v1\/supplier\//] },
	{
		node: 'ozonSupply',
		value: 'fboSupplyDraft',
		name: 'FBO Supply Draft',
		paths: [/^\/v\d\/draft\//, /^\/v\d\/cluster\//, /^\/v1\/warehouse\/fbo\//],
	},
	{
		node: 'ozonSupply',
		value: 'fboTransportCargo',
		name: 'FBO Transport Cargo Place',
		paths: [/^\/v1\/cargoes\/transport\//, /^\/v1\/cargoes\/label\/transport/, /^\/v1\/cargoes\/supplies\//],
	},
	{ node: 'ozonSupply', value: 'fboCargo', name: 'FBO Cargo Place', paths: [/^\/v\d\/cargoes/] },
	{ node: 'ozonSupply', value: 'fbpDraft', name: 'FBP Draft', paths: [/^\/v1\/fbp\/draft\//, /^\/v1\/fbp\/warehouse\//] },
	{ node: 'ozonSupply', value: 'fbpSupply', name: 'FBP Supply', paths: [/^\/v1\/fbp\//, /^\/v1\/posting\/fbp\//] },
	{ node: 'ozonSupply', value: 'removal', name: 'FBO Removal', paths: [/^\/v1\/removal\//] },
	{ node: 'ozonSupply', value: 'warehouse', name: 'Warehouse', paths: [/^\/v\d\/warehouse\//, /^\/v\d\/delivery-method\//] },

	// Ozon Finance
	{ node: 'ozonFinance', value: 'report', name: 'Report', paths: [/^\/v\d\/report\//, /^\/v1\/finance\/cash-flow-statement\//] },
	{ node: 'ozonFinance', value: 'finance', name: 'Finance', paths: [/^\/v\d\/finance\//] },
	{ node: 'ozonFinance', value: 'analytics', name: 'Analytics', paths: [/^\/v\d\/analytics\//] },
	{ node: 'ozonFinance', value: 'searchQuery', name: 'Search Query', paths: [/^\/v1\/search-queries\//] },
	{ node: 'ozonFinance', value: 'invoice', name: 'Invoice', paths: [/^\/v\d\/invoice\//] },
];

/** Older versions kept next to a newer one, because they do something the newer one does not. */
export const KEEP_PATHS = new Set([]);

/** Deprecated methods kept because Ozon gives no replacement yet. */
export const KEEP_DEPRECATED = new Set([]);

/** Methods left out on purpose (reason in the comment). */
export const EXCLUDE = new Set([]);

/** Words written in capitals or a fixed form in names. */
export const WORDS = {
	id: 'ID',
	ids: 'IDs',
	sku: 'SKU',
	skus: 'SKUs',
	fbs: 'FBS',
	fbo: 'FBO',
	fbp: 'FBP',
	rfbs: 'rFBS',
	erfbs: 'rFBS Express',
	vat: 'VAT',
	url: 'URL',
	urls: 'URLs',
	pdf: 'PDF',
	png: 'PNG',
	csv: 'CSV',
	api: 'API',
	gtin: 'GTIN',
	etgb: 'ETGB',
	ettn: 'eTTN',
	inn: 'INN',
	kpp: 'KPP',
	b2b: 'B2B',
	oauth: 'OAuth',
	utc: 'UTC',
	ozon: 'Ozon',
	qty: 'Quantity',
	dlv: 'Delivery',
	tpl: '3PL',
	rnp: 'RNP',
	imei: 'IMEI',
	isbn: 'ISBN',
	uin: 'UIN',
	rrp: 'RRP',
	dir: 'Direction',
};

/**
 * Per-operation fixes, by path:
 * - value, name, action: how the operation is called in the editor;
 * - list: path of the array in the answer that becomes the items (`''` = do not split);
 * - page: pagination override, `false` turns detection off;
 * - output: `{ kind: 'binary', ... }` for files;
 * - custom: name of a hand-written handler in the node.
 */
export const OPERATIONS = {
	// lists the detection cannot pick: the answer has other data next to the list
	'/v1/rating/index/fbs/posting/list': { list: 'errors' },
	'/v1/notification/list': { list: 'urls' },
	'/v1/return/giveout/list': { page: { lastIdFrom: 'giveout_id' } },
	// Ozon allows one request per minute here: wait between pages instead of failing on 429.
	'/v1/analytics/data': { list: 'result.data', page: { minIntervalMs: 60_000 } },
	'/v1/review/first-reviews-collection/product/list': { list: 'items' },
	'/v1/product/certificate/list': { list: 'result.certificates' },
	'/v1/assembly/fbs/posting/list': { list: 'postings' },
	'/v1/assembly/carriage/posting/list': { list: 'postings' },
	'/v2/returns/rfbs/list': { list: 'returns' },
	'/v1/warehouse/fbs/update/return-point/list': { list: 'points' },
	'/v1/warehouse/fbs/create/return-point/list': { list: 'points' },
	'/v3/supply-order/list': { list: 'order_ids', listKey: 'order_id' },
	'/v1/warehouse/invalid-products/get': { list: 'validation_results' },
	'/v1/analytics/product-queries': { list: 'items' },
	'/v1/analytics/product-queries/details': { list: 'queries' },
	// Documented as an object, but Ozon answers "unexpected token {" unless it is a list.
	'/v1/warehouse/erfbs/aggregator/create': { asList: ['delivery_method.delivery_costs'] },
	'/v1/warehouse/erfbs/aggregator/delivery-method/update': { asList: ['delivery_costs'] },
	// Documented as multipart, but Ozon parses the body as JSON (the file goes as base64).
	'/v1/receipts/upload': { json: true },
	// limit and offset work only with group = SELLER: no paging, both stay in Additional Fields.
	'/v1/analytics/category/comparison': { page: false },
};

/** Names of the operations people use most, in n8n's usual words. */
const NAMED = {
	'/v1/roles': ['getRoles', 'Get Key Roles', 'Get the roles and expiry of the API key'],
	'/v1/seller/info': ['getInfo', 'Get Info', 'Get seller account info'],

	'/v2/review/list': ['getAll', 'Get Many', 'Get many reviews'],
	'/v2/review/info': ['get', 'Get', 'Get a review'],
	'/v2/review/count': ['count', 'Count by Status', 'Count reviews by status'],
	'/v2/review/change-status': ['changeStatus', 'Change Status', 'Change the status of reviews'],
	'/v1/review/comment/create': ['reply', 'Reply', 'Reply to a review'],
	'/v1/review/comment/list': ['getComments', 'Get Comments', 'Get the comments of a review'],
	'/v2/review/comment/delete': ['deleteComment', 'Delete Comment', 'Delete a review comment'],

	'/v1/question/list': ['getAll', 'Get Many', 'Get many questions'],
	'/v1/question/info': ['get', 'Get', 'Get a question'],
	'/v1/question/count': ['count', 'Count by Status', 'Count questions by status'],
	'/v1/question/change-status': ['changeStatus', 'Change Status', 'Change the status of questions'],
	'/v1/question/answer/create': ['answer', 'Answer', 'Answer a question'],
	'/v1/question/answer/list': ['getAnswers', 'Get Answers', 'Get the answers to a question'],
	'/v1/question/answer/delete': ['deleteAnswer', 'Delete Answer', 'Delete an answer to a question'],
	'/v1/question/top-sku': ['getTopProducts', 'Get Top Products', 'Get products with the most questions'],

	'/v3/chat/list': ['getAll', 'Get Many', 'Get many chats'],
	'/v3/chat/history': ['getHistory', 'Get History', 'Get the message history of a chat'],
	'/v1/chat/send/message': ['sendMessage', 'Send Message', 'Send a message to a chat'],
	'/v1/chat/send/file': ['sendFile', 'Send File', 'Send a file to a chat'],
	'/v1/chat/start': ['start', 'Start', 'Start a chat with a buyer'],
	'/v2/chat/read': ['markAsRead', 'Mark as Read', 'Mark chat messages as read'],

	'/v3/product/list': ['getAll', 'Get Many', 'Get many products'],
	'/v3/product/info/list': ['getDetails', 'Get Details', 'Get product details by IDs'],
	'/v4/product/info/attributes': ['getAttributes', 'Get Attributes', 'Get product attributes'],
	'/v1/product/info/description': ['getDescription', 'Get Description', 'Get a product description'],
	'/v3/product/import': ['upsert', 'Create or Update', 'Create or update products'],
	'/v1/product/import/info': ['getImportStatus', 'Get Import Status', 'Get the status of a product import'],
	'/v1/product/import-by-sku': ['createBySku', 'Create by SKU', 'Create products by Ozon SKU'],
	'/v1/product/attributes/update': ['updateAttributes', 'Update Attributes', 'Update product attributes'],
	'/v2/product/pictures/import': ['updateImages', 'Update Images', 'Upload or update product images'],
	'/v2/product/pictures/info': ['getImages', 'Get Images', 'Get product images'],
	'/v1/product/archive': ['archive', 'Archive', 'Move products to the archive'],
	'/v1/product/unarchive': ['unarchive', 'Unarchive', 'Return products from the archive'],
	'/v2/products/delete': ['delete', 'Delete', 'Delete archived products that have no SKU'],
	'/v1/product/rating-by-sku': ['getContentRating', 'Get Content Rating', 'Get the content rating of products'],
	'/v1/product/update/offer-id': ['changeOfferIds', 'Change Offer IDs', 'Change the offer IDs of products'],
	'/v4/product/info/limit': ['getLimits', 'Get Limits', 'Get product range and update limits'],

	'/v5/product/info/prices': ['getAll', 'Get Many', 'Get many product prices'],
	'/v1/product/import/prices': ['update', 'Update', 'Update product prices'],

	'/v4/product/info/stocks': ['getAll', 'Get Many', 'Get many product stocks'],
	'/v2/products/stocks': ['update', 'Update', 'Update stocks in FBS and rFBS warehouses'],
	'/v2/product/info/stocks-by-warehouse/fbs': ['getByFbsWarehouse', 'Get by FBS Warehouse', 'Get stocks by FBS and rFBS warehouse'],
	'/v1/product/info/stocks-by-warehouse/fbo': ['getByFboWarehouse', 'Get by FBO Warehouse', 'Get stocks by Ozon warehouse'],

	'/v4/posting/fbs/list': ['getAll', 'Get Many', 'Get many FBS and rFBS shipments'],
	'/v4/posting/fbs/unfulfilled/list': ['getUnprocessed', 'Get Unprocessed', 'Get unprocessed FBS and rFBS shipments'],
	'/v3/posting/fbs/get': ['get', 'Get', 'Get an FBS or rFBS shipment'],
	'/v2/posting/fbs/get-by-barcode': ['getByBarcode', 'Get by Barcode', 'Get a shipment by its barcode'],
	'/v2/posting/fbs/cancel': ['cancel', 'Cancel', 'Cancel a shipment'],
	'/v2/posting/fbs/cancel-reason/list': ['getCancelReasons', 'Get Cancel Reasons', 'Get the reasons to cancel shipments'],
	'/v2/posting/fbs/package-label': ['getLabels', 'Get Labels', 'Get shipment labels as a PDF file'],
	'/v3/posting/fbs/package-label/create': ['createLabelTask', 'Create Label Task', 'Create a task to generate shipment labels'],
	'/v2/posting/fbs/package-label/get': ['getLabelTask', 'Get Label Task', 'Get the label file of a label task'],

	'/v3/posting/fbo/list': ['getAll', 'Get Many', 'Get many FBO shipments'],
	'/v2/posting/fbo/get': ['get', 'Get', 'Get an FBO shipment'],

	'/v2/warehouse/list': ['getAll', 'Get Many', 'Get many FBS and rFBS warehouses'],

	'/v1/finance/accrual/by-day': ['getAccrualsByDay', 'Get Accruals by Day', 'Get accruals for a day'],
	'/v1/finance/accrual/postings': ['getAccrualsByShipment', 'Get Accruals by Shipment', 'Get accruals for shipments'],
	'/v1/finance/accrual/types': ['getAccrualTypes', 'Get Accrual Types', 'Get the directory of accrual types'],
	'/v1/report/info': ['get', 'Get', 'Get a report and its file'],
	'/v1/report/list': ['getAll', 'Get Many', 'Get many reports'],
};
for (const [path, [value, name, action]] of Object.entries(NAMED)) {
	OPERATIONS[path] = { ...(OPERATIONS[path] ?? {}), value, name, action };
}

/** Answers with a file: as base64 in the JSON, or as a link to download. */
const FILES = {
	'/v1/carriage/container/document/get': { base64Path: 'file_content', mime: 'application/pdf', fileName: 'cargo-documents.pdf' },
	'/v1/carriage/container/label/get': { base64Path: 'content.file_content', mime: 'application/pdf', fileName: 'cargo-labels.pdf' },
	'/v1/carriage/act-discrepancy/pdf': { base64Path: 'content', mime: 'application/pdf', fileName: 'discrepancy-act.pdf' },
	'/v1/receipts/get': { base64Path: 'content', mime: 'application/pdf', fileName: 'receipt.pdf' },
	'/v2/posting/fbs/package-label/get': { urlPath: 'file_url', mime: 'application/pdf', fileName: 'labels.pdf' },
	'/v1/report/info': { urlPath: 'result.file', mime: 'application/octet-stream', fileName: 'report' },
	'/v1/seller-actions/voucher/get': { urlPath: 'file', mime: 'text/csv', fileName: 'promo-codes.csv' },
	'/v1/cargoes-label/get': { urlPath: 'result.file_url', mime: 'application/pdf', fileName: 'cargo-labels.pdf' },
	'/v1/cargoes/label/transport/status': { urlPath: 'result.file_url', mime: 'application/pdf', fileName: 'transport-labels.pdf' },
	'/v1/cargoes/label/transport-by-order/status': { urlPath: 'result.file_url', mime: 'application/pdf', fileName: 'transport-labels.pdf' },
	'/v1/fbp/act-from/get': { urlPath: 'cdn_url', mime: 'application/pdf', fileName: 'acceptance-act.pdf' },
	'/v1/fbp/label/get': { urlPath: 'label_url', mime: 'application/pdf', fileName: 'supply-labels.pdf' },
	'/v1/fbp/act-to/get': { urlPath: 'label_url', mime: 'application/pdf', fileName: 'waybill.pdf' },
};
for (const [path, output] of Object.entries(FILES)) {
	OPERATIONS[path] = { ...(OPERATIONS[path] ?? {}), output: { kind: 'binary', ...output } };
}

// The file to send comes from an input binary field, not from base64 typed by hand.
OPERATIONS['/v1/chat/send/file'] = { ...OPERATIONS['/v1/chat/send/file'], omit: ['base64_content', 'name'], custom: 'sendFile' };

// Report creation waits for the report and downloads it (see nodes/OzonFinance/handlers.ts).
for (const path of [
	'/v1/report/products/create',
	'/v2/report/returns/create',
	'/v1/report/postings/create',
	'/v1/report/discounted/create',
	'/v1/report/warehouse/stock',
	'/v1/report/placement/by-products/create',
	'/v1/report/placement/by-supplies/create',
	'/v1/report/marked-products-sales/create',
	'/v1/report/finance/realization/number/create',
	'/v1/report/finance/realization/number/posting/create',
]) {
	OPERATIONS[path] = { ...(OPERATIONS[path] ?? {}), custom: 'createReport' };
}

/**
 * Fields Ozon does not mark as required although the method does nothing without them: shown at
 * once instead of hidden in Additional Fields.
 */
const REQUIRE = {
	'/v1/product/import/prices': ['prices'],
	'/v1/product/digital/stocks/import': ['stocks'],
	'/v1/product/import-by-sku': ['items'],
	'/v3/product/import': ['items'],
	'/v1/product/attributes/update': ['items'],
	'/v2/product/pictures/import': ['items'],
	'/v2/review/change-status': ['review_ids', 'status'],
	'/v1/product/action/timer/update': ['product_ids'],
	'/v1/product/certificate/bind': ['certificate_id'],
	'/v1/product/certificate/unbind': ['certificate_id'],
	'/v1/warehouse/rfbs/pause': ['warehouse_id'],
	'/v1/warehouse/rfbs/unpause': ['warehouse_id'],
	'/v1/posting/digital/codes/upload': ['posting_number', 'exemplars_by_sku'],
	'/v2/cargoes/delete': ['supply_id', 'transport_cargo_deletion_type'],
	// "PostOfficeZipcode: value length must be 6 runes" also when the return goes by courier.
	'/v1/warehouse/erfbs/non-integrated/create': ['delivery_method.return_settings.post_office_zipcode'],
	'/v1/warehouse/erfbs/aggregator/create': ['delivery_method.return_settings.post_office_zipcode'],
	'/v1/warehouse/erfbs/non-integrated/delivery-method/update': ['return_settings.post_office_zipcode'],
	'/v1/cargoes/transport/bind': ['supply_id'],
	// Ozon answers "must contain between 1 and N items" / "must be greater than 0" without them.
	'/v2/actions/candidates': ['action_id'],
	'/v2/actions/products': ['action_id'],
	'/v1/product/action/timer/status': ['product_ids'],
	'/v1/carriage/container/label/get': ['container_ids'],
	'/v1/carriage/container/task/info': ['task_id'],
	'/v1/cargoes/transport/create/status': ['operation_id'],
	'/v1/cargoes/label/transport/status': ['operation_id'],
	'/v1/delivery/point/info': ['map_point_ids'],
	'/v1/warehouse/ozon/list': ['warehouse_types'],
	'/v1/carriage/container/list': ['sort_dir'],
	'/v1/assembly/carriage/posting/list': ['filter.cutoff_from', 'filter.cutoff_to'],
	'/v1/assembly/carriage/product/list': ['filter.cutoff_from', 'filter.cutoff_to'],
	'/v3/posting/fbo/list': ['filter.since', 'filter.to'],
	'/v2/posting/digital/list': ['filter.since', 'filter.to'],
	'/v1/posting/fbp/list': ['filter.since', 'filter.to'],
	'/v1/warehouse/fbs/create/drop-off/list': ['coordinates.latitude', 'coordinates.longitude'],
	'/v4/posting/fbs/ship/package': ['products'],
	'/v1/report/marked-products-sales/create': ['date.from', 'date.to'],
	'/v1/report/finance/realization/number/create': ['number'],
	'/v1/report/finance/realization/number/posting/create': ['number'],
	// "ActionParameters: value is required": the object, with only the values to change inside.
	'/v1/seller-actions/update/voucher': ['action_id', 'action_parameters'],
	'/v1/seller-actions/update/discount-with-condition': ['action_id', 'action_parameters'],
	'/v1/seller-actions/update/discount': ['action_id', 'action_parameters'],
	'/v1/seller-actions/update/installment': ['action_id', 'action_parameters'],
	'/v1/seller-actions/update/multi-level-discount': ['action_id', 'action_parameters'],
};
for (const [path, fields] of Object.entries(REQUIRE)) {
	OPERATIONS[path] = { ...(OPERATIONS[path] ?? {}), require: fields };
}
