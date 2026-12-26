import { eq } from 'drizzle-orm';
import pRetry, { AbortError } from 'p-retry';
import { db } from '$lib/server/db';
import { httpCache } from '$lib/server/db/schema';
import { parseRetryAfter } from './retry-after';
import { HttpStatusError } from './status-error';
import { packCacheBody, unpackCacheBody } from './cache-body';
import { readThroughRevalidated, type ConditionalResponse } from './revalidated-cache';
import { httpCacheKey, safeHttpTarget } from './cache-key';

/** A retryable HTTP failure (429/5xx) carrying an optional server-requested delay. */
class RetryableHttpError extends HttpStatusError {}

const DAY_MS = 86_400_000;

export interface FetchOptions {
	headers?: Record<string, string>;
	/** Cache TTL in days; omit or 0 disables caching. */
	cacheTtlDays?: number;
	/** Separate cached representations that intentionally share one request URL. */
	cacheNamespace?: string;
	/** Bypass the cache read (a fresh response is still written back). */
	forceRefresh?: boolean;
	/**
	 * Serve a stale cached value immediately and refresh it in the background,
	 * so the call never blocks on the network past the first fetch and the next
	 * call sees fresh data. Use for non-critical, frequently-polled endpoints
	 * (e.g. the update check) where a slightly stale answer is fine.
	 */
	staleWhileRevalidate?: boolean;
	/** Retry attempts for transient failures (429 / 5xx / network). */
	retries?: number;
	/**
	 * For servers that send an ETag: once cached, ask whether the answer changed instead of
	 * downloading it again. A 404 is remembered for the cache lifetime too.
	 */
	revalidate?: boolean;
	/**
	 * Set false to fail at once on a 429, or on a 503 that says how long to wait, for callers
	 * that run their own back-off.
	 */
	retryRateLimited?: boolean;
	/** Awaited before each network attempt, never for a cached answer; may throw to cancel. */
	beforeRequest?: () => Promise<void>;
	/** Per-attempt timeout in milliseconds. */
	timeoutMs?: number;
}

async function readStoredRow(cacheKey: string): Promise<{ body: string; ageMs: number } | null> {
	const row = (await db.select().from(httpCache).where(eq(httpCache.url, cacheKey)).limit(1))[0];
	if (!row) return null;
	return { body: row.body, ageMs: Date.now() - row.fetchedAt.getTime() };
}

async function readCacheRow(cacheKey: string): Promise<{ body: string; ageMs: number } | null> {
	const row = await readStoredRow(cacheKey);
	return row && { ...row, body: await unpackCacheBody(row.body) };
}

async function writeCache(cacheKey: string, text: string): Promise<void> {
	await writeStoredRow(cacheKey, await packCacheBody(text));
}

async function writeStoredRow(cacheKey: string, body: string): Promise<void> {
	const now = new Date();
	await db
		.insert(httpCache)
		.values({ url: cacheKey, body, fetchedAt: now })
		.onConflictDoUpdate({ target: httpCache.url, set: { body, fetchedAt: now } });
}

