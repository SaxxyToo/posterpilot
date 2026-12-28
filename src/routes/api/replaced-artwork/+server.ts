import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { loadReplacedArtwork } from '$lib/server/replaced-artwork-runtime';

/** How many titles have applied artwork that Jellyfin no longer shows, for the dashboard notice. */
export const GET: RequestHandler = async ({ setHeaders }) => {
	setHeaders({ 'cache-control': 'private, no-store' });
	const titles = new Set((await loadReplacedArtwork()).map((entry) => entry.mediaItemId));
	return json({ count: titles.size });
};
