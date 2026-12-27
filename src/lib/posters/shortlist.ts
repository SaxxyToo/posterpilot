/**
 * The few posters worth looking at first for a title, each with the reason it is there.
 * Artwork taste cannot be scored, so this only uses evidence: what was picked for related
 * titles, whose artwork gets picked in general, whole sets, and popularity. Pure and
 * client-safe: the title page, Review, Jellyfin's picker and bulk apply share these rules.
 */
import {
	creatorName,
	styleOf,
	styleTier,
	titleStyle,
	type ArtworkStyle,
	type FranchiseStyle,
	type StyleCandidate
} from './matching-style';
import { isRetiredArtworkUrl } from './retired-links';
import { appreciation, isLiked, mostLikedFirst } from './votes';

export interface ShortlistCandidate extends StyleCandidate {
	url: string;
	language?: string | null;
	languageProvenance?: 'tagged' | 'untagged' | 'unknown';
	votes?: number | null;
	rating?: number | null;
}

export type ShortlistReason =
	/** This creator's posters are on other titles of the same franchise. */
	| { kind: 'franchise'; titles: number }
	| { kind: 'favourite' }
	/** The user has put this creator's posters on this many titles. */
	| { kind: 'habit'; titles: number }
	/** This creator can dress this many of the franchise's titles alike. */
	| { kind: 'franchise_cover'; titles: number; of: number }
	/** The poster comes with matching artwork for the rest of the title. */
	| { kind: 'set'; background: boolean; seasons: number }
	/** Backdrops: by the creator of the poster picked or suggested for this title. */
	| { kind: 'poster_match' }
	/** Backdrops: its set has a poster too. */
	| { kind: 'poster_set' }
	/** Backdrops: tagged as having text on it, which is nearly always the title. */
	| { kind: 'titled'; provider: string }
	| { kind: 'popular'; provider: string }
	/** Nothing speaks for it but that the provider has it. */
	| { kind: 'offered'; provider: string };

export interface ShortlistEntry<T> {
	candidate: T;
	reason: ShortlistReason;
	/** The same creator's other posters for this title, from their other sets. */
	others?: T[];
}

export interface TasteInputs {
	franchise?: readonly FranchiseStyle[];
	/** Names from `creatorName`. */
	favourites?: ReadonlySet<string>;
	/** Titles each creator's posters were picked for, by `creatorName`. */
	habits?: ReadonlyMap<string, number>;
	/** Language text on a poster should be in. Without it, no poster is there on votes alone. */
	language?: string | null;
}

const SHORTLIST_SIZE = 5;
/** Leaves room for something new next to creators already used a lot. */
const MAX_PERSONAL = 4;
/** A creator used once says little about taste. */
const MIN_HABIT_TITLES = 2;
/** How far down a provider's own most-downloaded list still counts as popular. */
const POPULAR_DEPTH = 10;
/** The provider whose artwork is stored in the order it is downloaded most. */
const POPULARITY_PROVIDER = 'theposterdb';

/** Providers without creators, whose visitors vote on artwork instead. */
const VOTED_PROVIDERS = ['fanarttv', 'tmdb'];

/** With titled backdrops preferred, still leaves room for one that matches the poster. */
const MAX_TITLED = 4;

const MAX_OTHERS = 11;

const isRootPoster = (candidate: StyleCandidate) =>
	candidate.kind === 'poster' && candidate.season === null && candidate.episode === null;

const setIdOf = (candidate: StyleCandidate) =>
	JSON.stringify([candidate.provider, candidate.setId]);

