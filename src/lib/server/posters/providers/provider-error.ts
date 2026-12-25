import { HttpStatusError } from '$lib/server/http/status-error';

/** Reasons a provider search went wrong that the UI explains individually. */
export type ProviderErrorCode =
	| 'provider_blocked'
	| 'provider_rate_limited'
	| 'provider_unavailable'
	| 'provider_login_failed'
	| 'provider_timeout'
	| 'provider_failed';

/** A discovery failure whose cause is already known. */
export class ProviderError extends Error {
	constructor(
		readonly code: ProviderErrorCode,
		message: string
	) {
		super(message);
		this.name = 'ProviderError';
	}
}

/** One provider's trouble during a search, as reported to jobs and the UI. */
export interface ProviderProblem {
	provider: string;
	code: ProviderErrorCode;
	message: string;
}

/** Classify whatever a provider's `discover` threw. */
export function providerErrorCode(error: unknown): ProviderErrorCode {
	if (error instanceof ProviderError) return error.code;
	if (error instanceof HttpStatusError) {
		if (error.status === 403) return 'provider_blocked';
		if (error.status === 429) return 'provider_rate_limited';
		if (error.status >= 500) return 'provider_unavailable';
	}
	const message = error instanceof Error ? error.message : String(error);
	if (message.startsWith('Request failed for')) return 'provider_unavailable';
	return /timed?\s*out|abort/i.test(message) ? 'provider_timeout' : 'provider_failed';
}

/** Explicit Cloudflare challenge markup, not ordinary content mentioning Cloudflare. */
export function isCloudflareChallenge(html: string): boolean {
	const visible = html.replace(/<!--[\s\S]*?-->/g, '');
	return (
		/<form\b[^>]*\bid\s*=\s*["']challenge-form["'][^>]*>/i.test(visible) &&
		/\/cdn-cgi\/challenge-platform\//i.test(visible)
	);
}
