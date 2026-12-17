# End-to-end scripts

Checks of the Ozon nodes against a real n8n instance and the real Ozon Seller API. They are not part of the npm package.

Install the package into the n8n instance first, then set:

| Variable | Meaning |
| --- | --- |
| `N8N_URL` | Address of the n8n instance |
| `N8N_E2E_EMAIL`, `N8N_E2E_PASSWORD` | Owner account of that instance |
| `OZON_KEY_FILE` | File with two lines: Client ID, then API key |
| `ONLY` | Optional: regular expression over `node resource.operation`, runs only the matching checks |
| `PAUSE_MS` | Optional: pause between checks, 400 ms by default |

`node scripts/e2e-ops.mjs` tests the credential, finds IDs in the account (a product, a warehouse, a shipment, a chat, a review, a question) and then runs every operation that only reads, in all four nodes, filling required fields with those IDs. Each check ends as PASS, FAIL, PREM (the account lacks the subscription), ROLE (the key lacks the role) or SKIP (no ID for a required field).

The script never writes to the seller account. Writes (answers to reviews and questions, chat messages, prices, stocks) are checked by hand, each kind only with the account owner's permission.

`scripts/gen/build-catalog.mjs` rebuilds `nodes/shared/catalog/*.json` from the Ozon documents in `.specs/` (not in the repository; download `https://docs.ozon.ru/api/seller/swagger.json` and `https://docs.ozon.ru/api/seller/en/swagger.json` with a browser).

The scripts read the key from the file and do not print it.
