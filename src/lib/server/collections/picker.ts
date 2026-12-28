import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import { mediaItems, posterCandidates } from '$lib/server/db/schema';
import { backdropLooks } from '$lib/posters/backdrop-looks';
import {
	creatorKey,
	matchingOptions,
	matchingSlots,
	type MatchingSlot
} from '$lib/posters/matching-report';
import { isRetiredArtworkUrl } from '$lib/posters/retired-links';
import { findEquivalentStagedArtworkCandidate } from '$lib/posters/selection-match';
import {
	shortlistBackgrounds,
	shortlistPosters,
	suggestedStyle,
	type ShortlistReason
} from '$lib/posters/shortlist';
import { loadFranchiseStyles } from '$lib/server/posters/franchise-styles';
import { mostLikedFirst } from '$lib/posters/votes';
import type { Taste } from '$lib/server/posters/taste';
import { isArtworkLanguageEligible, type ArtworkLanguagePolicy } from '$lib/tmdb-artwork-language';

type Database = LibSQLDatabase<typeof schema>;

export interface PickerImage {
	mediaItemId: number;
	candidateId: number;
	provider: string;
	/** Address of a small version, for the thumbnail proxy. */
	url: string;
	votes: number | null;
	rating: number | null;
}

export interface CollectionLook {
	key: string;
	kind: 'titled' | 'plain' | 'creator';
	author: string | null;
	provider: string | null;
	setId: string | null;
	favourite: boolean;
	/** Which of the creator's `designs` sets this is, from 1. */
	design: number;
	designs: number;
	/** How many titles have exactly this look's artwork picked. */
	used: number;
	images: PickerImage[];
}

export interface TitleOption extends PickerImage {
	author: string | null;
	reason: ShortlistReason;
	picked: boolean;
	/** The same creator's other posters for this title. */
	others: (PickerImage & { picked: boolean })[];
}

export interface TitleOptions {
	/** What is picked now, also when it is not among the options. Null when nothing is. */
	pickedUrl: string | null;
	options: TitleOption[];
}

export interface CollectionPicker {
	posterLooks: CollectionLook[];
	backdropLooks: CollectionLook[];
	/** Titles whose picked posters share one creator. */
	matching: number;
	/** Titles never searched for artwork, or whose results point to a site that closed. */
	unsearched: number[];
	/** Posters by everyone else, for titles some look has none for. */
	fillers: Record<number, (PickerImage & { author: string | null; picked: boolean })[]>;
	titles: Record<number, { poster: TitleOptions; background: TitleOptions }>;
}

const CHUNK = 400;
const MAX_FILLERS = 24;

/**
 * Everything the collection page offers: looks for the whole collection, and for each title
 * the same shortlists its own page has.
 */
