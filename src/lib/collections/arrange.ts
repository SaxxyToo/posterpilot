/**
 * Turns the collections known from several sources into one list without repeats. TMDB and
 * the server usually both have "Toy Story", and both sit inside "Pixar". Pure and client-safe.
 */

/** TMDB franchise, collection on the server, or a franchise or studio PosterPilot groups itself. */
export type CollectionSource = 'tmdb' | 'native' | 'franchise';

export interface ArrangeableCollection {
	id: string;
	source: CollectionSource;
	/** Local titles in it. */
	memberIds: readonly number[];
}

export interface ArrangedCollection<T> {
	collection: T;
	/** Smaller collections that sit entirely inside this one, largest first. */
	parts: T[];
	/** A whole franchise or studio rather than a single film series. */
	big: boolean;
	/** Sits inside a bigger one, so it can be listed there instead. */
	nested: boolean;
}

/** Of several with the same titles: the server's own can carry artwork itself, so it leads. */
const SOURCE_ORDER: Record<CollectionSource, number> = { native: 0, franchise: 1, tmdb: 2 };

/** From this size a collection inside a franchise is a franchise of its own, like the MCU. */
const MIN_BIG_NESTED = 10;

export function arrangeCollections<T extends ArrangeableCollection>(
	collections: readonly T[]
): ArrangedCollection<T>[] {
	const same = Map.groupBy(collections, ({ memberIds }) =>
		[...new Set(memberIds)].sort((a, b) => a - b).join()
	);
	const distinct = [...same.values()].map((group) => ({
		collection: group.toSorted(
			(a, b) => SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.id.localeCompare(b.id)
		)[0],
		members: new Set(group[0].memberIds),
		franchise: group.some(({ source }) => source === 'franchise')
	}));
	type Entry = (typeof distinct)[number];
	const inside = (small: Entry, large: Entry) =>
		small.members.size > 0 &&
		small.members.size < large.members.size &&
		[...small.members].every((id) => large.members.has(id));
	return distinct.map((entry) => {
		const nested = distinct.some((other) => inside(entry, other));
		const parts = distinct
			.filter((other) => inside(other, entry))
			.sort((a, b) => b.members.size - a.members.size)
			.map(({ collection }) => collection);
		return {
			collection: entry.collection,
			parts,
			big:
				entry.franchise || (parts.length > 0 && (!nested || entry.members.size >= MIN_BIG_NESTED)),
			nested
		};
	});
}
