import { fetchText } from '$lib/server/http';
import { BROWSER_USER_AGENT } from '$lib/server/ua';
import type { AppConfig } from '$lib/server/config';
import type { MediaItem } from '$lib/server/db/schema';
import type { ArtworkSet, PosterProvider, ProviderDiscovery } from './types';
import {
	bestThePosterDbResultId,
	hasNextThePosterDbPage,
	parseThePosterDbAssets,
	parseThePosterDbSeason,
	parseThePosterDbSeasons
} from './parse';
import { isCloudflareChallenge, ProviderError, providerErrorCode } from './provider-error';
import { thePosterDbLimiter } from './theposterdb-limiter';
import { getThePosterDbLogin, invalidateThePosterDbSession } from './theposterdb-session';

/**
 * ThePosterDB provider (experimental, opt-in, disabled by default).
 *
 * ThePosterDB has no public API and no clean TMDB-id → page mapping, so discovery is
 * a title search, and it takes two steps: the search page lists sets but embeds no
 * poster images at all, so the matching hit has to be opened to scrape its images.
 *
 * The hit is chosen by title rather than by rank — searching "Saving Private Ryan
 * 1998" ranks the documentary "Making 'Saving Private Ryan'" first, whose page holds
 * no posters. A title with no match yields nothing; a block, or poster cards the parser
 * cannot read, fails the search so it is not mistaken for a title without artwork.
 *
 * Credentials are optional: anonymous scraping keeps working as before, but the site
 * serves a placeholder image instead of real artwork to anonymous requests on some
 * pages, so when a ThePosterDB account is configured the scrape signs in first (see
 * theposterdb-session.ts) and retries once with a fresh session on an empty scrape —
 * a stale session still returns HTTP 200 with normal-looking markup, so an empty
 * result is the only "logged out" signal there is. When signing in fails, whatever the
 * anonymous scrape finds is still returned, flagged so the UI can say so.
 */

const BASE_URL = 'https://theposterdb.com';

/**
 * Title pages list 24 posters each, most downloaded first. Eight pages roughly match
 * the 200 posters kept from TMDB; popular titles were seen to stay below that.
 */
const MAX_PAGES = 8;
/** Pages per season. A long show multiplies this, and requests are spaced out. */
const MAX_SEASON_PAGES = 2;

interface Scrape {
	sets: ArtworkSet[];
	/** Kinds with more posters past the page limit. */
	incomplete: ('poster' | 'season')[];
	/** Why reading stopped early, when it was not the page limit. */
	problem?: ProviderError;
	/** The page showed poster cards, but none with usable artwork. */
	unreadable: boolean;
}

export const thePosterDbProvider: PosterProvider = {
	id: 'theposterdb',
	label: 'ThePosterDB',
	requiresKey: false,
	isAvailable: (config) => config.providerThePosterDb,
	async discover(item: MediaItem, config: AppConfig, opts): Promise<ProviderDiscovery> {
		const attempt = async (cookie: string | null, forceRefresh?: boolean): Promise<Scrape> => {
			const get = async (url: string) => {
				const html = await thePosterDbLimiter.run(() =>
					fetchText(url, {
						headers: {
							'User-Agent': BROWSER_USER_AGENT,
							Accept: 'text/html',
							...(cookie ? { Cookie: cookie } : {})
						},
						cacheTtlDays: config.httpCacheTtlDays,
						forceRefresh,
						retries: 1,
						retryRateLimited: false,
						beforeRequest: thePosterDbLimiter.ready
					})
				);
				if (isCloudflareChallenge(html)) {
					throw new ProviderError(
						'provider_blocked',
						'ThePosterDB returned a Cloudflare challenge.'
					);
				}
				return html;
			};

			const term = encodeURIComponent(`${item.title} ${item.year ?? ''}`.trim());
			const section = item.type === 'show' ? 'shows' : 'movies';
			const searchHtml = await get(`${BASE_URL}/search?term=${term}&section=${section}`);
			// The search page lists sets but embeds no poster images: the matching hit has
			// to be opened. Chosen by title, not by rank — see bestThePosterDbResultId.
			const titleId = bestThePosterDbResultId(searchHtml, { title: item.title, year: item.year });
			if (!titleId) return { sets: [], incomplete: [], unreadable: false };

			const titleUrl = `${BASE_URL}/posters/${titleId}`;
			const titleHtml = await get(titleUrl);
			const sets = parseThePosterDbAssets(titleHtml);
			if (!sets.length) {
				return { sets, incomplete: [], unreadable: titleHtml.includes('data-poster-id=') };
			}
			const incomplete: Scrape['incomplete'] = [];
			try {
				let html = titleHtml;
				const maxPages = opts?.bulk ? 1 : MAX_PAGES;
				for (let page = 2; hasNextThePosterDbPage(html); page += 1) {
					if (page > maxPages) {
						incomplete.push('poster');
						break;
					}
					html = await get(`${titleUrl}?page=${page}`);
					sets.push(...parseThePosterDbAssets(html));
				}
				const maxSeasonPages = opts?.bulk ? 1 : MAX_SEASON_PAGES;
				const seasons = item.type === 'show' ? parseThePosterDbSeasons(titleHtml) : [];
				for (const season of seasons) {
					for (let page = 1; ; page += 1) {
						html = await get(`${titleUrl}?season=${season}${page > 1 ? `&page=${page}` : ''}`);
						sets.push(...parseThePosterDbSeason(html, season));
						if (!hasNextThePosterDbPage(html)) break;
						if (page >= maxSeasonPages) {
							if (!incomplete.includes('season')) incomplete.push('season');
							break;
						}
					}
				}
			} catch (error) {
				// Keep the posters already in hand, but say what went wrong.
				const message = error instanceof Error ? error.message : String(error);
				const problem = new ProviderError(providerErrorCode(error), message);
				return { sets, incomplete, problem, unreadable: false };
			}
			return { sets, incomplete, unreadable: false };
		};

		const signIn = () =>
			getThePosterDbLogin(config.thePosterDbUsername, config.thePosterDbPassword);
		let login = await signIn();
		let result = await attempt(login.cookie, opts?.forceRefresh);
		if (!result.sets.length && login.cookie) {
			// An authenticated scrape that comes back empty usually means the session
			// expired (the page loaded, but every image was the anonymous placeholder).
			// Re-login once and re-scrape past the cache.
			invalidateThePosterDbSession();
			login = await signIn();
			if (login.cookie) result = await attempt(login.cookie, true);
		}
		if (result.unreadable) {
			if (login.failure) throw login.failure;
			throw new ProviderError(
				'provider_failed',
				'ThePosterDB returned poster cards without accessible artwork.'
			);
		}
		const warning = result.problem ?? login.failure;
		return {
			sets: withoutRepeats(result.sets),
			truncatedKinds: result.incomplete,
			...(warning ? { warning } : {})
		};
	}
};

/** Drop posters seen on an earlier page: the listing can shift between two requests. */
function withoutRepeats(sets: ArtworkSet[]): ArtworkSet[] {
	const seen = new Set<string>();
	return sets
		.map((set) => ({
			...set,
			candidates: set.candidates.filter(({ url }) => !seen.has(url) && seen.add(url))
		}))
		.filter((set) => set.candidates.length > 0);
}
