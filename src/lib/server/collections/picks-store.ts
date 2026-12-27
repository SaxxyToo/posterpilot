import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type { SQLiteUpdateSetSource } from 'drizzle-orm/sqlite-core';
import type * as schema from '$lib/server/db/schema';
import {
	collectionMemberships,
	mediaCollections,
	mediaItems,
	posterCandidates
} from '$lib/server/db/schema';

type Database = LibSQLDatabase<typeof schema>;
export type CollectionPickKind = 'poster' | 'background';

export interface CollectionPick {
	mediaItemId: number;
	kind: CollectionPickKind;
	candidateId: number;
}

/** The page showed artwork or titles that are no longer there. Nothing was saved. */
export class CollectionPicksChangedError extends Error {
	constructor() {
		super('collection_picks_changed');
		this.name = 'CollectionPicksChangedError';
	}
}

const CHUNK = 400;

/** Titles of this collection that are in the library, out of the ones asked for. */
function membersOf(database: Pick<Database, 'select'>, serverInstanceId: string, id: string) {
	return database
		.select({ id: mediaItems.id })
		.from(collectionMemberships)
		.innerJoin(
			mediaCollections,
			and(
				eq(mediaCollections.id, collectionMemberships.collectionId),
				isNull(mediaCollections.removedAt)
			)
		)
		.innerJoin(
			mediaItems,
			and(eq(mediaItems.id, collectionMemberships.mediaItemId), isNull(mediaItems.sourceRemovedAt))
		)
		.where(
			and(
				eq(collectionMemberships.serverInstanceId, serverInstanceId),
				eq(collectionMemberships.collectionId, id),
				eq(collectionMemberships.availableLocally, true),
				isNull(collectionMemberships.removedAt),
				eq(mediaItems.serverInstanceId, serverInstanceId)
			)
		);
}

/** Save exactly the artwork shown for these titles, all of it or none. Nothing is applied. */
export async function saveCollectionPicks(
	database: Database,
	serverInstanceId: string,
	collectionId: string,
	picks: readonly CollectionPick[]
): Promise<void> {
	await database.transaction(async (tx) => {
		const members = new Set(
			(await membersOf(tx, serverInstanceId, collectionId)).map(({ id }) => id)
		);
		const ids = picks.map(({ candidateId }) => candidateId);
		const candidates = new Map<
			number,
			{ id: number; mediaItemId: number; url: string; kind: string; provider: string }
		>();
		for (let start = 0; start < ids.length; start += CHUNK) {
			const rows = await tx
				.select({
					id: posterCandidates.id,
					mediaItemId: posterCandidates.mediaItemId,
					url: posterCandidates.url,
					kind: posterCandidates.kind,
					provider: posterCandidates.provider
				})
				.from(posterCandidates)
				.where(
					and(
						inArray(posterCandidates.id, ids.slice(start, start + CHUNK)),
						eq(posterCandidates.serverInstanceId, serverInstanceId),
						eq(posterCandidates.active, true),
						isNull(posterCandidates.season),
						isNull(posterCandidates.episode)
					)
				);
			for (const row of rows) candidates.set(row.id, row);
		}
		const changedAt = new Date();
		const patches = new Map<number, SQLiteUpdateSetSource<typeof mediaItems>>();
		for (const { mediaItemId, kind, candidateId } of picks) {
			const candidate = candidates.get(candidateId);
			if (
				!members.has(mediaItemId) ||
				candidate?.mediaItemId !== mediaItemId ||
				candidate.kind !== kind
			) {
				throw new CollectionPicksChangedError();
			}
			const { id, url, provider } = candidate;
			patches.set(mediaItemId, {
				...patches.get(mediaItemId),
				...(kind === 'poster'
					? {
							selectedPosterUrl: url,
							selectedPosterCandidateId: id,
							selectedPosterProvider: provider
						}
					: {
							selectedBackgroundUrl: url,
							selectedBackgroundCandidateId: id,
							selectedBackgroundProvider: provider
						})
			});
		}
		for (const [mediaItemId, patch] of patches) {
			await tx
				.update(mediaItems)
				.set({
					...patch,
					selectionUpdatedAt: changedAt,
					selectionRevision: sql`${mediaItems.selectionRevision} + 1`,
					updatedAt: changedAt
				})
				.where(eq(mediaItems.id, mediaItemId));
		}
	});
}

/** Forget the artwork picked for one title. What is applied stays. */
export async function clearCollectionPick(
	database: Database,
	serverInstanceId: string,
	collectionId: string,
	mediaItemId: number,
	kind: CollectionPickKind
): Promise<void> {
	const members = await membersOf(database, serverInstanceId, collectionId);
	if (!members.some(({ id }) => id === mediaItemId)) throw new CollectionPicksChangedError();
	const changedAt = new Date();
	await database
		.update(mediaItems)
		.set({
			...(kind === 'poster'
				? {
						selectedPosterUrl: null,
						selectedPosterCandidateId: null,
						selectedPosterProvider: null
					}
				: {
						selectedBackgroundUrl: null,
						selectedBackgroundCandidateId: null,
						selectedBackgroundProvider: null
					}),
			selectionUpdatedAt: changedAt,
			selectionRevision: sql`${mediaItems.selectionRevision} + 1`,
			updatedAt: changedAt
		})
		.where(eq(mediaItems.id, mediaItemId));
}
