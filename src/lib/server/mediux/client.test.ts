import { describe, expect, it, vi } from 'vitest';
import { HttpStatusError } from '$lib/server/http/status-error';
import { createMediuxClient, MEDIUX_API } from './client';

const opts = { cacheTtlDays: 0, concurrency: 2 };
const noArt = { data: { posters: [], backdrops: [], episodes: [] } };

function poster(id: number) {
	return {
		id: `${String(id).repeat(8)}-1111-4111-8111-111111111111`,
		extension: 'jpg',
		language: null,
		width: 1000,
		height: 1500,
		set: { kind: 'showSet', id: 7 },
		creator: { id: 'c', username: 'maker' },
		createdAt: '2026-01-01T00:00:00.000Z'
	};
}

function api(routes: Record<string, unknown>) {
	return vi.fn(async (url: string) => {
		const path = url.slice(MEDIUX_API.length);
		if (!(path in routes)) throw new HttpStatusError('HTTP 404', 404);
		return JSON.stringify(routes[path]);
	});
}

describe('createMediuxClient', () => {
	it('merges show and season artwork into the same set', async () => {
		const getText = api({
			'/shows/tmdb/1': { data: { id: 50, seasons: [{ id: 9, seasonNumber: 1 }] } },
			'/shows/50/assets': { data: { posters: [poster(1)], backdrops: [] } },
			'/seasons/9/assets': { data: { posters: [poster(2)], episodes: [] } }
		});
		const sets = await createMediuxClient({ getText }).discover('1', 'tv', opts);
		expect(sets).toHaveLength(1);
		expect(sets[0].candidates.map((c) => [c.kind, c.season])).toEqual([
			['poster', null],
			['season', 1]
		]);
	});

	it('returns nothing for a title MediUX does not know', async () => {
		const client = createMediuxClient({ getText: api({}) });
		await expect(client.discover('1', 'movie', opts)).resolves.toEqual([]);
	});

	it('fails on a blocked response rather than reporting no artwork', async () => {
		const client = createMediuxClient({
			getText: () => Promise.reject(new HttpStatusError('HTTP 403', 403))
		});
		await expect(client.discover('1', 'movie', opts)).rejects.toThrow('HTTP 403');
	});

	it('shares concurrent requests for one title and respects the concurrency limit', async () => {
		let active = 0;
		let peak = 0;
		const routes = api({
			'/shows/tmdb/1': {
				data: { id: 1, seasons: [1, 2, 3, 4].map((n) => ({ id: n, seasonNumber: n })) }
			},
			'/shows/1/assets': noArt,
			...Object.fromEntries([1, 2, 3, 4].map((n) => [`/seasons/${n}/assets`, noArt]))
		});
		const getText = vi.fn(async (url: string) => {
			peak = Math.max(peak, (active += 1));
			await Promise.resolve();
			active -= 1;
			return routes(url);
		});
		const client = createMediuxClient({ getText });
		await Promise.all([client.discover('1', 'tv', opts), client.discover('1', 'tv', opts)]);
		expect(getText).toHaveBeenCalledTimes(6);
		expect(peak).toBe(2);
	});

	it('waits out a short rate limit and retries once', async () => {
		let clock = 0;
		const sleep = vi.fn(async (ms: number) => void (clock += ms));
		const ok = api({ '/movies/tmdb/1': { data: { id: 1 } }, '/movies/1/assets': noArt });
		let limited = false;
		const getText = async (url: string, _opts: unknown, ready: () => Promise<void>) => {
			await ready();
			if (limited) return ok(url);
			limited = true;
			throw new HttpStatusError('HTTP 429', 429, 10_000);
		};
		const client = createMediuxClient({ getText, sleep, now: () => clock });
		await expect(client.discover('1', 'movie', opts)).resolves.toEqual([]);
		expect(sleep).toHaveBeenCalledWith(10_000);
	});

	it('waits when MediUX is briefly unavailable and says for how long', async () => {
		let clock = 0;
		const sleep = vi.fn(async (ms: number) => void (clock += ms));
		const ok = api({ '/movies/tmdb/1': { data: { id: 1 } }, '/movies/1/assets': noArt });
		let failed = false;
		const getText = async (url: string, _opts: unknown, ready: () => Promise<void>) => {
			await ready();
			if (failed) return ok(url);
			failed = true;
			throw new HttpStatusError('HTTP 503', 503, 5_000);
		};
		const client = createMediuxClient({ getText, sleep, now: () => clock });
		await expect(client.discover('1', 'movie', opts)).resolves.toEqual([]);
		expect(sleep).toHaveBeenCalledWith(5_000);
	});

	it('stops calling MediUX for ten minutes after a 429 without Retry-After', async () => {
		let clock = 0;
		const network = vi.fn(() => Promise.reject(new HttpStatusError('HTTP 429', 429)));
		const client = createMediuxClient({
			getText: async (_url, _opts, ready) => {
				await ready();
				return network();
			},
			now: () => clock
		});
		await expect(client.discover('1', 'movie', opts)).rejects.toThrow('rate limiting');
		await expect(client.discover('2', 'movie', opts)).rejects.toThrow('rate limiting');
		expect(network).toHaveBeenCalledTimes(1);
		clock = 10 * 60_000;
		await expect(client.discover('2', 'movie', opts)).rejects.toThrow();
		expect(network).toHaveBeenCalledTimes(2);
	});
});
