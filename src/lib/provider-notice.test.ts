import { expect, it } from 'vitest';
import { latestProviderNotices } from './provider-notice';

it('reports only problems from each provider’s newest search', () => {
	expect(
		latestProviderNotices([
			{ provider: 'mediux', code: null },
			{ provider: 'theposterdb', code: 'provider_blocked' },
			{ provider: 'mediux', code: 'provider_failed' }
		])
	).toEqual([{ provider: 'theposterdb', code: 'provider_blocked' }]);
});
