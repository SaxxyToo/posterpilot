import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { mediaItems } from '$lib/server/db/schema';
import type { MediaServer } from '$lib/server/media-server';
import { adoptReturnedTitles, type ServerTitle } from './returned-titles';

/**
 * Before applying: point titles whose file was replaced since the last sync at their new
 * Jellyfin ids, which would otherwise fail as "not found". Asks for whole libraries only when
 * a title really is missing. Returns how many titles moved; the next sync does the rest.
 */
export async function followReplacedFiles(input: {
	database: LibSQLDatabase<typeof schema>;
	server: Pick<MediaServer, 'findMissingItems' | 'listItems'>;
	serverInstanceId: string;
	mediaItemIds: readonly number[];
	now?: Date;
}): Promise<number> {
	const { database, server, serverInstanceId, now = new Date() } = input;
	if (!server.findMissingItems) return 0;
	const wanted = new Set(input.mediaItemIds);
	const titles = (
		await database
			.select({
				id: mediaItems.id,
				ratingKey: mediaItems.ratingKey,
				sectionKey: mediaItems.sectionKey
			})
			.from(mediaItems)
			.where(
				and(eq(mediaItems.serverInstanceId, serverInstanceId), isNull(mediaItems.sourceRemovedAt))
			)
	).filter(({ id }) => wanted.has(id));
	const gone = new Set(await server.findMissingItems(titles.map(({ ratingKey }) => ratingKey)));
	if (!gone.size) return 0;

	const present: ServerTitle[] = [];
	const missing = titles.filter(({ ratingKey }) => gone.has(ratingKey));
	for (const sectionKey of new Set(missing.map((title) => title.sectionKey))) {
		for (const item of await server.listItems(sectionKey)) present.push({ sectionKey, item });
	}
	const missingIds = missing.map(({ id }) => id);
	// Only titles that left can be carried over, so say so first.
	const mark = (ids: number[], values: Partial<typeof mediaItems.$inferInsert>) =>
		database.update(mediaItems).set(values).where(inArray(mediaItems.id, ids));
	let moved: number[] = [];
	await mark(missingIds, { sourceRemovedAt: now });
	try {
		moved = await adoptReturnedTitles(database, serverInstanceId, present, now);
	} finally {
		// Whatever was not found again may be in the middle of a scan; the sync decides on it.
		await mark([...new Set([...missingIds, ...moved])], { sourceRemovedAt: null });
	}
	// Bring the moved ones fully up to date with the next sync.
	if (moved.length) await mark(moved, { lastSyncedAt: null });
	return moved.length;
}
