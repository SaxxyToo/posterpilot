import { expect, it } from 'vitest';
import { HttpStatusError } from '$lib/server/http/status-error';
import { ProviderError, providerErrorCode } from './provider-error';

it.each([
	[new ProviderError('provider_login_failed', 'request timed out'), 'provider_login_failed'],
	[new HttpStatusError('HTTP 403', 403), 'provider_blocked'],
	[new HttpStatusError('HTTP 429', 429), 'provider_rate_limited'],
	[new HttpStatusError('HTTP 503', 503), 'provider_unavailable'],
	[new Error('Request failed for https://example.com/'), 'provider_unavailable'],
	[new HttpStatusError('HTTP 400', 400), 'provider_failed'],
	[new Error('The operation timed out'), 'provider_timeout'],
	['odd', 'provider_failed']
])('classifies %s as %s', (error, code) => {
	expect(providerErrorCode(error)).toBe(code);
});
