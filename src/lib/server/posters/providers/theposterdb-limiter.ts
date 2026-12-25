import { createRateLimiter } from './rate-limit';

/**
 * ThePosterDB publishes no limits, so searches and downloads share one queue: requests
 * are spaced out, and a 429 pauses all of them for a minute unless the site names a time.
 */
export const thePosterDbLimiter = createRateLimiter({
	label: 'ThePosterDB',
	defaultPauseMs: 60_000,
	spacingMs: 1_000
});
