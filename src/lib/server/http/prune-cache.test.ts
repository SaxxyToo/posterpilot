import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { randomUUID } from 'node:crypto';
import { rmSync, statSync } from 'node:fs';
import { compactDatabase, pruneHttpCache } from './prune-cache';

const NOW = Date.UTC(2026, 11, 25);
const daysAgo = (days: number) => Math.floor(NOW / 1000) - days * 86_400;
let client: Client;
let path: string;

beforeEach(async () => {
	path = `/tmp/posterpilot-http-cache-${randomUUID()}.db`;
	client = createClient({ url: `file:${path}` });
	await client.execute('CREATE TABLE http_cache (url text, body text, fetched_at integer)');
	for (const [url, age] of [
		['old', 8],
		['recent', 6]
	] as const) {
		await client.execute({
			sql: 'INSERT INTO http_cache VALUES (?, ?, ?)',
			args: [url, 'x'.repeat(400_000), daysAgo(age)]
		});
	}
});

afterEach(() => {
	client.close();
	rmSync(path, { force: true });
});

it('removes only responses past their lifetime and shrinks the file', async () => {
	const before = statSync(path).size;
	expect(await pruneHttpCache(client, 7, NOW)).toBe(1);
	expect((await client.execute('SELECT url FROM http_cache')).rows.map((row) => row[0])).toEqual([
		'recent'
	]);
	expect(await compactDatabase(client, 1)).toBe(true);
	expect(statSync(path).size).toBeLessThan(before * 0.7);
});

it('keeps expired answers that can still be checked for changes, for a month', async () => {
	for (const [url, age] of [
		['etag-recent', 20],
		['etag-old', 31]
	] as const) {
		await client.execute({
			sql: 'INSERT INTO http_cache VALUES (?, ?, ?)',
			args: [url, 'etag:"a"\n{}', daysAgo(age)]
		});
	}
	await pruneHttpCache(client, 7, NOW);
	const left = (await client.execute('SELECT url FROM http_cache')).rows.map((row) => row[0]);
	expect(left).toEqual(['recent', 'etag-recent']);
});

it('leaves the file alone when there is little to gain', async () => {
	await pruneHttpCache(client, 7, NOW);
	expect(await compactDatabase(client)).toBe(false);
});
