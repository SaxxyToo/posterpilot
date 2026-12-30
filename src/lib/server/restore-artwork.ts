import { and, asc, eq, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { appliedPosters, childSelections, mediaItems, settings } from '$lib/server/db/schema';
import { jellyfinPickTimes, pickKey, type PickSlot } from '$lib/server/jellyfin-picker/picks';
import { lostArtworkTimes } from '$lib/server/lost-artwork';
import { isRetiredArtworkUrl } from '$lib/posters/retired-links';

type Database = LibSQLDatabase<typeof schema>;

const ATTEMPTS_KEY = 'artworkRestores';
/** A dead link or a refused upload must not be tried forever; it stays on the Staged page. */
const MAX_TRIES = 3;
const RETRY_AFTER_MS = 30 * 60_000;

/** What was tried for one loss; a later loss of the same slot starts over. */
type Attempts = Record<string, { lost: number; tries: number; at: number }>;

export interface LostPick {
	key: string;
	mediaItemId: number;
	/** When it was lost, in ms. */
	lost: number;
}

/**
 * Lost artwork whose saved pick is exactly what was in place before. A pick that was changed
 * since, or never applied, is the user's to apply.
 */
export async function listLostPicks(
	database: Database,
	serverInstanceId: string
): Promise<LostPick[]> {
	const lostAt = await lostArtworkTimes(database);
	const [items, children, applied, chosen] = await Promise.all([
		database
			.select({
				id: mediaItems.id,
				poster: mediaItems.selectedPosterUrl,
				background: mediaItems.selectedBackgroundUrl
			})
			.from(mediaItems)
			.where(
				and(
					eq(mediaItems.serverInstanceId, serverInstanceId),
					eq(mediaItems.ignored, false),
					isNull(mediaItems.sourceRemovedAt)
				)
			),
		database
			.select()
			.from(childSelections)
			.where(eq(childSelections.serverInstanceId, serverInstanceId)),
		database
			.select()
			.from(appliedPosters)
			.where(
				and(
					eq(appliedPosters.serverInstanceId, serverInstanceId),
					eq(appliedPosters.status, 'success')
				)
			)
			.orderBy(asc(appliedPosters.appliedAt), asc(appliedPosters.id)),
		jellyfinPickTimes(database)
	]);

	// Oldest first, so what was put in place last wins.
	const inPlace = new Map<string, { url: string; at: number }>();
	for (const { mediaItemId, kind, season, episode, url, appliedAt } of applied) {
		const slot = { mediaItemId, kind: kind ?? 'poster', season, episode };
		inPlace.set(pickKey(slot), { url, at: appliedAt.getTime() });
	}
	for (const { slot, url, at } of chosen) {
		if (at >= (inPlace.get(pickKey(slot))?.at ?? 0)) inPlace.set(pickKey(slot), { url, at });
	}

	const childrenByItem = Map.groupBy(children, (row) => row.mediaItemId);
	return items.flatMap((item) => {
		const root = { season: null, episode: null };
		const saved = [
			{ kind: 'poster' as const, ...root, url: item.poster },
			{ kind: 'background' as const, ...root, url: item.background },
			...(childrenByItem.get(item.id) ?? [])
		];
		return saved.flatMap(({ kind, season, episode, url }) => {
			const slot: PickSlot = { mediaItemId: item.id, kind, season, episode };
			const key = pickKey(slot);
			const lost = lostAt(slot).getTime();
			const before = inPlace.get(key);
			if (!lost || !url || !before || before.url !== url || before.at >= lost) return [];
			return isRetiredArtworkUrl(url) ? [] : [{ key, mediaItemId: item.id, lost }];
		});
	});
}

async function readAttempts(database: Database): Promise<Attempts> {
	const [row] = await database
		.select()
		.from(settings)
		.where(eq(settings.key, ATTEMPTS_KEY))
		.limit(1);
	try {
		return (JSON.parse(row?.value ?? '{}') as Attempts | null) ?? {};
	} catch {
		return {};
	}
}

/**
 * Put artwork back that went away with a replaced file. `apply` queues an ordinary apply for
 * exactly these slots; if it cannot, nothing is recorded and the next call tries again.
 * Returns how many slots were queued.
 */
export async function restoreLostArtwork(
	database: Database,
	serverInstanceId: string,
	apply: (mediaItemIds: number[], slots: ReadonlySet<string>) => Promise<unknown>,
	now = Date.now()
): Promise<number> {
	const picks = await listLostPicks(database, serverInstanceId);
	if (!picks.length) return 0;
	const attempts = await readAttempts(database);
	const due = picks.filter(({ key, lost }) => {
		const last = attempts[key];
		if (!last || last.lost !== lost) return true;
		return last.tries < MAX_TRIES && now - last.at >= RETRY_AFTER_MS;
	});
	if (!due.length) return 0;
	await apply(
		[...new Set(due.map((pick) => pick.mediaItemId))],
		new Set(due.map(({ key }) => key))
	);

	const dueKeys = new Set(due.map(({ key }) => key));
	const kept: Attempts = {};
	for (const { key, lost } of picks) {
		const last = attempts[key]?.lost === lost ? attempts[key] : undefined;
		if (dueKeys.has(key)) kept[key] = { lost, tries: (last?.tries ?? 0) + 1, at: now };
		else if (last) kept[key] = last;
	}
	const value = JSON.stringify(kept);
	await database
		.insert(settings)
		.values({ key: ATTEMPTS_KEY, value })
		.onConflictDoUpdate({ target: settings.key, set: { value } });
	return due.length;
}
