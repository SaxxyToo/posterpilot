/**
 * Whole franchises and studios, which TMDB does not have as collections. Titles belong by
 * studio, or by series and title where a studio makes other things too.
 */

export interface FranchiseTitle {
	id: number;
	title: string;
	type: 'movie' | 'show';
	studios: readonly string[];
	genres: readonly string[];
	/** Name of its TMDB collection. */
	collection: string | null;
}

export interface FranchiseGroup {
	/** Stable id, stored as the collection's source id. */
	id: string;
	name: string;
	itemIds: number[];
}

interface FranchiseRule {
	id: string;
	name: string;
	includes(title: FranchiseTitle): boolean;
}

const madeBy = (studio: RegExp) => (title: FranchiseTitle) =>
	title.studios.some((name) => studio.test(name));
const called = (pattern: RegExp) => (title: FranchiseTitle) =>
	pattern.test(title.title) || pattern.test(title.collection ?? '');

const pixar = madeBy(/^pixar/i);
const disney = madeBy(/^walt disney (pictures|productions|animation|feature animation)/i);

const RULES: FranchiseRule[] = [
	{ id: 'marvel', name: 'Marvel', includes: madeBy(/^marvel\b/i) },
	{ id: 'dc', name: 'DC', includes: madeBy(/^dc\b/i) },
	{
		id: 'star-wars',
		name: 'Star Wars',
		includes: called(/\bstar wars\b|\bmandalorian\b|^andor$|^ahsoka$|\bboba fett\b/i)
	},
	{ id: 'star-trek', name: 'Star Trek', includes: called(/\bstar trek\b/i) },
	{
		id: 'wizarding-world',
		name: 'Wizarding World',
		includes: called(/\bharry potter\b|\bfantastic beasts\b/i)
	},
	{
		id: 'middle-earth',
		name: 'Middle-earth',
		includes: called(/\blord of the rings\b|\bthe hobbit\b/i)
	},
	{
		id: 'godzilla-kong',
		name: 'Godzilla & Kong',
		includes: called(/\bgodzilla\b|\bking kong\b|^kong\b/i)
	},
	{
		id: 'disney-classics',
		name: 'Disney Classics',
		// Drawn and computer-animated films; the studio's live action looks nothing alike.
		includes: (title) =>
			title.type === 'movie' &&
			title.genres.some((genre) => /^animation$/i.test(genre)) &&
			disney(title) &&
			!pixar(title) &&
			!called(/\bice age\b/i)(title)
	},
	{ id: 'pixar', name: 'Pixar', includes: pixar },
	{ id: 'dreamworks', name: 'DreamWorks Animation', includes: madeBy(/^dreamworks animation/i) },
	{ id: 'illumination', name: 'Illumination', includes: madeBy(/^illumination\b/i) },
	{ id: 'studio-ghibli', name: 'Studio Ghibli', includes: madeBy(/^studio ghibli/i) }
];

/** The franchises with at least two titles here. */
export function groupFranchises(titles: readonly FranchiseTitle[]): FranchiseGroup[] {
	const series = Map.groupBy(
		titles.filter(({ collection }) => collection),
		({ collection }) => collection
	);
	return RULES.flatMap(({ id, name, includes }) => {
		const members = new Set(titles.filter(includes).map((title) => title.id));
		// Studio credits are patchy: a series mostly in the franchise is in it entirely.
		for (const films of series.values()) {
			const known = films.filter((film) => members.has(film.id)).length;
			if (known && known * 2 >= films.length) for (const film of films) members.add(film.id);
		}
		return members.size < 2 ? [] : [{ id, name, itemIds: [...members].sort((a, b) => a - b) }];
	});
}