/** Run the network fetch with retry/backoff. Retries 429/5xx + network; fails fast on other 4xx. */
function fetchConditional(
	url: string,
	headers: Record<string, string> | undefined,
	retries: number,
	timeoutMs: number,
	retryRateLimited = true,
	beforeRequest?: () => Promise<void>,
	etag: string | null = null
): Promise<ConditionalResponse> {
	const requestHeaders = etag ? { ...headers, 'If-None-Match': etag } : headers;
	return pRetry(
		async () => {
			try {
				await beforeRequest?.();
			} catch (error) {
				throw new AbortError(error instanceof Error ? error : String(error));
			}
			const ac = new AbortController();
			const timer = setTimeout(() => ac.abort(), timeoutMs);
			try {
				const res = await fetch(url, { headers: requestHeaders, signal: ac.signal });
				if (res.status === 304 && etag) return { notModified: true } as const;
				if (!res.ok) {
					if (res.status === 429 || res.status >= 500) {
						// 429/503 may carry a Retry-After telling us how long to wait.
						const retryAfterMs =
							res.status === 429 || res.status === 503
								? parseRetryAfter(res.headers.get('retry-after'), Date.now())
								: null;
						const message = `HTTP ${res.status} for ${safeHttpTarget(url)}`;
						const askedToWait = res.status === 429 || retryAfterMs != null;
						if (askedToWait && !retryRateLimited) {
							throw new AbortError(new HttpStatusError(message, res.status, retryAfterMs));
						}
						throw new RetryableHttpError(message, res.status, retryAfterMs);
					}
					// 4xx (other than 429) is a permanent failure — do not retry.
					throw new AbortError(
						new HttpStatusError(`HTTP ${res.status} for ${safeHttpTarget(url)}`, res.status)
					);
				}
				return {
					notModified: false,
					body: await res.text(),
					etag: res.headers.get('etag')
				} as const;
			} catch (error) {
				if (error instanceof RetryableHttpError || error instanceof AbortError) throw error;
				// The original error is dropped on purpose: it can carry the full URL, API key included.
				// eslint-disable-next-line preserve-caught-error
				throw new Error(`Request failed for ${safeHttpTarget(url)}`);
			} finally {
				clearTimeout(timer);
			}
		},
		{
			retries,
			minTimeout: 500,
			factor: 2,
			// Honor an upstream Retry-After before the next attempt, on top of backoff.
			onFailedAttempt: async ({ error }) => {
				if (error instanceof RetryableHttpError && error.retryAfterMs != null) {
					await delay(error.retryAfterMs);
				}
			}
		}
	);
}

/** The body, for requests that send no ETag. */
async function fetchFresh(...args: Parameters<typeof fetchConditional>): Promise<string> {
	const response = await fetchConditional(...args);
	if (response.notModified) throw new Error(`Unexpected 304 for ${safeHttpTarget(args[0])}`);
	return response.body;
}

// URLs currently being revalidated in the background, to avoid duplicate refreshes.
const revalidating = new Set<string>();

/** Refresh a URL's cached body in the background. Never throws. */
function revalidate(
	cacheKey: string,
	url: string,
	headers: Record<string, string> | undefined,
	retries: number,
	timeoutMs: number
): void {
	if (revalidating.has(cacheKey)) return;
	revalidating.add(cacheKey);
	void fetchFresh(url, headers, retries, timeoutMs)
		.then((body) => writeCache(cacheKey, body))
		.catch(() => {})
		.finally(() => revalidating.delete(cacheKey));
}

/**
 * Fetch a URL as text with retry-with-backoff and optional SQLite response caching.
 * Retries on 429/5xx and network errors; fails fast (no retry) on other 4xx.
 */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
	const {
		cacheTtlDays = 0,
		forceRefresh = false,
		staleWhileRevalidate = false,
		revalidate: useEtag = false,
		cacheNamespace,
		headers,
		retries = 3,
		retryRateLimited = true,
		beforeRequest,
		timeoutMs = 20_000
	} = opts;
	const cacheKey = httpCacheKey(url, headers, cacheNamespace);

	if (useEtag && cacheTtlDays > 0) {
		return readThroughRevalidated({
			target: safeHttpTarget(url),
			ttlDays: cacheTtlDays,
			forceRefresh,
			read: () => readStoredRow(cacheKey),
			write: (body) => writeStoredRow(cacheKey, body),
			request: (etag) =>
				fetchConditional(url, headers, retries, timeoutMs, retryRateLimited, beforeRequest, etag)
		});
	}

	if (cacheTtlDays > 0 && !forceRefresh) {
		const row = await readCacheRow(cacheKey);
		if (row) {
			if (row.ageMs <= cacheTtlDays * DAY_MS) return row.body; // fresh
			if (staleWhileRevalidate) {
				revalidate(cacheKey, url, headers, retries, timeoutMs); // refresh for next time
				return row.body; // serve stale now, never blocking
			}
		}
	}

	const body = await fetchFresh(url, headers, retries, timeoutMs, retryRateLimited, beforeRequest);
	if (cacheTtlDays > 0) await writeCache(cacheKey, body);
	return body;
}

/** Fetch and parse JSON, with the same retry/cache behavior as fetchText. */
export async function fetchJson<T = unknown>(url: string, opts: FetchOptions = {}): Promise<T> {
	const text = await fetchText(url, opts);
	return JSON.parse(text) as T;
}

/** Await a fixed delay — used to space out polite scraping requests. */
function delay(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
