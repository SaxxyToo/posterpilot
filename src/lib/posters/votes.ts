/**
 * What a provider's visitors think of an image. Fanart.tv counts likes; TMDB has people rate
 * images out of ten. The two do not compare, so artwork is only ranked by votes within one
 * provider. Pure and client-safe.
 */
export interface Voted {
	provider: string;
	/** Likes (Fanart.tv) or how many people rated it (TMDB). Null when never recorded. */
	votes?: number | null;
	/** TMDB's average out of ten. */
	rating?: number | null;
}

/** The middle of TMDB's scale: what an image nobody rated is worth. */
const NEUTRAL_RATING = 5;
/** Votes it takes before a rating counts for more than the neutral one. */
const RATING_WEIGHT = 5;

/** Higher is better liked. Only comparable between artwork of the same provider. */
export function appreciation({ votes, rating }: Voted): number {
	if (!votes || votes < 0) return 0;
	if (rating === null || rating === undefined) return votes;
	// One 10/10 must not beat a dozen people averaging 7.
	return ((rating - NEUTRAL_RATING) * votes) / (votes + RATING_WEIGHT);
}

/** Best liked first; ties keep the order they are in. */
export function mostLikedFirst<T extends Voted>(artwork: readonly T[]): T[] {
	return artwork.toSorted((a, b) => appreciation(b) - appreciation(a));
}

/** False only when votes were recorded and nobody, or hardly anybody, liked it. */
export function isLiked(artwork: Voted): boolean {
	return artwork.votes === null || artwork.votes === undefined || appreciation(artwork) > 0;
}

/** Best liked first within each provider, leaving the providers in the order they come. */
export function mostLikedPerProvider<T extends Voted>(artwork: readonly T[]): T[] {
	return [...Map.groupBy(artwork, ({ provider }) => provider).values()].flatMap(mostLikedFirst);
}
