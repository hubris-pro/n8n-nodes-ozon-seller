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
	'/v1/review/first-reviews-collection/product/list': { list: 'items' },
	'/v1/product/certificate/list': { list: 'result.certificates' },
	'/v1/assembly/fbs/posting/list': { list: 'postings' },
	'/v1/assembly/carriage/posting/list': { list: 'postings' },
	'/v2/returns/rfbs/list': { list: 'returns' },
	'/v1/warehouse/fbs/update/return-point/list': { list: 'points' },
	'/v1/warehouse/fbs/create/return-point/list': { list: 'points' },
	'/v3/supply-order/list': { list: 'order_ids', listKey: 'order_id' },
	'/v1/warehouse/invalid-products/get': { list: 'validation_results' },
	'/v3/finance/transaction/list': { list: 'result.operations' },
	'/v1/analytics/data': { list: 'result.data' },
	'/v1/analytics/product-queries': { list: 'items' },
	'/v1/analytics/product-queries/details': { list: 'queries' },
};
