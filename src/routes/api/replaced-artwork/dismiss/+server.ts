import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { db } from '$lib/server/db';
import { dismissReplacedArtwork } from '$lib/server/replaced-artwork';
import { getActiveServerInstance } from '$lib/server/server-instances';

export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => null)) as {
		revisionIds?: unknown;
	} | null;
	const ids = body?.revisionIds;
	if (!Array.isArray(ids) || !ids.length || !ids.every((id) => typeof id === 'string')) {
		return json({ error: { code: 'invalid_request' } }, { status: 400 });
	}
	const active = await getActiveServerInstance();
	const dismissed = active && (await dismissReplacedArtwork(db, active.id, ids));
	return dismissed ? json({ ok: true }) : json({ error: { code: 'not_found' } }, { status: 404 });
};
