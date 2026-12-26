import { expect, it, vi } from 'vitest';
import { packCacheBody } from './cache-body';
import { readThroughRevalidated, type ConditionalResponse } from './revalidated-cache';
import { HttpStatusError } from './status-error';

const DAY_MS = 86_400_000;

function setup(answers: (ConditionalResponse | Error)[]) {
	let row: { body: string; ageMs: number } | null = null;
	const request = vi.fn(async () => {
		const answer = answers.shift();
		if (!answer) throw new Error('unexpected request');
		if (answer instanceof Error) throw answer;
		return answer;
	});
	return {
		request,
		save: (body: string, ageMs: number) => void (row = { body, ageMs }),
		age: (ageMs: number) => void (row = row && { ...row, ageMs }),
		run: (forceRefresh = false) =>
			readThroughRevalidated({
				target: 'example.test/a',
				ttlDays: 7,
				forceRefresh,
				read: async () => row,
				write: async (body) => void (row = { body, ageMs: 0 }),
				request
			})
	};
}

const full = (body: string, etag: string | null): ConditionalResponse => ({
	notModified: false,
	body,
	etag
});

it('asks nothing while fresh, then only whether an expired answer changed', async () => {
	const long = 'poster '.repeat(400);
	const cache = setup([full(long, '"a"'), { notModified: true }, full('new', '"b"')]);
	expect(await cache.run()).toBe(long);
	expect(await cache.run()).toBe(long);
	expect(cache.request).toHaveBeenCalledTimes(1);

	cache.age(8 * DAY_MS);
	expect(await cache.run()).toBe(long);
	expect(cache.request).toHaveBeenLastCalledWith('"a"');
	// The unchanged answer is fresh again.
	expect(await cache.run()).toBe(long);
	expect(cache.request).toHaveBeenCalledTimes(2);

	expect(await cache.run(true)).toBe('new');
	expect(cache.request).toHaveBeenLastCalledWith('"a"');
});

it('remembers that something does not exist, until refreshed', async () => {
	const cache = setup([new HttpStatusError('HTTP 404', 404), full('added', null)]);
	await expect(cache.run()).rejects.toMatchObject({ status: 404 });
	await expect(cache.run()).rejects.toMatchObject({ status: 404 });
	expect(cache.request).toHaveBeenCalledTimes(1);
	expect(await cache.run(true)).toBe('added');
	expect(cache.request).toHaveBeenLastCalledWith(null);
});

it('keeps the saved answer when a check fails', async () => {
	const cache = setup([full('kept', '"a"'), new HttpStatusError('HTTP 500', 500)]);
	await cache.run();
	await expect(cache.run(true)).rejects.toMatchObject({ status: 500 });
	expect(await cache.run()).toBe('kept');
});

it('reads answers saved before ETags were kept', async () => {
	const cache = setup([]);
	cache.save(await packCacheBody('older '.repeat(400)), DAY_MS);
	expect(await cache.run()).toBe('older '.repeat(400));
});
