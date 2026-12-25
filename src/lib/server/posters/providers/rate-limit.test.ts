import { describe, expect, it, vi } from 'vitest';
import { HttpStatusError } from '$lib/server/http/status-error';
import { createRateLimiter } from './rate-limit';

function setup(spacingMs = 0) {
	let clock = 0;
	const sleep = vi.fn(async (ms: number) => void (clock += ms));
	const limiter = createRateLimiter({
		label: 'Site',
		defaultPauseMs: 60_000,
		spacingMs,
		now: () => clock,
		sleep
	});
	return { limiter, sleep };
}

describe('createRateLimiter', () => {
	it('spaces requests out', async () => {
		const { limiter, sleep } = setup(1_000);
		for (let n = 0; n < 3; n += 1) await limiter.ready();
		expect(sleep.mock.calls).toEqual([[1_000], [1_000]]);
	});

	it('retries once after a 429, then gives up', async () => {
		const { limiter, sleep } = setup();
		const request = vi.fn(async () => {
			await limiter.ready();
			throw new HttpStatusError('HTTP 429', 429);
		});
		await expect(limiter.run(request)).rejects.toThrow('HTTP 429');
		expect(request).toHaveBeenCalledTimes(2);
		expect(sleep).toHaveBeenCalledWith(60_000);
	});

	it('refuses new requests during a long pause', async () => {
		const { limiter } = setup();
		const request = async () => {
			await limiter.ready();
			throw new HttpStatusError('HTTP 429', 429, 5 * 60_000);
		};
		await expect(limiter.run(request)).rejects.toMatchObject({ code: 'provider_rate_limited' });
	});
});
