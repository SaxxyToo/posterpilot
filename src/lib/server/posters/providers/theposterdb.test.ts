import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppConfig } from '$lib/server/config';
import type { MediaItem } from '$lib/server/db/schema';
import { fetchText } from '$lib/server/http';
import { HttpStatusError } from '$lib/server/http/status-error';
import { loginToThePosterDb, ThePosterDbAuthError } from './theposterdb-auth';
import { thePosterDbProvider } from './theposterdb';
import { providerDiscovery } from './types';
import { ProviderError } from './provider-error';

vi.mock('$lib/server/http', () => ({ fetchText: vi.fn() }));
vi.mock('./theposterdb-limiter', () => ({
	thePosterDbLimiter: {
		ready: async () => undefined,
		run: (request: () => Promise<unknown>) => request()
	}
}));
vi.mock('./theposterdb-auth', async (importOriginal) => ({
	...(await importOriginal<typeof import('./theposterdb-auth')>()),
	loginToThePosterDb: vi.fn()
}));

const item = { title: 'Test Movie', year: 2001, type: 'movie' } as MediaItem;
const SEARCH =
	'<a href="https://theposterdb.com/posters/123"><strong>Test Movie</strong> (2001)</a>';
const PLACEHOLDER = '<img src="/images/defaults/missing_poster.jpg"><div data-poster-id=\'1\'>';

let account = 0;
/** Fresh credentials per test: login outcomes are remembered for the process. */
function config(signedIn = false): AppConfig {
	account += 1;
	return {
		providerThePosterDb: true,
		httpCacheTtlDays: 0,
		thePosterDbUsername: signedIn ? `user-${account}` : null,
		thePosterDbPassword: signedIn ? 'secret' : null
	} as AppConfig;
}

const poster = (name: string) =>
	`<img src="https://images.theposterdb.com/prod/public/images/posters/optimized/movies/123/${name}.webp">`;

/** Serve a title page per entry, each linking to the next. */
function serve(pages: string[]) {
	vi.mocked(fetchText).mockImplementation(async (url) => {
		if (url.includes('/search')) return SEARCH;
		const page = Number(new URL(url).searchParams.get('page') ?? 1);
		return pages[page - 1] + (page < pages.length ? '<a href="?page=x" rel="next">Next</a>' : '');
	});
}

async function discover(cfg: AppConfig) {
	const result = providerDiscovery(await thePosterDbProvider.discover(item, cfg));
	return { ...result, urls: result.sets.flatMap((s) => s.candidates.map((c) => c.url)) };
}

beforeEach(() => {
	vi.mocked(fetchText).mockReset();
	vi.mocked(loginToThePosterDb).mockReset();
});

