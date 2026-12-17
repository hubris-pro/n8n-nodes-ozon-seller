# Changelog

## 0.1.0

First release.

- Four nodes over the whole Ozon Seller API (452 methods), built from the official OpenAPI documents of 17 December 2026: Ozon Seller (products, prices, stocks, promotions, reviews, questions, chat), Ozon Orders (FBS, rFBS, FBO, shipping, returns, cancellations), Ozon Supply (warehouses, FBO and FBP supplies, cargo places), Ozon Finance (finance, reports, analytics, invoices). All are usable as AI Agent tools.
- Pagination with Return All and Limit for every list method, page sizes as each method accepts.
- Files as binary data: labels, acts, receipts, barcodes, documents; linked files downloaded on request; reports wait for generation and download.
- Ozon Seller Trigger: push notifications, registers and removes its URL through the API, answers the connection check, refuses to take events from another URL unless asked.
- Ozon Seller Poll Trigger: new reviews, questions, chat messages, FBS and FBO shipments, returns, rFBS cancellation requests, discount requests.
- Errors in plain words: key roles, blocked account, subscriptions, rate limits.
