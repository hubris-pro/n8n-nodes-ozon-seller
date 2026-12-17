// An AI Agent uses the Ozon nodes as tools: it reads the seller's account, the daily product limits and,
// with dates it chooses itself ($fromAI), the finance balance, then answers with facts from those answers.
// Env as in e2e-ops.mjs, plus LLM_CREDENTIAL (name of a Hubris credential in n8n) and LLM_MODEL.
import { api, ensureCredential, login, ozonKeyFrom, runWorkflow } from './lib.mjs';

const MODEL = process.env.LLM_MODEL ?? 'openai/gpt-4.1-mini';
const day = (offset) => new Date(Date.now() + offset * 24 * 3600 * 1000).toISOString().slice(0, 10);
const [from, to] = [day(-8), day(-1)];
await login();
const creds = { ozonSellerApi: await ensureCredential('Ozon e2e', ozonKeyFrom('OZON_KEY_FILE')) };
const llm = (await api('GET', '/rest/credentials')).json.data.find(
	(c) => c.name === (process.env.LLM_CREDENTIAL ?? 'Hubris account'),
);
if (!llm)
	throw new Error('No LLM credential: set LLM_CREDENTIAL to the name of a Hubris credential');

const tool = (name, type, parameters, x) => ({
	name,
	type: `n8n-nodes-ozon-seller.${type}`,
	typeVersion: 1,
	position: [x, 250],
	parameters,
	credentials: creds,
});
const nodes = [
	{
		parameters: {},
		name: 'Start',
		type: 'n8n-nodes-base.manualTrigger',
		typeVersion: 1,
		position: [0, 0],
	},
	{
		parameters: {
			promptType: 'define',
			text: `Use the tools. 1) Get the seller account info and tell its tax system. 2) Get the product limits and tell the daily limit of product creation. 3) Get the finance balance from ${from} to ${to} and tell the currency of the closing balance. Answer in one line as: tax=<value>; daily_create=<number>; currency=<code>.`,
			options: {},
		},
		name: 'Agent',
		type: '@n8n/n8n-nodes-langchain.agent',
		typeVersion: 3.1,
		position: [300, 0],
	},
	{
		parameters: { model: { __rl: true, mode: 'id', value: MODEL }, options: {} },
		name: 'Model',
		type: 'n8n-nodes-hubris.lmChatHubris',
		typeVersion: 1,
		position: [200, 250],
		credentials: { hubrisApi: { id: llm.id, name: llm.name } },
	},
	tool('Seller account', 'ozonSellerTool', { resource: 'account', operation: 'getInfo' }, 400),
	tool('Product limits', 'ozonSellerTool', { resource: 'product', operation: 'getLimits' }, 600),
	tool(
		'Finance balance',
		'ozonFinanceTool',
		{
			resource: 'finance',
			operation: 'financeBalance',
			dateFrom: "={{ $fromAI('date_from', 'Start date, YYYY-MM-DD', 'string') }}",
			dateTo: "={{ $fromAI('date_to', 'End date, YYYY-MM-DD', 'string') }}",
		},
		800,
	),
];
const connections = {
	Start: { main: [[{ node: 'Agent', type: 'main', index: 0 }]] },
	Model: { ai_languageModel: [[{ node: 'Agent', type: 'ai_languageModel', index: 0 }]] },
	...Object.fromEntries(
		['Seller account', 'Product limits', 'Finance balance'].map((n) => [
			n,
			{ ai_tool: [[{ node: 'Agent', type: 'ai_tool', index: 0 }]] },
		]),
	),
};

const r = await runWorkflow('e2e ozon agent', nodes, connections);
console.log('status', r.status, r.error ?? '');
for (const [name, res] of Object.entries(r.results)) {
	console.log(
		' -',
		name,
		res.status,
		res.error
			? JSON.stringify(res.error).slice(0, 300)
			: JSON.stringify(res.items?.[0]?.json ?? null).slice(0, 200),
	);
}
const answer = String(r.results.Agent?.items?.[0]?.json?.output ?? '');
const used = ['Seller account', 'Product limits', 'Finance balance'].filter(
	(n) => r.results[n]?.status === 'success',
);
const ok =
	r.status === 'success' &&
	used.length === 3 &&
	/tax=\S+/.test(answer) &&
	/daily_create=\d+/.test(answer) &&
	/currency=\S+/.test(answer);
console.log(`${ok ? 'PASS' : 'FAIL'} agent answer: ${answer}; tools that ran: ${used.join(', ')}`);
if (!ok) process.exitCode = 1;