describe('ThePosterDB discovery', () => {
	it('reads every page and drops posters repeated across them', async () => {
		serve([poster('a'), poster('a') + poster('b'), poster('c')]);
		const result = await discover(config());
		expect(result.urls.map((url) => url.at(-6))).toEqual(['a', 'b', 'c']);
		expect(result.truncatedKinds).toEqual([]);
	});

	it('stops at the page limit and reports the list as incomplete', async () => {
		serve(Array.from({ length: 12 }, (_, n) => poster(`p${n}`)));
		const result = await discover(config());
		expect(result.urls).toHaveLength(8);
		expect(result.truncatedKinds).toEqual(['poster']);
	});

	it('keeps earlier pages when a later one fails', async () => {
		serve([poster('a'), poster('b')]);
		const working = vi.mocked(fetchText).getMockImplementation()!;
		vi.mocked(fetchText).mockImplementation(async (url, opts) => {
			if (url.includes('page=2')) throw new HttpStatusError('HTTP 503', 503);
			return working(url, opts);
		});
		const result = await discover(config());
		expect(result.urls).toHaveLength(1);
		expect(result.warning).toMatchObject({ code: 'provider_unavailable' });
	});

	it('reads only the first page during a bulk search', async () => {
		serve([poster('a'), poster('b')]);
		const result = providerDiscovery(
			await thePosterDbProvider.discover(item, config(), { bulk: true })
		);
		expect(result.sets).toHaveLength(1);
		expect(result.truncatedKinds).toEqual(['poster']);
		expect(fetchText).toHaveBeenCalledTimes(2);
	});

	it('searches by title alone when the year hides the film, and skips empty entries', async () => {
		const entry = (id: number) =>
			`<a href="https://theposterdb.com/posters/${id}"><strong>Test Movie</strong> (2001)</a>`;
		vi.mocked(fetchText).mockImplementation(async (url) => {
			if (url.includes('/search')) return url.includes('2001') ? entry(900) : entry(900) + entry(5);
			return url.endsWith('/posters/5') ? poster('a') : '<html></html>';
		});
		const result = await discover(config());
		expect(result.urls).toHaveLength(1);
		// Two searches, and each entry opened once.
		expect(fetchText).toHaveBeenCalledTimes(4);
	});

	describe('seasons', () => {
		const show = { title: 'Test Movie', year: 2001, type: 'show' } as MediaItem;
		const FILTER =
			'<select name="season" id="season-filter"><option value="n" selected>Show Cover</option><option value="0">Specials</option><option value="1">Season 1</option></select>';
		const card = (season: number, name: string) =>
			`<source class="w-100 rounded-poster" type="image/webp" srcset="https://images.theposterdb.com/prod/public/images/posters/optimized/shows/123/season_${season}/${name}.webp"><div data-poster-id='${name}'></div><p class="uploaded-by">by <a href="https://theposterdb.com/user/ana">ana</a></p><a href="https://theposterdb.com/set/77">`;

		function serveShow(season: (n: number, page: number) => string) {
			vi.mocked(fetchText).mockImplementation(async (url) => {
				if (url.includes('/search')) return SEARCH;
				const query = new URL(url).searchParams;
				if (!query.has('season')) return FILTER + poster('cover');
				return season(Number(query.get('season')), Number(query.get('page') ?? 1));
			});
		}
		const discoverShow = async (bulk = false) => {
			const result = providerDiscovery(
				await thePosterDbProvider.discover(show, config(), { bulk })
			);
			return { ...result, found: result.sets.flatMap((set) => set.candidates) };
		};

		it('adds season posters, Specials included, under their creator and set', async () => {
			serveShow((n) => card(n, `10${n}`));
			const { found } = await discoverShow();
			expect(found.slice(1)).toMatchObject([
				{ kind: 'season', season: 0, setId: 'theposterdb-77', setAuthor: 'ana' },
				{ kind: 'season', season: 1, setId: 'theposterdb-77', setAuthor: 'ana' }
			]);
		});

		it('does not label show covers as season posters when the filter is ignored', async () => {
			serveShow(() => poster('cover2'));
			expect((await discoverShow()).found).toHaveLength(1);
		});

		it('reads one page per season in bulk and two otherwise', async () => {
			serveShow((n, page) => card(n, `${n}${page}`) + '<a href="?page=x" rel="next">Next</a>');
			const bulk = await discoverShow(true);
			expect(bulk.found).toHaveLength(3);
			expect(bulk.truncatedKinds).toEqual(['season']);
			expect((await discoverShow()).found).toHaveLength(5);
		});

		it('keeps covers when a season request fails', async () => {
			serveShow(() => {
				throw new HttpStatusError('HTTP 503', 503);
			});
			const result = await discoverShow();
			expect(result.found).toHaveLength(1);
			expect(result.warning).toMatchObject({ code: 'provider_unavailable' });
		});
	});

	it('does not blame the login when the site itself is rate limiting', async () => {
		vi.mocked(loginToThePosterDb).mockRejectedValue(
			new ThePosterDbAuthError('HTTP 429', 'provider_rate_limited')
		);
		serve([poster('a')]);
		const result = await discover(config(true));
		expect(result.warning).toBeInstanceOf(ProviderError);
		expect(result.warning?.code).toBe('provider_rate_limited');
	});

	it('returns anonymous results with a warning when signing in fails, trying once', async () => {
		vi.mocked(loginToThePosterDb).mockRejectedValue(new ThePosterDbAuthError('rejected'));
		serve([poster('a')]);
		const cfg = config(true);
		const result = await discover(cfg);
		expect(result.urls).toHaveLength(1);
		expect(result.warning).toMatchObject({ code: 'provider_login_failed' });
		await discover(cfg);
		expect(loginToThePosterDb).toHaveBeenCalledTimes(1);
	});

	it('fails instead of reporting no artwork when posters are hidden', async () => {
		serve([PLACEHOLDER]);
		await expect(discover(config())).rejects.toMatchObject({ code: 'provider_failed' });
		vi.mocked(loginToThePosterDb).mockRejectedValue(new ThePosterDbAuthError('rejected'));
		await expect(discover(config(true))).rejects.toMatchObject({ code: 'provider_login_failed' });
	});

	it('signs in again once when a session has gone stale', async () => {
		vi.mocked(loginToThePosterDb).mockResolvedValueOnce('s=old').mockResolvedValueOnce('s=new');
		vi.mocked(fetchText).mockImplementation(async (url, opts) => {
			if (url.includes('/search')) return SEARCH;
			return opts?.headers?.Cookie === 's=new' ? poster('a') : PLACEHOLDER;
		});
		const result = await discover(config(true));
		expect(result.urls).toHaveLength(1);
		expect(result.warning).toBeUndefined();
	});

	it('reports a Cloudflare challenge as a block', async () => {
		vi.mocked(fetchText).mockResolvedValue(
			'<form id="challenge-form"></form><script src="/cdn-cgi/challenge-platform/x"></script>'
		);
		await expect(discover(config())).rejects.toMatchObject({ code: 'provider_blocked' });
	});
});
