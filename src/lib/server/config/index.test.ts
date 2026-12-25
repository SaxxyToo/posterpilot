import { describe, it, expect, beforeEach, vi } from 'vitest';

// config/index.ts is coupled to $env and the db. Mock both so we can exercise the
// resolution precedence and the internal KV accessor round-trips
// without a real database or environment. drizzle's `eq`/`inArray` are stubbed to
// carry the key so the fake db can filter.
const h = vi.hoisted(() => ({
	env: {} as Record<string, string>,
	store: new Map<string, string>()
}));

vi.mock('$env/dynamic/private', () => ({ env: h.env }));
vi.mock('drizzle-orm', () => ({
	eq: (_col: unknown, val: string) => ({ __key: val }),
	inArray: (_col: unknown, vals: string[]) => ({ __keys: vals }),
	// schema.ts uses `sql` only to describe partial indexes; this test never executes it.
	sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({ strings, values })
}));
vi.mock('$lib/server/db', () => {
	const database = {
		select: () => ({
			from: () => {
				const all = [...h.store.entries()].map(([key, value]) => ({ key, value }));
				return {
					where: (cond: { __key: string }) => ({
						limit: () => Promise.resolve(all.filter((r) => r.key === cond.__key))
					}),
					then: (resolve: (r: unknown) => unknown, reject?: (e: unknown) => unknown) =>
						Promise.resolve(all).then(resolve, reject)
				};
			}
		}),
		insert: () => ({
			values: (v: { key: string; value: string }) => ({
				onConflictDoUpdate: () => {
					h.store.set(v.key, v.value);
					return Promise.resolve();
				}
			})
		}),
		delete: () => ({
			where: (cond: { __key: string }) => {
				h.store.delete(cond.__key);
				return Promise.resolve();
			}
		})
	};
	return {
		db: {
			...database,
			transaction: async <T>(operation: (tx: typeof database) => Promise<T>): Promise<T> =>
				operation(database)
		}
	};
});

import {
	resolveConfig,
	publicConfig,
	saveSettings,
	getCachedLibraries,
	setCachedLibraries,
	getIncludedSectionsForServer,
	setIncludedSectionsForServer
} from './index';

beforeEach(() => {
	for (const k of Object.keys(h.env)) delete h.env[k];
	h.store.clear();
});

describe('resolveConfig — apply method', () => {
	it.each(['both', 'kometa'])('ignores a %s value left by an earlier version', async (value) => {
		h.store.set('defaultApplyMethod', value);
		h.env.DEFAULT_APPLY_METHOD = value;
		expect((await resolveConfig()).defaultApplyMethod).toBe('plex');
	});
});

describe('resolveConfig — TMDB artwork language', () => {
	it('defaults to browsing every language when neither source sets it', async () => {
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('any');
	});

	it('env wins over persisted for the artwork language', async () => {
		h.store.set('tmdbArtworkLanguage', 'de');
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('de');
		h.env.TMDB_ARTWORK_LANGUAGE = 'ja';
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('ja');
	});

	it('falls back to "any" for an unparseable value instead of filtering on it', async () => {
		h.store.set('tmdbArtworkLanguage', 'english');
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('any');
		h.env.TMDB_ARTWORK_LANGUAGE = 'english';
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('any');
	});

	it('exposes the resolved value publicly and locks it while env-managed', async () => {
		const open = await publicConfig();
		expect(open.tmdbArtworkLanguage).toBe('any');
		expect(open.envManaged.tmdbArtworkLanguage).toBe(false);

		h.env.TMDB_ARTWORK_LANGUAGE = 'ui';
		const locked = await publicConfig();
		expect(locked.tmdbArtworkLanguage).toBe('ui');
		expect(locked.envManaged.tmdbArtworkLanguage).toBe(true);
	});

	it('narrows a UI-shaped locale to the ISO 639-1 code TMDB tags images with', async () => {
		await saveSettings({ tmdbArtworkLanguage: 'pt-BR' });
		// Stored verbatim; the base-code narrowing happens on resolution, so a later
		// parser change re-reads the user's choice rather than a lossy rewrite of it.
		expect(h.store.get('tmdbArtworkLanguage')).toBe('pt-BR');
		expect((await resolveConfig()).tmdbArtworkLanguage).toBe('pt');
		expect((await publicConfig()).tmdbArtworkLanguage).toBe('pt');
	});
});

describe('server-scoped library settings', () => {
	it('isolates cached libraries with a legacy-only fallback', async () => {
		h.store.set(
			'cachedLibraries',
			JSON.stringify([{ key: 'legacy', title: 'Legacy', type: 'movie' }])
		);
		expect(await getCachedLibraries('legacy-default')).toEqual([
			{ key: 'legacy', title: 'Legacy', type: 'movie' }
		]);
		expect(await getCachedLibraries('server-b')).toEqual([]);

		await setCachedLibraries([{ key: 'same', title: 'A', type: 'movie' }], 'server-a');
		await setCachedLibraries([{ key: 'same', title: 'B', type: 'show' }], 'server-b');
		expect((await getCachedLibraries('server-a'))[0].title).toBe('A');
		expect((await getCachedLibraries('server-b'))[0].title).toBe('B');
	});

	it('isolates included sections and lets the environment override every scope', async () => {
		await setIncludedSectionsForServer('server-a', ['movies', 'movies', ' shows ']);
		await setIncludedSectionsForServer('server-b', ['anime']);
		expect(await getIncludedSectionsForServer('server-a')).toEqual(['movies', 'shows']);
		expect(await getIncludedSectionsForServer('server-b')).toEqual(['anime']);

		h.env.INCLUDED_SECTIONS = 'global-one,global-two';
		expect(await getIncludedSectionsForServer('server-a')).toEqual(['global-one', 'global-two']);
		expect(await getIncludedSectionsForServer('server-b')).toEqual(['global-one', 'global-two']);
	});
});

describe('saveSettings — clearing the ThePosterDB password', () => {
	it('an explicit empty save deletes the stored secret and unsets the public flag', async () => {
		await saveSettings({ thePosterDbPassword: 'hunter2' });
		// Stored encrypted, and reported as set (never echoed back).
		expect(h.store.get('thePosterDbPassword')).toMatch(/^enc:v1:/);
		expect((await publicConfig()).thePosterDbPasswordSet).toBe(true);

		await saveSettings({ thePosterDbPassword: '' });
		expect(h.store.has('thePosterDbPassword')).toBe(false);
		expect((await resolveConfig()).thePosterDbPassword).toBeNull();
		expect((await publicConfig()).thePosterDbPasswordSet).toBe(false);
	});
});
