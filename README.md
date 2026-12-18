# n8n-nodes-ozon-seller

[Русская версия](README.ru.md)

n8n community nodes for the [Ozon Seller API](https://docs.ozon.ru/api/seller/en/). They cover the whole API a seller can use (451 methods): products and content, prices, stocks, promotions, reviews, questions, buyer chat, FBS, rFBS and FBO orders, labels and shipping documents, returns, supplies, warehouses, finance, reports and analytics. A webhook trigger reacts to Ozon push notifications, and a polling trigger watches reviews, questions and other lists that Ozon does not push.

Every node works on its own in a workflow and as a tool of the n8n AI Agent.

- [Installation](#installation)
- [Credentials](#credentials)
- [Nodes](#nodes)
- [Triggers](#triggers)
- [API key roles](#api-key-roles)
- [Subscriptions and limits](#subscriptions-and-limits)
- [Examples](#examples)
- [Request label](#request-label)
- [Compatibility](#compatibility)

## Installation

In n8n open **Settings → Community Nodes → Install**, enter `n8n-nodes-ozon-seller` and confirm. See the [n8n guide](https://docs.n8n.io/integrations/community-nodes/installation/).

## Credentials

The nodes use one credential, **Ozon Seller API**:

1. In the Ozon seller account open **Settings → Seller API**.
2. Copy the **Client ID**.
3. Click **Generate key**, name it and give it the roles your workflows need (see [API key roles](#api-key-roles)). The Admin role covers every method. For the purpose choose an external service and enter its name (see [Request label](#request-label)).
4. Copy the key. Ozon shows it only once, and it works for 3 months. Then generate a new one and update the credential.

The credential test calls `/v1/roles`, which works with a key of any role.

## Nodes

| Node | What it does | Resources |
| --- | --- | --- |
| **Ozon Seller** | Products and buyers | Account, Barcode, Category, Certificate, Chat, Discount Request, Marking, Ozon Promotion, Price, Pricing Strategy, Product, Push Notification URL, Question, Review, Review Collection, Seller Promotion, Seller Rating, Stock |
| **Ozon Orders** | Orders and shipping | Digital Posting, FBO Posting, FBS Assembly, FBS Cargo Place, FBS Posting, FBS Shipment, Ozon Logistics Delivery, Ozon Logistics Order, Pass, Receipt, Return, Return Shipment, rFBS Cancellation, rFBS Delivery, rFBS Return |
| **Ozon Supply** | Warehouses and supplies | Delivery Polygon, FBO Cargo Place, FBO Removal, FBO Supply Act, FBO Supply Draft, FBO Supply Order, FBO Transport Cargo Place, FBP Draft, FBP Supply, FBS Warehouse Setup, rFBS Warehouse Setup, Warehouse |
| **Ozon Finance** | Money and numbers | Analytics, Finance, Invoice, Report, Search Query |

How the nodes behave:

- **Lists** return one item per element. Paginated methods have **Return All** and **Limit**; the node follows Ozon's cursors, `last_id`, offsets and pages itself and respects the page sizes each method accepts.
- **Fields** follow the Ozon documentation. Required ones are shown at once; optional ones are in **Additional Fields**, **Filters** and similar collections. Lists of IDs take comma-separated values. Dates without a time zone are read in the workflow time zone and sent to Ozon in UTC. Deeply nested structures (for example product attributes) take JSON; the field description shows an example.
- **Files** become binary data: FBS labels, acts and waybills, receipts, return barcodes, cargo place documents. When Ozon answers with a link (label tasks, reports, promo codes, cargo labels), **Download File** fetches the file.
- **Reports** (Ozon Finance → Report → any "create" method) wait until Ozon has generated the report and download it. Turn off **Wait for Report** to get only the report code.
- **Chat → Send File** takes the file from an input binary field.
- **Errors** say what to do: a missing key role, a blocked account, a required subscription, a rate limit and when to retry. Requests that only read are repeated after a server error or a short rate-limit wait; requests that change data are never repeated.

The node descriptions come from the official Ozon Seller API documents (OpenAPI, 17 December 2026). Deprecated methods are left out when Ozon has a newer version, and so are methods Ozon has already turned off (for example the old transaction list: use Finance → accruals instead).

## Triggers

**Ozon Seller Trigger** starts the workflow on Ozon push notifications: new chat messages (and edits, reads, closed chats), new, cancelled and changed FBS/rFBS and FBO shipments, Ozon Logistics orders, created and updated products, stock changes.

- On activation the trigger registers its URL in the seller account through the Ozon API and removes it on deactivation. n8n must be reachable from the internet over HTTPS.
- Ozon sends each notification type to one URL only. If a chosen type already goes to another service (for example a CRM), activation fails and names that URL. Turn on **Take Over Events** to move the types here; the other service then stops getting them.
- Ozon does not sign notifications. The webhook URL contains a random ID; you can also turn on **Only Ozon IP Addresses** (195.34.21.0/24, 185.73.192.0/22, 91.223.93.0/24). Behind a reverse proxy set `N8N_PROXY_HOPS` so n8n sees the real address.
- The trigger answers Ozon's connection check (`TYPE_PING`) and every notification at once, as Ozon requires.

**Ozon Seller Poll Trigger** checks Ozon on a schedule for: new reviews, new questions, chats with new messages, new FBS and FBO shipments, new returns, rFBS cancellation requests waiting for a decision, new discount requests. The first check after activation only remembers what is already there. A manual run shows the latest element so you can see the data.

## API key roles

Ozon opens each method to certain roles of the API key. The operation description in n8n starts with the role it needs, and an "access denied" error names the role to add. The Admin role opens everything; Admin read only opens every reading method. Narrower roles:

| Node | Resources | Read | Write |
| --- | --- | --- | --- |
| Ozon Seller | Product, Price, Stock, Marking | Product read-only | Product (stocks: Product or Stocks) |
| Ozon Seller | Review, Review Collection | Review read only | Review |
| Ozon Seller | Question | Question read only | Question |
| Ozon Seller | Chat | Chat read-only | Chat |
| Ozon Seller | Ozon Promotion, Seller Promotion | Actions read-only | Actions |
| Ozon Seller | Discount Request | Actions read-only or Want discount | Want discount |
| Ozon Seller | Pricing Strategy | Pricing strategy read-only | Pricing strategy |
| Ozon Seller | Certificate | Certification read-only | Certification |
| Ozon Seller | Barcode | - | Barcode |
| Ozon Seller | Push Notification URL | Notification | Notification |
| Ozon Seller | Account, Seller Rating, Category | Company, Rating, Description Category | - |
| Ozon Orders | FBS Posting, FBS Shipment, FBS Assembly, FBS Cargo Place, rFBS Delivery | Posting FBS read-only (some: Posting FBS) | Posting FBS |
| Ozon Orders | FBO Posting, Digital Posting | Posting FBO | Posting FBO |
| Ozon Orders | Return, Return Shipment, rFBS Return | Returns read-only (some: Returns) | Returns |
| Ozon Orders | rFBS Cancellation | Cancelation read-only | Cancelation |
| Ozon Orders | Ozon Logistics Order, Ozon Logistics Delivery | Admin | Admin |
| Ozon Supply | FBO Supply Order, Draft, Act, Cargo Place, Transport Cargo Place | Supply order ReadOnly | Supply order |
| Ozon Supply | FBP Draft, FBP Supply | FBP read-only | FBP, FBP draft or FBP order |
| Ozon Supply | Warehouse, FBS Warehouse Setup, rFBS Warehouse Setup | Warehouse | Warehouse |
| Ozon Supply | Delivery Polygon | Poligon | Poligon |
| Ozon Finance | Finance, Analytics, Search Query, Report | Report | Report |
| Ozon Finance | Invoice | Admin read only | Invoice |

A read-only role opens only reading; the full role of the same name opens both. The credential test calls `/v1/roles`, which works with a key of any role.

## Subscriptions and limits

Some Ozon methods work only with a paid subscription in the seller account. In n8n such an operation has "(Premium)" after its name in the operation list and in the actions of the node creator, its description starts with the subscription, and a notice under it repeats it; the Review and Question resources name their subscription in the resource list.

| Node | Resource | Operations | Needs |
| --- | --- | --- | --- |
| Ozon Seller | Review | all: Get Many, Get, Count by Status, Reply, Get Comments, Delete Comment, Change Status | "Review management" or Premium Pro |
| Ozon Seller | Question | all: Get Many, Get, Count by Status, Answer, Get Answers, Delete Answer, Change Status, Get Top Products | Premium Plus |
| Ozon Seller | Chat | Send Message, Send File, Start, Mark as Read | Premium Plus or Premium Pro |
| Ozon Seller | Price | Get Details on Product Prices | Premium Pro |
| Ozon Finance | Finance | Sales Report per Day | Premium Plus or Premium Pro |
| Ozon Finance | Analytics | Get Category Comparison Information | Premium Pro |
| Ozon Finance | Search Query | Get List of Popular Search Queries, Get List of Search Queries by Text | Premium Pro |

Three analytics operations work without a subscription but return limited data: Analytics Data (most metrics and groupings need Premium Plus or Premium Pro), Get Details on Your Product Queries, Get Query Details by Product. Their notice says so; they have no "(Premium)" mark.

Without the subscription Ozon refuses the request, and the node says which subscription to connect.

Ozon allows 50 requests per second per Client ID; some methods have lower limits. Chat rules from Ozon: for FBO you can write within 48 hours after the buyer's last message; for FBS and rFBS after payment and up to 72 hours after delivery.

## Examples

- **AI answers to reviews.** Ozon Seller Poll Trigger (New Review) → AI Agent with a prompt about your products → Ozon Seller → Review → Reply.
- **Support in the buyer chat.** Ozon Seller Trigger (New Chat Message) → AI Agent with Ozon Seller as a tool (Chat → Get History, Product → Get Details, FBS Posting → Get) → Chat → Send Message.
- **Labels for new orders.** Ozon Seller Trigger (New Shipment) → Ozon Orders → FBS Posting → Get Labels → send the PDF to a printer or a messenger.
- **Daily finance.** Schedule → Ozon Finance → Finance → Get Accruals by Day → a spreadsheet.
- **Prices from a spreadsheet.** Spreadsheet rows → Ozon Seller → Price → Update.

## Request label

Ozon has no request header for marking an integration. When you generate the key, choose the purpose "for an external service or application" and enter the service name, so the seller account shows which integration uses the key. Services listed in the Ozon app store (Business services) connect through Ozon OAuth applications instead of keys; these nodes use keys.

## Compatibility

Built with `@n8n/node-cli` and tested with n8n 2.x. No runtime dependencies.

## Maintainer

[Wildbots](https://wildbots.ru), the team behind Hubris. Issues and ideas: [GitHub](https://github.com/hubris-pro/n8n-nodes-ozon-seller/issues).

## License

[MIT](LICENSE.md)
