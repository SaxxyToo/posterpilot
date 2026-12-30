import { resolveConfig } from '$lib/server/config';
import { db } from '$lib/server/db';
import { logEvent } from '$lib/server/events';
import type { FrozenApplyJobPayload } from '$lib/server/plans/apply-plan';
import {
	confirmDatabaseArtworkApply,
	previewDatabaseArtworkApply,
	resolveDatabaseApplyTargets
} from '$lib/server/plans/apply-runtime';
import { restoreLostArtwork } from './restore-artwork';

/** Queue an apply for artwork lost with replaced files, if the setting allows it. Never throws. */
export async function putBackLostArtwork(
	serverInstanceId: string,
	enqueue: (payload: FrozenApplyJobPayload) => Promise<number>
): Promise<void> {
	try {
		if (!(await resolveConfig()).restoreLostArtwork) return;
		const slots = await restoreLostArtwork(db, serverInstanceId, async (itemIds, onlySlots) => {
			const plan = await previewDatabaseArtworkApply(
				{
					context: { source: 'bulk', resultSetFingerprint: null },
					targets: await resolveDatabaseApplyTargets(itemIds, serverInstanceId),
					selectionMode: 'stored'
				},
				{ onlyWaiting: true, onlySlots }
			);
			if (!plan.planId || !plan.digest) return;
			await confirmDatabaseArtworkApply(
				{ planId: plan.planId, digest: plan.digest, serverInstanceId },
				enqueue
			);
		});
		if (!slots) return;
		await logEvent('info', 'apply', 'Putting back artwork lost with replaced files', {
			serverInstanceId,
			artwork: slots
		});
	} catch (error) {
		// It stays on the Staged page, and the next job to finish tries again.
		await logEvent('warn', 'apply', 'Could not put back lost artwork yet', {
			serverInstanceId,
			error: error instanceof Error ? error.message : String(error)
		}).catch(() => undefined);
	}
}
