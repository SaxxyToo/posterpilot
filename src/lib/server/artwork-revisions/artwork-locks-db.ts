import { db as liveDb } from '$lib/server/db';
import { resolveConfig } from '$lib/server/config';
import { logEvent } from '$lib/server/events';
import { createArtworkLockManager, type ArtworkLockManager } from './artwork-locks';
import { createDatabaseArtworkLockStore, type Database } from './artwork-locks-store';

/**
 * Jellyfin only locks the whole item, which also freezes its metadata, so applied
 * artwork is locked only when the person opted in.
 */
async function lockingEnabled(): Promise<boolean> {
	return (await resolveConfig()).jellyfinItemLock;
}

/** The lock manager the live apply, upload and undo runtimes share. */
export function createLiveArtworkLockManager(database: Database = liveDb): ArtworkLockManager {
	return createArtworkLockManager({
		store: createDatabaseArtworkLockStore(database),
		lockingEnabled,
		warn: (message, context) => void logEvent('warn', 'apply', message, context)
	});
}
