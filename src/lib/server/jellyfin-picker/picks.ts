import { eq } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { settings } from '$lib/server/db/schema';

type Database = LibSQLDatabase<typeof schema>;

const KEY = 'jellyfinPicks';

export interface PickSlot {
	mediaItemId: number;
	kind: 'poster' | 'background' | 'title_card';
	season: number | null;
	episode: number | null;
}
type Picks = Record<string, { url: string; at: number }>;

/** `<title id>:<kind>:<season>:<episode>`; `waiting-picks-sql.ts` builds the same key. */
export const pickKey = (slot: PickSlot) =>
	`${slot.mediaItemId}:${slot.kind}:${slot.season ?? ''}:${slot.episode ?? ''}`;

async function readPicks(database: Database): Promise<Picks> {
	const [row] = await database.select().from(settings).where(eq(settings.key, KEY)).limit(1);
	try {
		return (JSON.parse(row?.value ?? '{}') as Picks | null) ?? {};
	} catch {
		return {};
	}
}

/** Remember artwork chosen in Jellyfin, so it is not mistaken for a replacement. */
export async function recordJellyfinPick(
	database: Database,
	slot: PickSlot,
	url: string
): Promise<void> {
	const picks = { ...(await readPicks(database)), [pickKey(slot)]: { url, at: Date.now() } };
	const value = JSON.stringify(picks);
	await database
		.insert(settings)
		.values({ key: KEY, value })
		.onConflictDoUpdate({ target: settings.key, set: { value } });
}

/** Every slot whose artwork was chosen in Jellyfin, with its address and when, in ms. */
export async function jellyfinPickTimes(
	database: Database
): Promise<{ slot: PickSlot; url: string; at: number }[]> {
	return Object.entries(await readPicks(database)).map(([key, { url, at }]) => {
		const [mediaItemId, kind, season, episode] = key.split(':');
		return {
			slot: {
				mediaItemId: Number(mediaItemId),
				kind: kind as PickSlot['kind'],
				season: season ? Number(season) : null,
				episode: episode ? Number(episode) : null
			},
			url,
			at
		};
	});
}

/** Whether this slot's current pick was made in Jellyfin after PosterPilot last applied it. */
export async function jellyfinPickCheck(
	database: Database
): Promise<(slot: PickSlot, url: string | null | undefined, appliedAt: Date) => boolean> {
	const picks = await readPicks(database);
	return (slot, url, appliedAt) => {
		const pick = picks[pickKey(slot)];
		return pick !== undefined && pick.url === url && pick.at >= appliedAt.getTime();
	};
}
