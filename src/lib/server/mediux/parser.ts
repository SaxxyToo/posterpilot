/**
 * Pure mapping from MediUX Public API responses (https://docs.mediux.io/api) to
 * artwork candidates. Responses are validated, so an API change surfaces as a failed
 * discovery instead of looking like a title with no artwork.
 */

import { z } from 'zod';
import type { CandidateKind, MediuxCandidate, MediuxSet } from '$lib/server/types';

const IMAGE_BASE = 'https://img.mediux.io/assets';
/** MediUX's language code for artwork without any text. */
const TEXTLESS = 'xx';

const assetSchema = z.object({
	id: z.string().regex(/^[0-9a-f-]{36}$/i),
	extension: z.string().regex(/^[a-z0-9]{2,5}$/),
	language: z.string().nullable(),
	width: z.number().positive(),
	height: z.number().positive(),
	set: z.object({ id: z.number() }).nullable(),
	creator: z.object({ id: z.string(), username: z.string() }),
	createdAt: z.string()
});

const titleSchema = z.object({
	data: z.object({
		id: z.number(),
		seasons: z.array(z.object({ id: z.number(), seasonNumber: z.number() })).optional()
	})
});

const titleAssetsSchema = z.object({
	data: z.object({ posters: z.array(assetSchema), backdrops: z.array(assetSchema) })
});

const seasonAssetsSchema = z.object({
	data: z.object({
		posters: z.array(assetSchema),
		episodes: z.array(z.object({ episodeNumber: z.number(), titlecards: z.array(assetSchema) }))
	})
});

type MediuxAsset = z.infer<typeof assetSchema>;

/** One API asset together with the slot of the title it was made for. */
export interface SlottedAsset {
	asset: MediuxAsset;
	kind: CandidateKind;
	season: number | null;
	episode: number | null;
}

export interface MediuxTitle {
	id: number;
	seasons: { id: number; seasonNumber: number }[];
}

export function parseTitle(json: unknown): MediuxTitle {
	const { id, seasons } = titleSchema.parse(json).data;
	return { id, seasons: seasons ?? [] };
}

/** Posters and backdrops made for a movie or for a show as a whole. */
export function parseTitleAssets(json: unknown): SlottedAsset[] {
	const { posters, backdrops } = titleAssetsSchema.parse(json).data;
	const root = { season: null, episode: null };
	return [
		...posters.map((asset) => ({ asset, kind: 'poster' as const, ...root })),
		...backdrops.map((asset) => ({ asset, kind: 'background' as const, ...root }))
	];
}

/** Season posters plus the title cards of every episode in that season. */
export function parseSeasonAssets(json: unknown, season: number): SlottedAsset[] {
	const { posters, episodes } = seasonAssetsSchema.parse(json).data;
	return [
		...posters.map((asset) => ({ asset, kind: 'season' as const, season, episode: null })),
		...episodes.flatMap(({ episodeNumber, titlecards }) =>
			titlecards.map((asset) => ({
				asset,
				kind: 'title_card' as const,
				season,
				episode: episodeNumber
			}))
		)
	];
}

function toCandidate(
	{ asset, kind, season, episode }: SlottedAsset,
	setId: string
): MediuxCandidate {
	const textless = asset.language === TEXTLESS;
	return {
		setId,
		setAuthor: asset.creator.username,
		providerAssetId: asset.id,
		url: `${IMAGE_BASE}/original/${asset.id}.${asset.extension}`,
		previewUrl: `${IMAGE_BASE}/w300/${asset.id}.avif`,
		kind,
		season,
		episode,
		width: asset.width,
		height: asset.height,
		language: textless ? null : asset.language,
		languageProvenance: textless ? 'untagged' : asset.language ? 'tagged' : 'unknown'
	};
}

/** Group assets back into their creators' sets, newest set first. */
export function groupIntoSets(assets: SlottedAsset[]): MediuxSet[] {
	const sets = new Map<string, MediuxSet & { newest: string }>();
	for (const slotted of assets) {
		const { asset } = slotted;
		// Images uploaded outside a set are grouped per creator.
		const setId = asset.set ? String(asset.set.id) : `creator-${asset.creator.id}`;
		let set = sets.get(setId);
		if (!set) {
			set = { setId, author: asset.creator.username, candidates: [], newest: '' };
			sets.set(setId, set);
		}
		set.candidates.push(toCandidate(slotted, setId));
		// ISO 8601 UTC instants order lexicographically.
		if (asset.createdAt > set.newest) set.newest = asset.createdAt;
	}
	return [...sets.values()]
		.sort((a, b) => (a.newest < b.newest ? 1 : a.newest > b.newest ? -1 : 0))
		.map(({ setId, author, candidates }) => ({ setId, author, candidates }));
}