export function shortlistPosters<T extends ShortlistCandidate>(
	candidates: readonly T[],
	mediaItemId: number,
	taste: TasteInputs = {}
): ShortlistEntry<T>[] {
	const usable = candidates.filter((candidate) => !isRetiredArtworkUrl(candidate.url));
	const posters = usable.filter(isRootPoster).sort((a, b) => a.id - b.id);
	const byCreator = Map.groupBy(
		posters.filter((candidate) => candidate.setAuthor?.trim()),
		(candidate) => creatorName(candidate.setAuthor as string)
	);
	const setSizes = new Map<string, number>();
	for (const candidate of usable) {
		const key = setIdOf(candidate);
		setSizes.set(key, (setSizes.get(key) ?? 0) + 1);
	}
	/** One poster per creator: the wanted style, then their fullest set, then most popular. */
	const bestOf = (creator: string, style: ArtworkStyle | null = null) =>
		(byCreator.get(creator) ?? []).toSorted(
			(a, b) =>
				styleTier(a, style) - styleTier(b, style) ||
				(setSizes.get(setIdOf(b)) ?? 0) - (setSizes.get(setIdOf(a)) ?? 0) ||
				a.id - b.id
		)[0];

	/** Their other designs, the ones from fuller sets first. */
	const otherPosters = (creator: string, shown: T) => {
		const seen = new Set([shown.url]);
		return (byCreator.get(creator) ?? [])
			.toSorted(
				(a, b) => (setSizes.get(setIdOf(b)) ?? 0) - (setSizes.get(setIdOf(a)) ?? 0) || a.id - b.id
			)
			.filter(({ url }) => !seen.has(url) && seen.add(url))
			.slice(0, MAX_OTHERS);
	};

	const entries = new Map<string, ShortlistEntry<T>>();
	const add = (creator: string, candidate: T | undefined, reason: ShortlistReason) => {
		if (candidate && !entries.has(creator)) entries.set(creator, { candidate, reason });
	};
	const personalReason = (creator: string): ShortlistReason | null => {
		if (taste.favourites?.has(creator)) return { kind: 'favourite' };
		const titles = taste.habits?.get(creator) ?? 0;
		return titles >= MIN_HABIT_TITLES ? { kind: 'habit', titles } : null;
	};

	// The franchise leads: every one of its titles gets the same first choice, so taking
	// them one at a time still ends up with matching posters.
	for (const style of taste.franchise ?? []) {
		const offered = posters.find((candidate) => styleTier(candidate, style) < 2);
		if (!offered?.setAuthor?.trim()) continue;
		const others = style.pickedFor.filter((id) => id !== mediaItemId).length;
		if (!others && style.titles * 2 < style.of) continue;
		const creator = creatorName(offered.setAuthor);
		add(
			creator,
			bestOf(creator, style),
			others
				? { kind: 'franchise', titles: others }
				: (personalReason(creator) ?? {
						kind: 'franchise_cover',
						titles: style.titles,
						of: style.of
					})
		);
		break;
	}

	const personal = [...byCreator.keys()]
		.flatMap((creator) => {
			const reason = personalReason(creator);
			return reason ? [{ creator, reason }] : [];
		})
		.sort(
			(a, b) =>
				Number(b.reason.kind === 'favourite') - Number(a.reason.kind === 'favourite') ||
				(taste.habits?.get(b.creator) ?? 0) - (taste.habits?.get(a.creator) ?? 0) ||
				a.creator.localeCompare(b.creator)
		);
	for (const { creator, reason } of personal) {
		if (entries.size >= MAX_PERSONAL) break;
		add(creator, bestOf(creator), reason);
	}

	// The fullest set, when it really brings more than the poster.
	const fullest = titleStyle(
		usable.filter(({ setAuthor }) => setAuthor && byCreator.has(creatorName(setAuthor)))
	);
	const lead = fullest && posters.find((candidate) => styleTier(candidate, fullest) === 0);
	if (fullest && lead?.setAuthor?.trim()) {
		const set = usable.filter((candidate) => styleTier(candidate, fullest) === 0);
		const background = set.some(({ kind }) => kind === 'background');
		const seasons = new Set(
			set.filter(({ kind }) => kind === 'season').map((candidate) => candidate.season)
		).size;
		if (background || seasons) {
			add(creatorName(lead.setAuthor), lead, { kind: 'set', background, seasons });
		}
	}

	const popular = posters
		.filter((candidate) => candidate.provider === POPULARITY_PROVIDER)
		.slice(0, POPULAR_DEPTH);
	for (const candidate of popular) {
		if (entries.size >= SHORTLIST_SIZE) break;
		if (!candidate.setAuthor?.trim()) continue;
		add(creatorName(candidate.setAuthor), candidate, {
			kind: 'popular',
			provider: candidate.provider
		});
	}

	// Too few creators to choose from: what visitors of the other sites like most.
	for (const provider of taste.language ? VOTED_PROVIDERS : []) {
		const voted = posters.filter(
			(candidate) =>
				candidate.provider === provider &&
				appreciation(candidate) > 0 &&
				(candidate.languageProvenance !== 'tagged' || candidate.language === taste.language)
		);
		for (const candidate of mostLikedFirst(voted)) {
			if (entries.size >= SHORTLIST_SIZE) break;
			add(`${provider}:${candidate.id}`, candidate, { kind: 'popular', provider });
		}
	}
	return [...entries]
		.slice(0, SHORTLIST_SIZE)
		.map(([creator, entry]) => ({ ...entry, others: otherPosters(creator, entry.candidate) }));
}

/**
 * True when the provider says this artwork has text in that language on it. Sources that
 * never say so (MediUX mostly) count as not titled, although some of theirs are. Fanart.tv
 * tags its backdrops with a language too, but keeps text off them.
 */
export function hasTitleOn(
	candidate: Pick<ShortlistCandidate, 'provider' | 'language' | 'languageProvenance'>,
	language: string
): boolean {
	return (
		candidate.provider !== 'fanarttv' &&
		candidate.languageProvenance === 'tagged' &&
		candidate.language === language
	);
}

/** The same artwork with titled pieces moved to the front, otherwise in the order given. */
export function titledFirst<
	T extends Pick<ShortlistCandidate, 'provider' | 'language' | 'languageProvenance'>
>(candidates: readonly T[], language: string): T[] {
	return candidates.toSorted(
		(a, b) => Number(hasTitleOn(b, language)) - Number(hasTitleOn(a, language))
	);
}

