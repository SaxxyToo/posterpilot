import type { PageServerLoad } from './$types';
import { arrangeCollections } from '$lib/collections/arrange';
import { listCollections } from '$lib/server/collections/queries';
import { getActiveServerInstance } from '$lib/server/server-instances';

export const load: PageServerLoad = async () => {
	const activeServer = await getActiveServerInstance();
	const arranged = arrangeCollections(activeServer ? await listCollections(activeServer.id) : []);
	return {
		serverInstanceId: activeServer?.id ?? null,
		serverName: activeServer?.name ?? null,
		// Anything inside a bigger collection is listed there instead of repeated.
		collections: arranged
			.filter(({ nested }) => !nested)
			.map(({ collection: { memberIds: _, ...collection }, parts, big }) => ({
				...collection,
				big,
				parts: parts.map(({ id, name, localMemberCount }) => ({ id, name, localMemberCount }))
			}))
	};
};
