import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { collectionMemberships, mediaCollections, mediaItems } from '$lib/server/db/schema';
import type { ServerItemCredits } from '$lib/server/media-server/types';
import { groupFranchises } from './franchises';

type Database = LibSQLDatabase<typeof schema>;

/**
 * Store the franchises and studios found among a server's titles as collections, so every
 * collection feature works on them. Only what changed since the last sync is written.
 */
export async function reconcileFranchises(
	database: Database,
	serverInstanceId: string,
	credits: readonly ServerItemCredits[]
): Promise<void> {
	const now = new Date();
	const items = await database
		.select({
			id: mediaItems.id,
			ratingKey: mediaItems.ratingKey,
			title: mediaItems.title,
			year: mediaItems.year,
			type: mediaItems.type,
			collection: mediaItems.tmdbCollectionName
		})
		.from(mediaItems)
		.where(
			and(eq(mediaItems.serverInstanceId, serverInstanceId), isNull(mediaItems.sourceRemovedAt))
		);
	const byId = new Map(items.map((item) => [item.id, item]));
	const creditsOf = new Map(credits.map((entry) => [entry.id, entry]));
	const groups = groupFranchises(
		items.map((item) => ({
			...item,
			studios: creditsOf.get(item.ratingKey)?.studios ?? [],
			genres: creditsOf.get(item.ratingKey)?.genres ?? []
		}))
	);

	await database.transaction(async (tx) => {
		const stored = await tx
			.select()
			.from(mediaCollections)
			.where(
				and(
					eq(mediaCollections.serverInstanceId, serverInstanceId),
					eq(mediaCollections.source, 'franchise')
				)
			);
		const memberships = await tx
			.select()
			.from(collectionMemberships)
			.where(
				and(
					eq(collectionMemberships.serverInstanceId, serverInstanceId),
					eq(collectionMemberships.source, 'franchise')
				)
			);
		const wantedCollections = new Set<string>();
		const wantedMembers = new Set<string>();
		const memberKey = (collectionId: string, itemId: string) => `${collectionId}:${itemId}`;
		const storedMembers = new Map(
			memberships.map((row) => [memberKey(row.collectionId, row.sourceMemberId), row])
		);
		for (const group of groups) {
			const prior = stored.find((collection) => collection.sourceId === group.id);
			const collectionId = prior?.id ?? randomUUID();
			wantedCollections.add(collectionId);
			if (!prior) {
				await tx.insert(mediaCollections).values({
					id: collectionId,
					serverInstanceId,
					source: 'franchise',
					sourceId: group.id,
					name: group.name,
					firstSeenAt: now,
					lastSyncedAt: now,
					updatedAt: now
				});
			} else {
				await tx
					.update(mediaCollections)
					.set({ name: group.name, lastSyncedAt: now, removedAt: null })
					.where(eq(mediaCollections.id, prior.id));
			}
			for (const itemId of group.itemIds) {
				const item = byId.get(itemId)!;
				const key = memberKey(collectionId, String(itemId));
				wantedMembers.add(key);
				const member = storedMembers.get(key);
				if (!member) {
					await tx.insert(collectionMemberships).values({
						serverInstanceId,
						collectionId,
						mediaItemId: itemId,
						source: 'franchise',
						sourceMemberId: String(itemId),
						title: item.title,
						year: item.year,
						firstSeenAt: now,
						lastSeenAt: now
					});
				} else if (member.removedAt) {
					await tx
						.update(collectionMemberships)
						.set({ mediaItemId: itemId, lastSeenAt: now, removedAt: null })
						.where(eq(collectionMemberships.id, member.id));
				}
			}
		}
		const goneMembers = [...storedMembers]
			.filter(([key, row]) => !row.removedAt && !wantedMembers.has(key))
			.map(([, row]) => row.id);
		if (goneMembers.length) {
			await tx
				.update(collectionMemberships)
				.set({ removedAt: now })
				.where(inArray(collectionMemberships.id, goneMembers));
		}
		const goneCollections = stored
			.filter((collection) => !collection.removedAt && !wantedCollections.has(collection.id))
			.map((collection) => collection.id);
		if (goneCollections.length) {
			await tx
				.update(mediaCollections)
				.set({ removedAt: now, updatedAt: now })
				.where(inArray(mediaCollections.id, goneCollections));
		}
	});
}