export async function loadCollectionPicker(
	database: Database,
	serverInstanceId: string,
	itemIds: readonly number[],
	options: {
		taste: Taste;
		languagePolicy: ArtworkLanguagePolicy;
		titleLanguage: string | null;
		preferTitled: boolean;
		/** Off when suggestions are turned off: titles then only show what is picked. */
		suggest: boolean;
	}
): Promise<CollectionPicker> {
	const { taste, languagePolicy, titleLanguage, preferTitled, suggest } = options;
	const items: {
		id: number;
		hasCandidates: boolean;
		searchedAt: Date | null;
		posterUrl: string | null;
		posterCandidateId: number | null;
		posterProvider: string | null;
		backgroundUrl: string | null;
		backgroundCandidateId: number | null;
		backgroundProvider: string | null;
	}[] = [];
	const loaded: (Pick<
		typeof posterCandidates.$inferSelect,
		| 'id'
		| 'mediaItemId'
		| 'provider'
		| 'setId'
		| 'setAuthor'
		| 'kind'
		| 'season'
		| 'episode'
		| 'score'
		| 'url'
		| 'previewUrl'
		| 'language'
		| 'languageProvenance'
		| 'votes'
		| 'rating'
	> & { slot: string })[] = [];
	for (let start = 0; start < itemIds.length; start += CHUNK) {
		const chunk = itemIds.slice(start, start + CHUNK);
		const [itemRows, candidateRows] = await Promise.all([
			database
				.select({
					id: mediaItems.id,
					hasCandidates: mediaItems.hasCandidates,
					searchedAt: mediaItems.discoveryCompletedAt,
					posterUrl: mediaItems.selectedPosterUrl,
					posterCandidateId: mediaItems.selectedPosterCandidateId,
					posterProvider: mediaItems.selectedPosterProvider,
					backgroundUrl: mediaItems.selectedBackgroundUrl,
					backgroundCandidateId: mediaItems.selectedBackgroundCandidateId,
					backgroundProvider: mediaItems.selectedBackgroundProvider
				})
				.from(mediaItems)
				.where(
					and(eq(mediaItems.serverInstanceId, serverInstanceId), inArray(mediaItems.id, chunk))
				),
			database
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
					url: posterCandidates.url,
					previewUrl: posterCandidates.previewUrl,
					language: posterCandidates.language,
					languageProvenance: posterCandidates.languageProvenance,
					votes: posterCandidates.votes,
					rating: posterCandidates.rating
				})
				.from(posterCandidates)
				.where(
					and(
						eq(posterCandidates.serverInstanceId, serverInstanceId),
						inArray(posterCandidates.mediaItemId, chunk),
						inArray(posterCandidates.kind, ['poster', 'background']),
						isNull(posterCandidates.season),
						isNull(posterCandidates.episode),
						eq(posterCandidates.active, true)
					)
				)
				.orderBy(asc(posterCandidates.id))
		]);
		items.push(...itemRows);
		loaded.push(...candidateRows.map((row) => ({ ...row, slot: String(row.mediaItemId) })));
	}
	type Candidate = (typeof loaded)[number];
	const all = Map.groupBy(loaded, (candidate) => candidate.mediaItemId);
	const usable = loaded.filter(
		(candidate) =>
			!isRetiredArtworkUrl(candidate.url) && isArtworkLanguageEligible(candidate, languagePolicy)
	);
	const byItem = Map.groupBy(usable, (candidate) => candidate.mediaItemId);

	const pickedOf = (item: (typeof items)[number], kind: 'poster' | 'background') =>
		findEquivalentStagedArtworkCandidate(
			(all.get(item.id) ?? []).filter((candidate) => candidate.kind === kind),
			kind === 'poster'
				? {
						url: item.posterUrl,
						candidateId: item.posterCandidateId,
						provider: item.posterProvider
					}
				: {
						url: item.backgroundUrl,
						candidateId: item.backgroundCandidateId,
						provider: item.backgroundProvider
					}
		);
	const picked = new Map(
		items.map((item) => [
			item.id,
			{ poster: pickedOf(item, 'poster'), background: pickedOf(item, 'background') }
		])
	);

	const image = (candidate: Candidate): PickerImage => ({
		mediaItemId: candidate.mediaItemId,
		candidateId: candidate.id,
		provider: candidate.provider,
		url: candidate.previewUrl ?? candidate.url,
		votes: candidate.votes,
		rating: candidate.rating
	});
	/** In the order the page lists its titles. */
	const images = (picks: ReadonlyMap<unknown, Candidate>) => {
		const chosen = new Map([...picks.values()].map((pick) => [pick.mediaItemId, pick]));
		return itemIds.flatMap((id) => {
			const pick = chosen.get(id);
			return pick ? [image(pick)] : [];
		});
	};

	const slots: MatchingSlot[] = items.map(({ id }) => {
		const pick = picked.get(id)?.poster;
		return { key: String(id), picked: pick ? creatorKey(pick) : null };
	});
	const posterLooks = matchingOptions(
		slots,
		usable.filter(({ kind, provider }) => kind === 'poster' && provider !== 'tmdb'),
		taste,
		true
	).map(
		({ picks, ...look }): CollectionLook => ({
			...look,
			kind: 'creator',
			used: [...(picks as Map<string, Candidate>).values()].filter(
				(pick) => picked.get(pick.mediaItemId)?.poster?.url === pick.url
			).length,
			images: images(picks as Map<string, Candidate>)
		})
	);
	const backdrops = backdropLooks(usable, {
		titleLanguage,
		preferTitled,
		favourites: taste.favourites
	}).map(
		({ picks, ...look }): CollectionLook => ({
			...look,
			design: 1,
			designs: 1,
			used: [...picks].filter(([id, pick]) => picked.get(id)?.background?.url === pick.url).length,
			images: images(picks)
		})
	);

	const franchises = suggest
		? await loadFranchiseStyles(database, serverInstanceId, itemIds, taste)
		: new Map();
	const titles: CollectionPicker['titles'] = {};
	for (const item of items) {
		const candidates = byItem.get(item.id) ?? [];
		const own = picked.get(item.id)!;
		const posters = suggest
			? shortlistPosters(candidates, item.id, {
					...taste,
					franchise: franchises.get(item.id),
					language: titleLanguage
				})
			: [];
		const backgrounds = suggest
			? shortlistBackgrounds(
					candidates,
					suggestedStyle(candidates, [own.poster?.id], posters),
					taste,
					preferTitled ? titleLanguage : null
				)
			: [];
		const toOptions = (
			entries: typeof posters,
			pick: Candidate | null,
			savedUrl: string | null
		): TitleOptions => ({
			pickedUrl: savedUrl && !isRetiredArtworkUrl(savedUrl) ? (pick?.previewUrl ?? savedUrl) : null,
			options: entries.map(({ candidate, reason, others = [] }) => ({
				...image(candidate),
				author: candidate.setAuthor,
				reason,
				picked: candidate.id === pick?.id,
				others: others.map((other) => ({ ...image(other), picked: other.id === pick?.id }))
			}))
		});
		titles[item.id] = {
			poster: toOptions(posters, own.poster, item.posterUrl),
			background: toOptions(backgrounds, own.background, item.backgroundUrl)
		};
	}

	const fillers: CollectionPicker['fillers'] = {};
	for (const { id } of items) {
		if (posterLooks.every(({ images }) => images.some((image) => image.mediaItemId === id))) {
			continue;
		}
		const posters = (byItem.get(id) ?? []).filter(({ kind }) => kind === 'poster');
		const oneEach = new Map<string, Candidate>();
		for (const poster of posters) {
			const creator = creatorKey(poster);
			if (creator && !oneEach.has(creator)) oneEach.set(creator, poster);
		}
		const others = mostLikedFirst(
			posters.filter(
				({ provider, language, languageProvenance }) =>
					(provider === 'tmdb' || provider === 'fanarttv') &&
					(languageProvenance !== 'tagged' || language === titleLanguage)
			)
		);
		const pickedId = picked.get(id)?.poster?.id;
		fillers[id] = [...new Set([...oneEach.values(), ...others])]
			.slice(0, MAX_FILLERS)
			.map((poster) => ({
				...image(poster),
				author: poster.setAuthor,
				picked: poster.id === pickedId
			}));
	}

	return {
		posterLooks,
		backdropLooks: backdrops,
		matching: matchingSlots(slots),
		unsearched: items
			.filter(
				(item) =>
					(!item.hasCandidates && !item.searchedAt) ||
					(all.get(item.id) ?? []).some(({ url }) => isRetiredArtworkUrl(url))
			)
			.map(({ id }) => id),
		fillers,
		titles
	};
}
