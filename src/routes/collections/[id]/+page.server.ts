import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { isEnvManaged, resolveConfig } from '$lib/server/config';
import { collectionHistory } from '$lib/server/collections/history-runtime';
import { loadCollectionPicker } from '$lib/server/collections/picker';
import { getCollection } from '$lib/server/collections/queries';
import { db } from '$lib/server/db';
import { loadTaste } from '$lib/server/posters/taste';
import { getActiveServerInstance } from '$lib/server/server-instances';
import { artworkLanguageCode, resolveArtworkLanguagePolicy } from '$lib/tmdb-artwork-language';

export const load: PageServerLoad = async ({ params, locals }) => {
	const activeServer = await getActiveServerInstance();
	if (!activeServer) throw error(404, 'collection not found');
	const [collection, history, config, taste] = await Promise.all([
		getCollection(activeServer.id, params.id),
		collectionHistory.list(activeServer.id, params.id),
		resolveConfig(),
		loadTaste(db, activeServer.id)
	]);
	if (!collection) throw error(404, 'collection not found');
	const languagePolicy = resolveArtworkLanguagePolicy(config.tmdbArtworkLanguage, locals.locale);
	const titleLanguage =
		languagePolicy.mode === 'preferred'
			? languagePolicy.language
			: artworkLanguageCode(locals.locale);
	return {
		collection,
		picker: await loadCollectionPicker(
			db,
			activeServer.id,
			collection.localMembers.map((member) => member.id),
			{
				taste,
				languagePolicy,
				titleLanguage,
				preferTitled: config.preferTitledBackdrops,
				suggest: config.suggestPreselect
			}
		),
		titleLanguage,
		preferTitledBackdrops: config.preferTitledBackdrops,
		titledBackdropsLocked: isEnvManaged('preferTitledBackdrops'),
		serverName: activeServer.name,
		history
	};
};