/**
 * The same for backdrops. They seldom come with a creator, so after the poster's own style
 * and known creators this leans on what each provider's visitors like most.
 */
export function shortlistBackgrounds<T extends ShortlistCandidate>(
	candidates: readonly T[],
	posterStyle: ArtworkStyle | null,
	taste: TasteInputs = {},
	/** Lead with backdrops that have the title on them in this language. */
	titleLanguage: string | null = null
): ShortlistEntry<T>[] {
	const usable = candidates.filter((candidate) => !isRetiredArtworkUrl(candidate.url));
	const backgrounds = usable
		.filter(
			({ kind, season, episode }) => kind === 'background' && season === null && episode === null
		)
		.sort((a, b) => a.id - b.id);
	const entries = new Map<number, ShortlistEntry<T>>();
	const add = (candidate: T | undefined, reason: ShortlistReason) => {
		if (candidate && entries.size < SHORTLIST_SIZE && !entries.has(candidate.id)) {
			entries.set(candidate.id, { candidate, reason });
		}
	};

	if (titleLanguage) {
		const titled = mostLikedFirst(
			backgrounds.filter(
				(candidate) => candidate.provider === 'tmdb' && hasTitleOn(candidate, titleLanguage)
			)
		);
		for (const candidate of titled.slice(0, MAX_TITLED)) {
			add(candidate, { kind: 'titled', provider: candidate.provider });
		}
	}

	if (posterStyle) {
		const matching = backgrounds
			.filter((candidate) => styleTier(candidate, posterStyle) < 2)
			.sort((a, b) => styleTier(a, posterStyle) - styleTier(b, posterStyle) || a.id - b.id);
		add(matching[0], { kind: 'poster_match' });
	}

	const byCreator = Map.groupBy(
		backgrounds.filter((candidate) => candidate.setAuthor?.trim()),
		(candidate) => creatorName(candidate.setAuthor as string)
	);
	const titlesBy = (creator: string) => taste.habits?.get(creator) ?? 0;
	const known = [...byCreator.keys()]
		.filter((creator) => taste.favourites?.has(creator) || titlesBy(creator) >= MIN_HABIT_TITLES)
		.sort(
			(a, b) =>
				Number(taste.favourites?.has(b) ?? false) - Number(taste.favourites?.has(a) ?? false) ||
				titlesBy(b) - titlesBy(a) ||
				a.localeCompare(b)
		);
	for (const creator of known.slice(0, 2)) {
		add(
			byCreator.get(creator)?.[0],
			taste.favourites?.has(creator)
				? { kind: 'favourite' }
				: { kind: 'habit', titles: titlesBy(creator) }
		);
	}

	// Two at most, so there is always room for the popular ones below.
	const posterSets = new Set(usable.filter(isRootPoster).map(setIdOf));
	const fromSets = backgrounds.filter(
		(candidate) =>
			candidate.setAuthor?.trim() &&
			!entries.has(candidate.id) &&
			posterSets.has(setIdOf(candidate))
	);
	for (const candidate of fromSets.slice(0, entries.size ? 1 : 2)) {
		add(candidate, { kind: 'poster_set' });
	}

	for (const candidate of popularBackgrounds(backgrounds)) {
		add(candidate, {
			kind: isLiked(candidate) ? 'popular' : 'offered',
			provider: candidate.provider
		});
	}
	return [...entries.values()];
}

/**
 * Backdrops from the sites that vote on them: those people like, best first per site, before
 * those nobody has voted for.
 */
export function popularBackgrounds<T extends ShortlistCandidate>(backgrounds: readonly T[]): T[] {
	const ranked = VOTED_PROVIDERS.flatMap((provider) =>
		mostLikedFirst(backgrounds.filter((candidate) => candidate.provider === provider))
	);
	return [...ranked.filter(isLiked), ...ranked.filter((candidate) => !isLiked(candidate))];
}

/**
 * The style the rest of a title's artwork should follow: its own picks (most important
 * first), else the first shortlisted poster. Null when nothing gives a real reason.
 */
export function suggestedStyle(
	candidates: readonly StyleCandidate[],
	picked: readonly (number | null | undefined)[],
	shortlist: readonly ShortlistEntry<StyleCandidate>[]
): ArtworkStyle | null {
	for (const id of picked) {
		const pick = id == null ? undefined : candidates.find((candidate) => candidate.id === id);
		const style = pick && styleOf(pick);
		if (style) return style;
	}
	return shortlist[0] ? styleOf(shortlist[0].candidate) : null;
}

/** As `suggestedStyle`, for callers that must choose something: falls back to the best set. */
export function chooseStyle(
	candidates: readonly ShortlistCandidate[],
	mediaItemId: number,
	options: TasteInputs & { picked?: readonly (number | null | undefined)[] } = {}
): ArtworkStyle | null {
	return (
		suggestedStyle(
			candidates,
			options.picked ?? [],
			shortlistPosters(candidates, mediaItemId, options)
		) ?? titleStyle(candidates.filter((candidate) => !isRetiredArtworkUrl(candidate.url)))
	);
}
