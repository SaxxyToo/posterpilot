import type { PageServerLoad } from './$types';
import { arrangeCollections } from '$lib/collections/arrange';
import { listCollections } from '$lib/server/collections/queries';
import { getActiveServerInstance } from '$lib/server/server-instances';

export const load: PageServerLoad = async ({ parent }) => {
	const [activeServer, { stagedIds }] = await Promise.all([getActiveServerInstance(), parent()]);
	const staged = new Set(stagedIds);
	const arranged = arrangeCollections(activeServer ? await listCollections(activeServer.id) : []);
	return {
		serverInstanceId: activeServer?.id ?? null,
		serverName: activeServer?.name ?? null,
		// Anything inside a bigger collection is listed there instead of repeated.
		collections: arranged
			.filter(({ nested }) => !nested)
			.map(({ collection: { memberIds, ...collection }, parts, big }) => ({
				...collection,
				/** Titles in it with picks that are not applied yet. */
				waitingCount: memberIds.filter((id) => staged.has(id)).length,
				big,
				parts: parts.map(({ id, name, localMemberCount }) => ({ id, name, localMemberCount }))
			}))
	};
};
