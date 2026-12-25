import { m } from '$lib/paraglide/messages';

export interface ProviderNotice {
	provider: string;
	code: string;
}

/** Keep each provider's newest outcome (rows newest first) when it reported a problem. */
export function latestProviderNotices(
	rows: readonly { provider: string; code: string | null }[]
): ProviderNotice[] {
	const latest = new Map<string, string | null>();
	for (const { provider, code } of rows) {
		if (!latest.has(provider)) latest.set(provider, code);
	}
	return [...latest].flatMap(([provider, code]) => (code ? [{ provider, code }] : []));
}

/** Explain a provider's latest problem in the active language. */
export function providerNoticeText(code: string, provider: string): string {
	switch (code) {
		case 'provider_login_failed':
			return m.item_provider_login_failed({ provider });
		case 'provider_blocked':
			return m.item_provider_blocked({ provider });
		case 'provider_rate_limited':
			return m.item_provider_rate_limited({ provider });
		case 'provider_unavailable':
		case 'provider_timeout':
			return m.item_provider_unavailable({ provider });
		default:
			return m.item_provider_failed({ provider });
	}
}
