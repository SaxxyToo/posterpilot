import { fetchText } from '$lib/server/http';
import { createMediuxClient } from '$lib/server/mediux/client';
import { USER_AGENT } from '$lib/server/ua';
import type { PosterProvider } from './types';

// One client for the process, so its limits hold across every title in a sync.
const client = createMediuxClient({
	getText: (url, opts, ready) =>
		fetchText(url, {
			headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
			cacheTtlDays: opts.cacheTtlDays,
			forceRefresh: opts.forceRefresh,
			revalidate: true,
			retries: 2,
			retryRateLimited: false,
			beforeRequest: ready
		})
});

/** MediUX provider, backed by its official Public API. */
export const mediuxProvider: PosterProvider = {
	id: 'mediux',
	label: 'MediUX',
	requiresKey: false,
	isAvailable: (config) => config.providerMediux,
	async discover(item, config, opts) {
		if (!item.tmdbId || !item.mediaType) return [];
		return client.discover(item.tmdbId, item.mediaType, {
			concurrency: config.mediuxConcurrency,
			cacheTtlDays: config.httpCacheTtlDays,
			forceRefresh: opts?.forceRefresh
		});
	}
};
