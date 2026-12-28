import { creatorName, styleOf, type StyleCandidate } from './matching-style';

/** One poster position in a group: a film of a franchise, or a show's cover or season. */
export interface MatchingSlot {
	key: string;
	/** Key from `creatorKey` of what is picked now; null when it was not picked here. */
	picked: string | null;
}

export interface MatchingCandidate extends StyleCandidate {
	slot: string;
	url: string;
	previewUrl: string | null;
}

export interface MatchingOption {
	key: string;
	/** Null for a set nobody is credited for. */
	author: string | null;
	setId: string;
	provider: string;
	favourite: boolean;
	/** Which of this creator's `designs` sets this is, from 1. */
	design: number;
	designs: number;
	/** The poster per slot. */
	picks: Map<string, MatchingCandidate>;
}

const MAX_OPTIONS = 8;
const MAX_OPTIONS_OF_ONE_GROUP = 16;
const MAX_DESIGNS = 8;
/** A creator used once says little about taste. */
const MIN_HABIT_TITLES = 2;

/** One creator, on whichever site they publish; an uncredited set stands for itself. */
export function creatorKey(
	candidate: Pick<StyleCandidate, 'provider' | 'setId' | 'setAuthor'>
): string | null {
	const author = candidate.setAuthor ? creatorName(candidate.setAuthor) : '';
	return author ? `by:${author}` : (styleOf(candidate)?.set ?? null);
}

/** How many slots already share one creator. */
export function matchingSlots(slots: readonly MatchingSlot[]): number {
	const counts = new Map<string, number>();
	for (const { picked } of slots) if (picked) counts.set(picked, (counts.get(picked) ?? 0) + 1);
	return Math.max(0, ...counts.values());
}

/** Per slot, the creator's biggest set first, so a franchise uses one of their designs. */
function picksOf(candidates: readonly MatchingCandidate[]): Map<string, MatchingCandidate> {
	const setSlots = new Map<string, Set<string>>();
	const setKey = (candidate: MatchingCandidate) => `${candidate.provider}:${candidate.setId}`;
	for (const candidate of candidates) {
		const slots = setSlots.get(setKey(candidate)) ?? new Set();
		setSlots.set(setKey(candidate), slots.add(candidate.slot));
	}
	const picks = new Map<string, MatchingCandidate>();
	for (const candidate of candidates) {
		const best = picks.get(candidate.slot);
		const lead = best
			? setSlots.get(setKey(candidate))!.size - setSlots.get(setKey(best))!.size
			: 1;
		if (lead > 0 || (lead === 0 && (candidate.score ?? 0) > (best!.score ?? 0))) {
			picks.set(candidate.slot, candidate);
		}
	}
	return picks;
}

const sameArtwork = (a: Map<string, MatchingCandidate>, b: Map<string, MatchingCandidate>) =>
	[...b].every(([slot, pick]) => a.get(slot)?.url === pick.url);

/**
 * The creator's looks: first their fullest set with the gaps filled from their other
 * posters, then each further set that dresses at least two slots, on its own.
 */
function designsOf(candidates: readonly MatchingCandidate[]): Map<string, MatchingCandidate>[] {
	const filled = picksOf(candidates);
	const sets = [
		...Map.groupBy(candidates, ({ provider, setId }) => JSON.stringify([provider, setId])).values()
	]
		.map((set) => picksOf(set))
		.filter((picks) => picks.size >= 2)
		.sort((a, b) => b.size - a.size);
	const designs = [filled];
	for (const picks of sets) {
		if (designs.length >= MAX_DESIGNS) break;
		if (!designs.some((shown) => sameArtwork(shown, picks))) designs.push(picks);
	}
	return designs;
}

/**
 * Creators who could dress a group alike: those who match more of it than now, and others
 * covering at least half, for a change of style. `everyone` lifts both limits, for a page
 * about this one group. Best first: of those covering at least half of it, favourites, then
 * creators applied before, then others with a name; after that whatever covers most.
 * Unnamed sets never go ahead of a creator who covers half.
 */
export function matchingOptions(
	slots: readonly MatchingSlot[],
	candidates: readonly MatchingCandidate[],
	taste: { favourites: ReadonlySet<string>; habits?: ReadonlyMap<string, number> },
	everyone = false
): MatchingOption[] {
	const matching = matchingSlots(slots);
	const known = new Set(slots.map((slot) => slot.key));
	const groups = Map.groupBy(
		candidates.filter((candidate) => known.has(candidate.slot)),
		creatorKey
	);
	const creators: {
		looks: MatchingOption[];
		tier: number;
		used: number;
		covers: number;
		habit: number;
	}[] = [];
	for (const [key, group] of groups) {
		if (key === null) continue;
		const author = group[0].setAuthor?.trim() ?? '';
		const favourite = author !== '' && taste.favourites.has(creatorName(author));
		// Already used wherever they have a poster: only their other sets change anything.
		const used = slots.filter((slot) => slot.picked === key).length;
		const habit = (author && taste.habits?.get(creatorName(author))) || 0;
		const all = designsOf(group);
		const designs = all
			.map((picks, index) => ({ picks, index }))
			.filter(({ picks, index }) => {
				if (picks.size < 2) return false;
				if (everyone) return true;
				if (picks.size <= matching && picks.size * 2 < slots.length) return false;
				return index > 0 || used < picks.size;
			});
		if (!designs.length) continue;
		creators.push({
			looks: designs.map(({ picks, index }) => {
				const first = picks.values().next().value as MatchingCandidate;
				return {
					key: index ? `${key}#${first.provider}:${first.setId}` : key,
					author: author || null,
					setId: first.setId,
					provider: first.provider,
					favourite,
					design: index + 1,
					designs: all.length,
					picks
				};
			}),
			tier:
				designs[0].picks.size * 2 < slots.length || !author
					? 0
					: favourite
						? 3
						: habit >= MIN_HABIT_TITLES
							? 2
							: 1,
			used,
			covers: designs[0].picks.size,
			habit
		});
	}
	creators.sort(
		(a, b) =>
			b.tier - a.tier ||
			b.covers - a.covers ||
			b.used - a.used ||
			b.habit - a.habit ||
			a.looks[0].key.localeCompare(b.looks[0].key)
	);
	const shown = creators.slice(0, everyone ? MAX_OPTIONS_OF_ONE_GROUP : MAX_OPTIONS);
	// A look that covers more than any of these is worth a place, unnamed or not.
	const widest = creators.reduce((a, b) => (b.covers > a.covers ? b : a), creators[0]);
	if (widest && shown.every(({ covers }) => covers < widest.covers)) {
		shown[shown.length - 1] = widest;
	}
	return shown.flatMap(({ looks }) => looks);
}
