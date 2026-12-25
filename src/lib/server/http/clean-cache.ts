import { databaseClient } from '$lib/server/db';
import { resolveConfig } from '$lib/server/config';
import { logEvent } from '$lib/server/events';
import { compactDatabase, pruneHttpCache } from './prune-cache';

/** Housekeeping only: a full disk or a locked database must never stop the app. */
export async function cleanHttpCache(options: { compact?: boolean } = {}): Promise<void> {
	try {
		const { httpCacheTtlDays } = await resolveConfig();
		const removed = await pruneHttpCache(databaseClient, httpCacheTtlDays);
		const compacted = options.compact ? await compactDatabase(databaseClient) : false;
		if (removed || compacted) {
			await logEvent('info', 'system', 'Expired provider pages removed', { removed, compacted });
		}
	} catch (error) {
		await logEvent('warn', 'system', 'Provider page cleanup failed', {
			error: error instanceof Error ? error.message : String(error)
		}).catch(() => undefined);
	}
}
