/** Networks Ozon sends push notifications from (Seller API docs, "Push notifications"). */
export const OZON_NETWORKS = ['195.34.21.0/24', '185.73.192.0/22', '91.223.93.0/24'];

function ipv4ToNumber(ip: string): number | undefined {
	const parts = ip.split('.');
	if (parts.length !== 4) return undefined;
	let n = 0;
	for (const part of parts) {
		const octet = Number(part);
		if (!/^\d{1,3}$/.test(part) || octet > 255) return undefined;
		n = n * 256 + octet;
	}
	return n;
}

/** Whether an IPv4 address (also in the "::ffff:1.2.3.4" form) is in one of Ozon's networks. */
export function isOzonAddress(address: string | undefined): boolean {
	if (!address) return false;
	const ip = address.replace(/^::ffff:/i, '').trim();
	const n = ipv4ToNumber(ip);
	if (n === undefined) return false;
	return OZON_NETWORKS.some((network) => {
		const [base, bits] = network.split('/');
		const size = 2 ** (32 - Number(bits));
		const start = ipv4ToNumber(base) as number;
		return n >= start && n < start + size;
	});
}

/** Client address as n8n's web server sees it (respects N8N_PROXY_HOPS through `req.ip`). */
export function requestAddress(req: {
	ip?: string;
	socket?: { remoteAddress?: string };
}): string | undefined {
	return req.ip ?? req.socket?.remoteAddress ?? undefined;
}
