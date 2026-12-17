import type {
	IAuthenticateGeneric,
	Icon,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

export class OzonSellerApi implements ICredentialType {
	name = 'ozonSellerApi';

	displayName = 'Ozon Seller API';

	icon: Icon = { light: 'file:../icons/ozon.svg', dark: 'file:../icons/ozon.svg' };

	documentationUrl = 'https://github.com/hubris-pro/n8n-nodes-ozon-seller#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Client ID',
			name: 'clientId',
			type: 'string',
			required: true,
			default: '',
			description:
				'Seller account → Settings → Seller API: the Client ID shown above the list of keys',
		},
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			required: true,
			default: '',
			description:
				'Seller account → Settings → Seller API → Generate key. Give the key the roles your workflows need (Admin covers everything). For "Purpose" choose an external service and enter its name. Ozon shows the key once, and it works for 3 months.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'Client-Id': '={{$credentials.clientId}}',
				'Api-Key': '={{$credentials.apiKey}}',
			},
		},
	};

	// /v1/roles works with a key of any role and also tells when the key expires.
	test: ICredentialTestRequest = {
		request: {
			method: 'POST',
			baseURL: 'https://api-seller.ozon.ru',
			url: '/v1/roles',
			body: {},
			json: true,
		},
		rules: [
			{
				type: 'responseCode',
				properties: {
					value: 401,
					message:
						'Ozon does not accept this Client ID and API key: check both, or generate a new key (keys expire after 3 months)',
				},
			},
			{
				type: 'responseCode',
				properties: {
					value: 403,
					message:
						'Ozon refused the key. Either the key is restricted to other IP addresses, or Ozon has blocked API access for the seller account ("Company is blocked"): then contact Ozon seller support.',
				},
			},
		],
	};
}
