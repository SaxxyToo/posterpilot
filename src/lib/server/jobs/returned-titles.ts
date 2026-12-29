import { and, eq, isNotNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import {
	appliedPosters,
	artworkRevisions,
	artworkSnapshots,
	childSelections,
	collectionMemberships,
	events,
	mediaItems
} from '$lib/server/db/schema';
import type { ServerItem } from '$lib/server/media-server';
import { jellyfinPickTimes } from '$lib/server/jellyfin-picker/picks';
import { assumeArtworkLost } from '$lib/server/lost-artwork';

type Database = LibSQLDatabase<typeof schema>;

export interface KnownTitle {
	id: number;
	ratingKey: string;
	sectionKey: string;
	type: 'movie' | 'show';
	tmdbId: string | null;
	imdbId: string | null;
	tvdbId: string | null;
	manualMatchPinned: boolean;
	sourceRemovedAt: Date | null;
	/** Has picks, history or a decision of the user's. */
	remembered: boolean;
	/** Nothing refers to it, so it can be dropped in favour of the title it duplicates. */
	disposable: boolean;
}

export interface ServerTitle {
	sectionKey: string;
	item: Pick<ServerItem, 'id' | 'type' | 'guids'>;
}

export interface ReturnedTitle {
	mediaItemId: number;
	ratingKey: string;
	/** The blank entry an earlier sync made for the new file, if any. */
	duplicateId: number | null;
}

function sameTitle(known: KnownTitle, { sectionKey, item }: ServerTitle): boolean {
	if (known.sectionKey !== sectionKey || known.type !== item.type) return false;
	const pairs = [
		// A match corrected by hand differs from what Jellyfin reports.
		known.manualMatchPinned ? [null, null] : [known.tmdbId, item.guids.tmdb],
		[known.imdbId, item.guids.imdb],
		[known.tvdbId, item.guids.tvdb]
	].filter(([a, b]) => a && b);
	return pairs.length > 0 && pairs.every(([a, b]) => a === b);
}

/**
 * Titles that left the library and are back under a new Jellyfin id. A movie's id follows its
 * file name, so every upgrade by Radarr looks like one movie leaving and another arriving.
 */
export function findReturnedTitles(
	known: readonly KnownTitle[],
	present: readonly ServerTitle[]
): ReturnedTitle[] {
	const byKey = new Map(known.map((title) => [title.ratingKey, title]));
	const removed = known.filter((title) => title.sourceRemovedAt !== null);
	const found = present.flatMap((title) => {
		const current = byKey.get(title.item.id);
		if (current && !current.disposable) return [];
		const [best] = removed
			.filter(
				// Replacing an existing entry is only worth it for something remembered.
				(old) => old.id !== current?.id && (!current || old.remembered) && sameTitle(old, title)
			)
			.sort(
				(a, b) =>
					Number(b.remembered) - Number(a.remembered) ||
					b.sourceRemovedAt!.getTime() - a.sourceRemovedAt!.getTime() ||
					b.id - a.id
			);
		return best
			? [{ mediaItemId: best.id, ratingKey: title.item.id, duplicateId: current?.id ?? null }]
			: [];
	});
	// Two new copies of one movie: no telling which of them the artwork belongs to.
	const claims = Map.groupBy(found, ({ mediaItemId }) => mediaItemId);
	return found.filter(({ mediaItemId }) => claims.get(mediaItemId)!.length === 1);
}

async function loadKnownTitles(database: Database, serverInstanceId: string) {
	const idsIn = async (
		table:
			| typeof childSelections
			| typeof appliedPosters
			| typeof artworkRevisions
			| typeof artworkSnapshots
	) =>
		(
			await database
				.selectDistinct({ id: table.mediaItemId })
				.from(table)
				.where(and(eq(table.serverInstanceId, serverInstanceId), isNotNull(table.mediaItemId)))
		).map(({ id }) => id!);
	const [rows, children, applied, revisions, snapshots, jellyfin] = await Promise.all([
		database
			.select({
				id: mediaItems.id,
				ratingKey: mediaItems.ratingKey,
				sectionKey: mediaItems.sectionKey,
				type: mediaItems.type,
				tmdbId: mediaItems.tmdbId,
				imdbId: mediaItems.imdbId,
				tvdbId: mediaItems.tvdbId,
				manualMatchPinned: mediaItems.manualMatchPinned,
				sourceRemovedAt: mediaItems.sourceRemovedAt,
				posterUrl: mediaItems.selectedPosterUrl,
				backgroundUrl: mediaItems.selectedBackgroundUrl,
				ignored: mediaItems.ignored,
				reviewedAt: mediaItems.reviewedAt
			})
			.from(mediaItems)
			.where(eq(mediaItems.serverInstanceId, serverInstanceId)),
		idsIn(childSelections),
		idsIn(appliedPosters),
		idsIn(artworkRevisions),
		idsIn(artworkSnapshots),
		jellyfinPickTimes(database)
	]);
	const used = new Set([...children, ...applied, ...jellyfin.map(({ slot }) => slot.mediaItemId)]);
	const recorded = new Set([...revisions, ...snapshots]);
	return rows.map(({ posterUrl, backgroundUrl, ignored, reviewedAt, ...row }): KnownTitle => {
		const remembered = Boolean(
			posterUrl ||
			backgroundUrl ||
			ignored ||
			reviewedAt ||
			row.manualMatchPinned ||
			used.has(row.id)
		);
		return { ...row, remembered, disposable: !remembered && !recorded.has(row.id) };
	});
}

/**
 * Point remembered titles at their new Jellyfin ids, keeping picks, matches and history.
 * Returns the entries that moved; the sync then updates them like any other title.
 */
export async function adoptReturnedTitles(
	database: Database,
	serverInstanceId: string,
	present: readonly ServerTitle[],
	now = new Date()
): Promise<number[]> {
	const returned = findReturnedTitles(await loadKnownTitles(database, serverInstanceId), present);
	const ids = returned.map(({ mediaItemId }) => mediaItemId);
	// Before moving anything: if the sync stops halfway, the next one still checks the artwork.
	await assumeArtworkLost(database, serverInstanceId, ids, now);
	for (const { mediaItemId, ratingKey, duplicateId } of returned) {
		await database.transaction(async (tx) => {
			if (duplicateId !== null) {
				// Its log entries describe the same title and would block the delete.
				await tx.update(events).set({ mediaItemId }).where(eq(events.mediaItemId, duplicateId));
				await tx
					.delete(collectionMemberships)
					.where(eq(collectionMemberships.mediaItemId, duplicateId));
				await tx.delete(mediaItems).where(eq(mediaItems.id, duplicateId));
			}
			await tx.update(mediaItems).set({ ratingKey }).where(eq(mediaItems.id, mediaItemId));
		});
	}
	return ids;
}
