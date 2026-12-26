import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import {
	collectionMemberships,
	mediaCollections,
	mediaItems,
	posterCandidates
} from '$lib/server/db/schema';
import {
	rankFranchiseStyles,
	type FranchiseCandidate,
	type FranchiseStyle
} from '$lib/posters/matching-style';
import type { Taste } from './taste';
import { findEquivalentStagedArtworkCandidate } from '$lib/posters/selection-match';

type Database = LibSQLDatabase<typeof schema>;

/** Titles of a whole franchise that must share a creator before others follow. */
const MIN_FRANCHISE_PICKS = 2;

/**
 * Artwork styles shared across each title's franchise, best first: its film series, and the
 * whole franchise or studio around it once enough of that was picked from one creator. Lists
 * made on the server do not count: "Watch later" has no reason to look alike.
 */
export async function loadFranchiseStyles(
	database: Database,
	serverInstanceId: string,
	itemIds: readonly number[],
	taste: Taste
): Promise<Map<number, FranchiseStyle[]>> {
	const styles = new Map<number, FranchiseStyle[]>();
	if (itemIds.length === 0) return styles;

	const franchiseMembers = and(
		eq(collectionMemberships.serverInstanceId, serverInstanceId),
		inArray(collectionMemberships.source, ['tmdb', 'franchise']),
		isNull(collectionMemberships.removedAt)
	);
	const own = await database
		.selectDistinct({ id: collectionMemberships.collectionId })
		.from(collectionMemberships)
		.innerJoin(
			mediaCollections,
			and(
				eq(mediaCollections.id, collectionMemberships.collectionId),
				isNull(mediaCollections.removedAt)
			)
		)
		.where(and(franchiseMembers, inArray(collectionMemberships.mediaItemId, [...itemIds])));
	if (own.length === 0) return styles;

	const members = await database
		.select({
			collectionId: collectionMemberships.collectionId,
			source: collectionMemberships.source,
			mediaItemId: mediaItems.id,
			posterUrl: mediaItems.selectedPosterUrl,
			posterCandidateId: mediaItems.selectedPosterCandidateId,
			posterProvider: mediaItems.selectedPosterProvider
		})
		.from(collectionMemberships)
		.innerJoin(
			mediaItems,
			and(eq(mediaItems.id, collectionMemberships.mediaItemId), isNull(mediaItems.sourceRemovedAt))
		)
		.where(
			and(
				franchiseMembers,
				inArray(
					collectionMemberships.collectionId,
					own.map((collection) => collection.id)
				)
			)
		);
	const memberIds = [...new Set(members.map((member) => member.mediaItemId))];
	if (memberIds.length < 2) return styles;

	const candidates: (FranchiseCandidate & { url: string })[] = await database
		.select({
			id: posterCandidates.id,
			mediaItemId: posterCandidates.mediaItemId,
			provider: posterCandidates.provider,
			setId: posterCandidates.setId,
			setAuthor: posterCandidates.setAuthor,
			kind: posterCandidates.kind,
			season: posterCandidates.season,
			episode: posterCandidates.episode,
			score: posterCandidates.score,
			url: posterCandidates.url
		})
		.from(posterCandidates)
		.where(
			and(
				eq(posterCandidates.serverInstanceId, serverInstanceId),
				inArray(posterCandidates.mediaItemId, memberIds),
				eq(posterCandidates.kind, 'poster'),
				isNull(posterCandidates.season),
				eq(posterCandidates.active, true)
			)
		);
	const byItem = Map.groupBy(candidates, (candidate) => candidate.mediaItemId);

	const wanted = new Set(itemIds);
	const groups: { series: boolean; memberIds: number[]; ranked: FranchiseStyle[] }[] = [];
	for (const group of Map.groupBy(members, (member) => member.collectionId).values()) {
		const picked = new Set<number>();
		for (const member of group) {
			const pick = findEquivalentStagedArtworkCandidate(byItem.get(member.mediaItemId) ?? [], {
				url: member.posterUrl,
				candidateId: member.posterCandidateId,
				provider: member.posterProvider
			});
			if (pick) picked.add(pick.id);
		}
		const ranked = rankFranchiseStyles(
			group.flatMap((member) => byItem.get(member.mediaItemId) ?? []),
			picked,
			taste.favourites,
			{
				habits: taste.habits,
				creators: new Map(
					group.flatMap(({ mediaItemId }) => {
						const creator = taste.creators.get(mediaItemId);
						return creator ? [[mediaItemId, creator] as const] : [];
					})
				)
			}
		);
		groups.push({
			series: group[0].source === 'tmdb',
			memberIds: group.map(({ mediaItemId }) => mediaItemId),
			ranked
		});
	}
	groups.sort((a, b) => a.memberIds.length - b.memberIds.length);
	for (const id of wanted) {
		const own = groups.filter(({ memberIds }) => memberIds.includes(id));
		if (own.length === 0) continue;
		const series = own.filter((group) => group.series).flatMap(({ ranked }) => ranked);
		const whole = own
			.filter((group) => !group.series)
			.flatMap(({ ranked }) => ranked)
			.filter(
				({ pickedFor }) => pickedFor.filter((other) => other !== id).length >= MIN_FRANCHISE_PICKS
			);
		// What was picked in the series itself says most, then the franchise, then coverage.
		styles.set(id, series[0]?.pickedFor.length ? [...series, ...whole] : [...whole, ...series]);
	}
	return styles;
}
