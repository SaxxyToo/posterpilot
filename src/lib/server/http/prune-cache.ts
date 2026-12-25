import type { Client } from '@libsql/client';

type Database = Pick<Client, 'execute'>;

const DAY_MS = 86_400_000;
/** Compact only when it returns real space: it rewrites the whole database. */
const MIN_FREE_BYTES = 50 * 1024 * 1024;
const MIN_FREE_SHARE = 0.25;

/** Delete saved responses too old to be served again. */
export async function pruneHttpCache(
	database: Database,
	ttlDays: number,
	now = Date.now()
): Promise<number> {
	const { rowsAffected } = await database.execute({
		sql: 'DELETE FROM http_cache WHERE fetched_at < ?',
		args: [Math.floor((now - Math.max(0, ttlDays) * DAY_MS) / 1000)]
	});
	return rowsAffected;
}

async function pragma(database: Database, name: string): Promise<number> {
	const { rows } = await database.execute(`PRAGMA ${name}`);
	return Number(rows[0]?.[0] ?? 0);
}

/**
 * Give deleted space back to the disk; SQLite otherwise keeps it inside the file. Holds
 * the database for its duration, so only call it before requests are served.
 */
export async function compactDatabase(
	database: Database,
	minFreeBytes = MIN_FREE_BYTES
): Promise<boolean> {
	const free = await pragma(database, 'freelist_count');
	const total = await pragma(database, 'page_count');
	const pageSize = await pragma(database, 'page_size');
	if (free * pageSize < minFreeBytes || free < total * MIN_FREE_SHARE) return false;
	await database.execute('VACUUM');
	await database.execute('PRAGMA wal_checkpoint(TRUNCATE)');
	return true;
}
