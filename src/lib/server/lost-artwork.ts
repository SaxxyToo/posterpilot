import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { artworkRevisions, artworkSnapshots, mediaItems, settings } from '$lib/server/db/schema';
import type { MediaServer } from '$lib/server/media-server';
import { jellyfinPickTimes, pickKey, type PickSlot } from '$lib/server/jellyfin-picker/picks';

type Database = LibSQLDatabase<typeof schema>;
type ArtworkServer = Pick<MediaServer, 'readArtwork' | 'listSeasons' | 'listEpisodes'>;

/** Slots whose artwork went away with the old file, by slot key: when, in seconds. */
const LOST_KEY = 'lostArtwork';
/** The Jellyfin episode each applied title card was last seen on, by slot key. */
const EPISODES_KEY = 'titleCardEpisodes';

async function readRecord<T>(database: Database, key: string): Promise<Record<string, T>> {
	const [row] = await database.select().from(settings).where(eq(settings.key, key)).limit(1);
	try {
		return (JSON.parse(row?.value ?? '{}') as Record<string, T> | null) ?? {};
	} catch {
		return {};
	}
}

async function writeRecord(database: Database, key: string, record: object): Promise<void> {
	const value = JSON.stringify(record);
	await database
		.insert(settings)
		.values({ key, value })
		.onConflictDoUpdate({ target: settings.key, set: { value } });
}

/**
 * When a slot's artwork was lost; the epoch when it was not. Applied then or later means in
 * place: times are whole seconds, and applying right after a sync can fall in the same one.
 */
export async function lostArtworkTimes(database: Database): Promise<(slot: PickSlot) => Date> {
	const lost = await readRecord<number>(database, LOST_KEY);
	return (slot) => new Date((lost[pickKey(slot)] ?? 0) * 1000);
}

interface AppliedSlot {
	slot: PickSlot;
	/** Fingerprints that mean "still ours"; null when chosen in Jellyfin, which records none. */
	expected: Set<string> | null;
	/** When it was put in place, in seconds. */
	at: number;
}

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

/** What is supposed to be in place: applied and not undone, or chosen in Jellyfin. */
async function appliedSlots(
	database: Database,
	serverInstanceId: string,
	mediaItemIds?: readonly number[]
): Promise<Map<string, AppliedSlot>> {
	const rows = await database
		.select({
			mediaItemId: artworkRevisions.mediaItemId,
			kind: artworkRevisions.kind,
			season: artworkRevisions.season,
			episode: artworkRevisions.episode,
			action: artworkRevisions.action,
			proposed: artworkRevisions.proposedFingerprint,
			served: artworkSnapshots.sha256,
			createdAt: artworkRevisions.createdAt
		})
		.from(artworkRevisions)
		.leftJoin(artworkSnapshots, eq(artworkSnapshots.id, artworkRevisions.afterSnapshotId))
		.where(
			and(
				eq(artworkRevisions.serverInstanceId, serverInstanceId),
				eq(artworkRevisions.destination, 'server'),
				eq(artworkRevisions.outcome, 'success'),
				inArray(artworkRevisions.action, ['apply', 'undo']),
				isNull(artworkRevisions.mediaCollectionId),
				mediaItemIds ? inArray(artworkRevisions.mediaItemId, [...mediaItemIds]) : undefined
			)
		)
		.orderBy(asc(artworkRevisions.createdAt), asc(artworkRevisions.completedAt));
	const slots = new Map<string, AppliedSlot>();
	for (const { mediaItemId, kind, season, episode, action, proposed, served, createdAt } of rows) {
		if (mediaItemId === null) continue;
		const slot = { mediaItemId, kind, season, episode };
		if (action === 'undo') {
			slots.delete(pickKey(slot));
			continue;
		}
		const expected = new Set([proposed, served].filter((hash) => hash !== null));
		slots.set(pickKey(slot), { slot, expected, at: seconds(createdAt) });
	}
	const wanted = mediaItemIds && new Set(mediaItemIds);
	for (const { slot, at } of await jellyfinPickTimes(database)) {
		if (wanted && !wanted.has(slot.mediaItemId)) continue;
		const applied = slots.get(pickKey(slot));
		const pickedAt = Math.floor(at / 1000);
		if (!applied || pickedAt >= applied.at) {
			slots.set(pickKey(slot), { slot, expected: null, at: pickedAt });
		}
	}
	return slots;
}

