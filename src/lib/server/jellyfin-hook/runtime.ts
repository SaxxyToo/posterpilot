import { enqueueJobDetailed } from '$lib/server/jobs/runner';
import { getActiveServerInstance } from '$lib/server/server-instances';
import { createSyncRequester } from './sync-requester';

/** Ask for a library sync because Jellyfin announced something new. */
export const requestSync = createSyncRequester({
	settleMs: 30_000,
	retryMs: 60_000,
	queueSync: async () => {
		const server = await getActiveServerInstance();
		// Nothing to sync, so nothing to wait for either.
		if (!server) return true;
		const { reused } = await enqueueJobDetailed(
			{ kind: 'sync', serverInstanceId: server.id },
			{ initiator: 'jellyfin', trigger: 'jellyfin_hook' }
		);
		return !reused;
	}
});
