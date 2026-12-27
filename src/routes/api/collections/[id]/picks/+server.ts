import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	clearCollectionPick,
	CollectionPicksChangedError,
	saveCollectionPicks,
	type CollectionPick
} from '$lib/server/collections/picks-store';
import { db } from '$lib/server/db';
import { maintenanceResponse } from '$lib/server/maintenance-http';
import { getActiveServerInstance } from '$lib/server/server-instances';

/** Two per title, for collections far bigger than any real one. */
const MAX_PICKS = 2000;

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
const isSlot = (value: unknown): value is Omit<CollectionPick, 'candidateId'> => {
	const slot = value as Partial<CollectionPick> | null;
	return isId(slot?.mediaItemId) && (slot?.kind === 'poster' || slot?.kind === 'background');
};
const isPick = (value: unknown): value is CollectionPick =>
	isSlot(value) && isId((value as Partial<CollectionPick>).candidateId);

const invalid = () => json({ error: { code: 'invalid_request' } }, { status: 400 });

async function run(action: (serverInstanceId: string) => Promise<void>): Promise<Response> {
	const blocked = maintenanceResponse();
	if (blocked) return blocked;
	const server = await getActiveServerInstance();
	if (!server) return json({ error: { code: 'collection_not_found' } }, { status: 404 });
	try {
		await action(server.id);
		return json({ ok: true });
	} catch (error) {
		if (error instanceof CollectionPicksChangedError) {
			return json({ error: { code: error.message } }, { status: 409 });
		}
		throw error;
	}
}

/** Save picks for titles of a collection. Applying is a separate step. */
export const POST: RequestHandler = async ({ params, request }) => {
	const body = (await request.json().catch(() => null)) as { picks?: unknown } | null;
	const picks = body?.picks;
	if (!Array.isArray(picks) || !picks.length || picks.length > MAX_PICKS || !picks.every(isPick)) {
		return invalid();
	}
	return run((serverId) => saveCollectionPicks(db, serverId, params.id, picks));
};

export const DELETE: RequestHandler = async ({ params, request }) => {
	const slot = await request.json().catch(() => null);
	if (!isSlot(slot)) return invalid();
	return run((serverId) =>
		clearCollectionPick(db, serverId, params.id, slot.mediaItemId, slot.kind)
	);
};