/**
 * Treat everything applied to these titles as gone. Their files were replaced, and Jellyfin
 * may or may not have found the artwork again; `checkLostArtwork` takes back what it did.
 */
export async function assumeArtworkLost(
	database: Database,
	serverInstanceId: string,
	mediaItemIds: readonly number[],
	now = new Date()
): Promise<void> {
	if (!mediaItemIds.length) return;
	const slots = await appliedSlots(database, serverInstanceId, mediaItemIds);
	if (!slots.size) return;
	const lost = await readRecord<number>(database, LOST_KEY);
	for (const key of slots.keys()) lost[key] = seconds(now);
	await writeRecord(database, LOST_KEY, lost);
}

/** Finds the Jellyfin item that carries a slot, asking for each season only once. */
function targetFinder(server: ArtworkServer) {
	const requests = new Map<string, ReturnType<MediaServer['listSeasons']>>();
	const once = (key: string, load: () => ReturnType<MediaServer['listSeasons']>) => {
		const pending = requests.get(key) ?? load();
		requests.set(key, pending);
		return pending;
	};
	return async (rootId: string, { season, episode }: PickSlot): Promise<string | null> => {
		if (season === null) return rootId;
		const seasons = await once(`show:${rootId}`, () => server.listSeasons(rootId));
		const seasonId = seasons.find((row) => row.number === season)?.id;
		if (!seasonId || episode === null) return seasonId ?? null;
		const episodes = await once(`season:${seasonId}`, () => server.listEpisodes(seasonId));
		return episodes.find((row) => row.number === episode)?.id ?? null;
	};
}

/**
 * Compare artwork that may have gone with a replaced file against what Jellyfin shows now.
 * Whatever is missing or different counts as waiting again, so it appears on the Staged page;
 * nothing is applied from here. Returns how many slots are waiting because of it.
 *
 * A new episode file is a new episode to Jellyfin while its show stays the same, so title
 * cards are followed by episode. The first look at a card only remembers its episode.
 */
export async function checkLostArtwork(input: {
	database: Database;
	server: ArtworkServer;
	serverInstanceId: string;
	/** Called before each slot that needs the server. */
	onCheck?: () => Promise<unknown>;
	now?: Date;
}): Promise<number> {
	const { database, server, serverInstanceId, now = new Date() } = input;
	if (!server.readArtwork) return 0;
	const [slots, lost, episodes, items] = await Promise.all([
		appliedSlots(database, serverInstanceId),
		readRecord<number>(database, LOST_KEY),
		readRecord<string>(database, EPISODES_KEY),
		database
			.select({ id: mediaItems.id, ratingKey: mediaItems.ratingKey })
			.from(mediaItems)
			.where(
				and(eq(mediaItems.serverInstanceId, serverInstanceId), isNull(mediaItems.sourceRemovedAt))
			)
	]);
	const rootIds = new Map(items.map(({ id, ratingKey }) => [id, ratingKey]));
	const findTarget = targetFinder(server);
	let waiting = 0;
	for (const [key, { slot, expected, at }] of slots) {
		// Applied again since: nothing is missing any more.
		if (lost[key] !== undefined && at >= lost[key]) delete lost[key];
		const rootId = rootIds.get(slot.mediaItemId);
		if (!rootId || (lost[key] === undefined && slot.kind !== 'title_card')) continue;
		await input.onCheck?.();
		try {
			const target = await findTarget(rootId, slot);
			// Not in the library right now, so there is nothing to put artwork on.
			if (!target) continue;
			if (slot.kind === 'title_card') {
				const known = episodes[key];
				episodes[key] = target;
				if (lost[key] === undefined && (known === undefined || known === target)) continue;
			}
			// Until the comparison succeeds the slot counts as lost, and is looked at next time.
			lost[key] ??= seconds(now);
			const artwork = await server.readArtwork(
				target,
				slot.kind === 'background' ? 'background' : 'poster'
			);
			const hash =
				artwork && createHash('sha256').update(new Uint8Array(artwork.data)).digest('hex');
			if (hash && (!expected?.size || expected.has(hash))) delete lost[key];
			else waiting++;
		} catch {
			if (lost[key] !== undefined) waiting++;
		}
	}
	await writeRecord(database, LOST_KEY, lost);
	await writeRecord(database, EPISODES_KEY, episodes);
	return waiting;
}
