/**
 * MediUX Public API client. No account or key is needed, but MediUX asks clients to
 * share duplicate requests, keep concurrency low, and stop when told to
 * (https://docs.mediux.io/api/guides/good-client). That state lives here, across
 * every title in a sync. Transport is injected so this stays `$env`-free.
 */

import { HttpStatusError } from '$lib/server/http/status-error';
import { createRateLimiter } from '$lib/server/posters/providers/rate-limit';
import type { MediuxSet, TmdbMediaType } from '$lib/server/types';
import {
	groupIntoSets,
	parseSeasonAssets,
	parseTitle,
	parseTitleAssets,
	type SlottedAsset
} from './parser';

export const MEDIUX_API = 'https://api.mediux.io';

/** Documented back-off for a 429 that carries no Retry-After. */
const DEFAULT_COOLDOWN_MS = 10 * 60_000;

export interface MediuxRequestOptions {
	cacheTtlDays: number;
	concurrency: number;
	forceRefresh?: boolean;
}

export interface MediuxClientDeps {
	/**
	 * Must await `ready` before using the network, and reject with HttpStatusError on an
	 * error response without retrying a 429.
	 */
	getText(url: string, opts: MediuxRequestOptions, ready: () => Promise<void>): Promise<string>;
	now?(): number;
	sleep?(ms: number): Promise<void>;
}

export function createMediuxClient({ getText, now, sleep }: MediuxClientDeps) {
	const limiter = createRateLimiter({
		label: 'MediUX',
		defaultPauseMs: DEFAULT_COOLDOWN_MS,
		now,
		sleep
	});
	const inflight = new Map<string, Promise<unknown>>();
	const waiting: (() => void)[] = [];
	let active = 0;

	async function withSlot<T>(limit: number, run: () => Promise<T>): Promise<T> {
		while (active >= Math.max(1, limit)) await new Promise<void>((next) => waiting.push(next));
		active += 1;
		try {
			return await run();
		} finally {
			active -= 1;
			waiting.shift()?.();
		}
	}

	async function request(url: string, opts: MediuxRequestOptions): Promise<unknown> {
		try {
			return JSON.parse(await limiter.run(() => getText(url, opts, limiter.ready)));
		} catch (error) {
			// Removed or never on MediUX: a real "no artwork" answer.
			if (error instanceof HttpStatusError && [404, 410].includes(error.status)) return null;
			throw error;
		}
	}

	function get(path: string, opts: MediuxRequestOptions): Promise<unknown> {
		const url = `${MEDIUX_API}${path}`;
		const key = `${opts.forceRefresh ? 'fresh' : 'cached'} ${url}`;
		const pending = inflight.get(key);
		if (pending) return pending;
		const promise = withSlot(opts.concurrency, () => request(url, opts)).finally(() =>
			inflight.delete(key)
		);
		inflight.set(key, promise);
		return promise;
	}

	return {
		/** All community artwork for a TMDB title, grouped by set. Empty when it has none. */
		async discover(
			tmdbId: string,
			mediaType: TmdbMediaType,
			opts: MediuxRequestOptions
		): Promise<MediuxSet[]> {
			const family = mediaType === 'movie' ? 'movies' : 'shows';
			const found = await get(`/${family}/tmdb/${encodeURIComponent(tmdbId)}`, opts);
			if (found === null) return [];
			const title = parseTitle(found);

			const [root, ...seasons] = await Promise.all([
				get(`/${family}/${title.id}/assets`, opts).then((json): SlottedAsset[] =>
					json === null ? [] : parseTitleAssets(json)
				),
				...title.seasons.map(({ id, seasonNumber }) =>
					get(`/seasons/${id}/assets`, opts).then((json): SlottedAsset[] =>
						json === null ? [] : parseSeasonAssets(json, seasonNumber)
					)
				)
			]);
			return groupIntoSets([...root, ...seasons.flat()]);
		}
	};
}
