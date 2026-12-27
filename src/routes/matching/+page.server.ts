import type { PageServerLoad } from './$types';
import { db } from '$lib/server/db';
import { getFavouriteCreatorNames } from '$lib/server/posters/favourite-creators';
import { loadMatchingGroups } from '$lib/server/posters/matching-groups';
import { getActiveServerInstance } from '$lib/server/server-instances';

const improves = (group: { matching: number; options: { covers: number }[] }) =>
	group.options.some(({ covers }) => covers > group.matching);

export const load: PageServerLoad = async () => {
	const server = await getActiveServerInstance();
	const groups = server
		? await loadMatchingGroups(db, server.id, await getFavouriteCreatorNames(db))
		: [];
	const itemsUnsearched = new Set(groups.flatMap((group) => group.unsearched));
	return {
		/** Titles in any of these groups that need a search for artwork. */
		unsearched: [...itemsUnsearched],
		complete: groups.filter((group) => group.matching === group.slots.length).length,
		/** Not matching, and no creator found so far would do better. */
		waiting: groups.filter(
			(group) => group.matching < group.slots.length && group.options.length === 0
		).length,
		groups: groups
			// Whole franchises stay listed while they still have titles to search.
			.filter((group) => group.options.length > 0 || (group.big && group.unsearched.length > 0))
			.map(({ kind, id, name, big, unsearched, slots, matching, options }) => ({
				kind,
				id,
				name,
				big,
				unsearched,
				matching,
				total: slots.length,
				options: options.map((option) => ({
					key: option.key,
					author: option.author,
					setId: option.setId,
					provider: option.provider,
					favourite: option.favourite,
					design: option.design,
					designs: option.designs,
					covers: option.picks.size,
					posters: slots.map((slot) => {
						const pick = option.picks.get(slot.key);
						return {
							key: slot.key,
							title: slot.title,
							season: slot.season,
							url: pick ? (pick.previewUrl ?? pick.url) : null
						};
					})
				}))
			}))
			.sort(
				(a, b) =>
					// Groups that could match better come before those that only have other styles.
					Number(improves(b)) - Number(improves(a)) ||
					Number(b.matching > 0) - Number(a.matching > 0) ||
					(b.options[0]?.covers ?? 0) / b.total - (a.options[0]?.covers ?? 0) / a.total ||
					a.name.localeCompare(b.name)
			)
	};
};
