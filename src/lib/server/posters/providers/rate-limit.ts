import { HttpStatusError } from '$lib/server/http/status-error';
import { ProviderError } from './provider-error';

/** Pauses up to this long are waited out; longer ones fail the search. */
const MAX_WAIT_MS = 60_000;

export interface RateLimitOptions {
	label: string;
	/** How long to stop after a 429 that carries no Retry-After. */
	defaultPauseMs: number;
	/** Minimum gap between two requests. */
	spacingMs?: number;
	now?(): number;
	sleep?(ms: number): Promise<void>;
}

/**
 * Shared back-off for one provider. A 429, or a 503 that says how long to wait, on any title pauses every title, instead of
 * each one running into the same limit and keeping it active.
 */
export function createRateLimiter({
	label,
	defaultPauseMs,
	spacingMs = 0,
	now = Date.now,
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
}: RateLimitOptions) {
	let pausedUntil = 0;
	let nextSlot = 0;

	/** Wait for a turn to use the network, or throw when the provider wants a long break. */
	async function ready(): Promise<void> {
		const pause = pausedUntil - now();
		if (pause > MAX_WAIT_MS) {
			throw new ProviderError(
				'provider_rate_limited',
				`${label} is rate limiting requests; try again in ${Math.ceil(pause / 60_000)} min.`
			);
		}
		const start = Math.max(now(), pausedUntil, nextSlot);
		nextSlot = start + spacingMs;
		if (start > now()) await sleep(start - now());
	}

	/** Run a request, honoring a request to slow down and retrying once after a short pause. */
	async function run<T>(request: () => Promise<T>): Promise<T> {
		for (let attempt = 0; ; attempt += 1) {
			try {
				return await request();
			} catch (error) {
				if (!(error instanceof HttpStatusError)) throw error;
				const askedToWait =
					error.status === 429 || (error.status === 503 && error.retryAfterMs != null);
				if (!askedToWait) throw error;
				pausedUntil = Math.max(pausedUntil, now() + (error.retryAfterMs ?? defaultPauseMs));
				if (attempt > 0) throw error;
			}
		}
	}

	return { ready, run };
}
