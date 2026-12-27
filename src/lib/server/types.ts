/**
 * Shared domain types across server modules (media server, tmdb, mediux, posters, jobs).
 * Keeping these in one place lets each module be built and tested independently.
 */

// --- Media server ---

export interface ExternalGuids {
	tmdb?: string;
	imdb?: string;
	tvdb?: string;
}

// --- TMDB ---

export type TmdbMediaType = 'movie' | 'tv';

export interface TmdbResolution {
	tmdbId: string;
	mediaType: TmdbMediaType;
}

/** A top-billed cast member, as shown on the item hero. */
export interface TmdbCastMember {
	name: string;
	character: string | null;
	profileUrl: string | null;
}

/** TMDB's stable, source-qualified franchise identity for a movie. */
export interface TmdbCollectionRef {
	id: string;
	name: string;
}

/**
 * Display metadata for an item, derived from the TMDB detail (+credits) response
 * and the images endpoint. All fields are optional — TMDB may omit any of them.
 */
export interface TmdbMetadata {
	overview: string | null;
	tagline: string | null;
	genres: string[];
	runtime: number | null;
	rating: number | null;
	backdropUrl: string | null;
	logoUrl: string | null;
	seasonCount: number | null;
	episodeCount: number | null;
	cast: TmdbCastMember[];
	/** `belongs_to_collection` for movies; null for ungrouped movies and TV. */
	collection: TmdbCollectionRef | null;
}

// --- MediaUX ---

export type CandidateKind = 'poster' | 'background' | 'season' | 'title_card';
export type ArtworkLanguageProvenance = 'tagged' | 'untagged' | 'unknown';

export interface MediuxCandidate {
	setId: string;
	/** Uploader/author of the owning set, when present in the payload. */
	setAuthor: string | null;
	/** Stable provider-native identity when the source reports one. */
	providerAssetId: string | null;
	/** Canonical destination asset, e.g. https://img.mediux.io/assets/original/<id>.jpg. */
	url: string;
	/** Smaller representation of the same asset when the provider offers one. */
	previewUrl: string | null;
	kind: CandidateKind;
	/** Season number for season posters / title cards; null otherwise. */
	season: number | null;
	/** Episode number for title cards; null otherwise. */
	episode: number | null;
	/** Image pixel dimensions when the provider reports them; used for scoring. */
	width: number | null;
	height: number | null;
	/** Likes, or how many people rated it, when the provider counts them. */
	votes?: number | null;
	/** Average rating out of ten, when the provider has one. */
	rating?: number | null;
	/** Normalized ISO 639-1 code when the source tags the image. */
	language: string | null;
	/** Distinguishes explicit untagged images from missing legacy metadata. */
	languageProvenance: ArtworkLanguageProvenance;
}

export interface MediuxSet {
	setId: string;
	author: string | null;
	candidates: MediuxCandidate[];
}
