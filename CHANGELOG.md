# Changelog

## 0.2.0

- One action node: Ozon Orders, Ozon Supply and Ozon Finance are now resources of **Ozon Seller**, as n8n verification allows one regular node per package. The triggers stay.
- Breaking: a workflow with an Ozon Orders, Ozon Supply or Ozon Finance node needs the node replaced by Ozon Seller with the same resource and operation. A few parameters whose names clashed after the merge got new internal names (for example `language` of the report and finance methods); fill them in again.

## 0.1.3

- Every operation names the API key role it needs at the start of its description (Admin always works); a missing-role or access-denied error names the role to add.
- README: a table of API key roles by node and resource.

## 0.1.2

- The node creator lists Ozon Seller and its trigger as one entry with the trigger's description; it now names both, so the entry no longer reads as a trigger only.

## 0.1.1

- "(Premium)" also marks the actions in the node creator, so a method that needs a subscription is visible before the node is added.

## 0.1.0

First release.

- Four nodes over the whole Ozon Seller API (451 methods), built from the official OpenAPI documents of 17 December 2026: Ozon Seller (products, prices, stocks, promotions, reviews, questions, chat), Ozon Orders (FBS, rFBS, FBO, shipping, returns, cancellations), Ozon Supply (warehouses, FBO and FBP supplies, cargo places), Ozon Finance (finance, reports, analytics, invoices). All are usable as AI Agent tools.
- Pagination with Return All and Limit for every list method, page sizes as each method accepts.
- Files as binary data: labels, acts, receipts, barcodes, documents; linked files downloaded on request; reports wait for generation and download.
- Ozon Seller Trigger: push notifications, registers and removes its URL through the API, answers the connection check, refuses to take events from another URL unless asked.
- Ozon Seller Poll Trigger: new reviews, questions, chat messages, FBS and FBO shipments, returns, rFBS cancellation requests, discount requests.
- Operations that need a Premium subscription are marked "(Premium)" in the operation list, name the subscription first in their description and show a notice; analytics that only return limited data without it say so.
- Errors in plain words: key roles, blocked account, subscriptions, rate limits.
- Every operation and both triggers run against a live seller account through n8n (`scripts/e2e-*.mjs`); requests follow what Ozon actually validates where it differs from its documents.
