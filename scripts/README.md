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

`node scripts/e2e-ops.mjs` tests the credential, collects IDs from the account and from Ozon's directories (categories, clusters, warehouses of Ozon) and runs every operation of the four nodes, filling required fields with those IDs or with well-formed IDs of objects that do not exist. `MODE` picks what runs:

| `MODE` | Operations |
| --- | --- |
| empty | every operation that only reads |
| `write` | every operation that changes data, with made-up IDs only: Ozon must refuse them, nothing changes in the account |
| `creates` | the methods that create something without referring to an existing object and that `e2e-scenarios.mjs` does not cover, with data Ozon refuses or the account cannot use |
| `reports` | every report: create, wait, download the file |

Each check ends as PASS (data), DONE (a write Ozon accepted, usually with per-item errors), NOTF (made-up ID, Ozon answered "not found"), NODATA (the account has no such data), PREM (the account lacks the subscription), ACCT (Ozon refuses the method for this account: role, country, contract, scheme), SKIP (no value for a required field) or FAIL.

`node scripts/e2e-scenarios.mjs` creates real objects and removes them again: the seller's own promotions (create, read, update, archive), a pricing strategy (create, read, update, switch off, delete), an FBS warehouse (drop-off point, timeslot, return point, create), a product card (import, task status; archive and delete if it was created), the returns utilization setting (written back unchanged).

`node scripts/e2e-triggers.mjs` runs the poll trigger for every event (a manual run, then an active workflow polling every minute) and the push trigger: activation registers the URL at Ozon, which checks it with a PING; a simulated event starts the workflow; "Only Ozon IP Addresses" refuses other addresses; deactivation removes the URL. URLs of other services stay untouched.

Writes to a real seller account run only with the account owner's permission for each kind of change.

`scripts/gen/build-catalog.mjs` rebuilds `nodes/shared/catalog/*.json` from the Ozon documents in `.specs/` (not in the repository; download `https://docs.ozon.ru/api/seller/swagger.json` and `https://docs.ozon.ru/api/seller/en/swagger.json` with a browser).

The scripts read the key from the file and do not print it.
