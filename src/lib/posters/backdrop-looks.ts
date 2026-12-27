/**
 * Ways to give every title of a collection the same kind of backdrop. Creators seldom make
 * backdrops for a whole series, so besides them a look can be "all with the title on them"
 * or "all without text". Pure: the collection page's loader uses it.
 */
import { creatorKey } from './matching-report';
import { creatorName } from './matching-style';
import { isRetiredArtworkUrl } from './retired-links';
import { hasTitleOn, popularBackgrounds, type ShortlistCandidate } from './shortlist';
import { mostLikedFirst } from './votes';

export interface BackdropCandidate extends ShortlistCandidate {
	mediaItemId: number;
}

export interface BackdropLook<T> {
	key: string;
	kind: 'titled' | 'plain' | 'creator';
	author: string | null;
	provider: string | null;
	setId: string | null;
	favourite: boolean;
	/** The backdrop for each title this look has one for. */
	picks: Map<number, T>;
}

const MAX_CREATOR_LOOKS = 6;

function firstPerTitle<T extends BackdropCandidate>(ranked: readonly T[]): Map<number, T> {
	const picks = new Map<number, T>();
	for (const candidate of ranked) {
		if (!picks.has(candidate.mediaItemId)) picks.set(candidate.mediaItemId, candidate);
	}
	return picks;
}

export function backdropLooks<T extends BackdropCandidate>(
	candidates: readonly T[],
	options: {
		/** Language a title on a backdrop should be in; null when none is known. */
		titleLanguage: string | null;
		preferTitled: boolean;
		favourites: ReadonlySet<string>;
	}
): BackdropLook<T>[] {
	const backdrops = candidates
		.filter(
			(candidate) =>
				candidate.kind === 'background' &&
				candidate.season === null &&
				candidate.episode === null &&
				!isRetiredArtworkUrl(candidate.url)
		)
		.sort((a, b) => a.id - b.id);
	const uncredited = { author: null, provider: null, setId: null, favourite: false };
	const { titleLanguage } = options;
	const titled: BackdropLook<T> = {
		...uncredited,
		key: 'titled',
		kind: 'titled',
		picks: firstPerTitle(
			titleLanguage
				? mostLikedFirst(backdrops.filter((candidate) => hasTitleOn(candidate, titleLanguage)))
				: []
		)
	};
	const plain: BackdropLook<T> = {
		...uncredited,
		key: 'plain',
		kind: 'plain',
		picks: firstPerTitle(
			popularBackgrounds(
				backdrops.filter(
					({ provider, languageProvenance }) =>
						// Fanart.tv keeps text off its backdrops, whatever their language says.
						provider === 'fanarttv' || languageProvenance === 'untagged'
				)
			)
		)
	};

	const creators: BackdropLook<T>[] = [];
	for (const [key, group] of Map.groupBy(backdrops, creatorKey)) {
		if (key === null) continue;
		const picks = firstPerTitle(group);
		if (picks.size < 2) continue;
		const author = group[0].setAuthor?.trim() || null;
		creators.push({
			key,
			kind: 'creator',
			author,
			provider: group[0].provider,
			setId: group[0].setId,
			favourite: author !== null && options.favourites.has(creatorName(author)),
			picks
		});
	}
	creators.sort(
		(a, b) =>
			Number(b.favourite) - Number(a.favourite) ||
			b.picks.size - a.picks.size ||
			a.key.localeCompare(b.key)
	);
	const general = options.preferTitled ? [titled, plain] : [plain, titled];
	return [...general.filter(({ picks }) => picks.size), ...creators.slice(0, MAX_CREATOR_LOOKS)];
}
