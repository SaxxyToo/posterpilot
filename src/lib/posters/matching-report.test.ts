import { expect, it } from 'vitest';
import {
	creatorKey,
	matchingOptions,
	matchingSlots,
	type MatchingCandidate
} from './matching-report';

let nextId = 1;
const art = (
	setAuthor: string | null,
	slot: string,
	overrides: Partial<MatchingCandidate> = {}
): MatchingCandidate => ({
	id: nextId++,
	provider: 'mediux',
	setId: '1',
	setAuthor,
	kind: 'poster',
	season: null,
	episode: null,
	score: 1,
	slot,
	url: `https://example.test/${nextId}`,
	previewUrl: null,
	...overrides
});
const slots = (...picked: (string | null)[]) =>
	picked.map((value, index) => ({ key: String(index), picked: value }));

it('counts one creator as matching across both sites', () => {
	const here = creatorKey(art('Ana', '0'));
	const there = creatorKey(art(' ana', '1', { provider: 'theposterdb', setId: '9' }));
	expect(here).toBe(there);
	expect(matchingSlots(slots(here, there, 'by:bo', null))).toBe(2);
	expect(creatorKey(art(null, '0', { provider: 'tmdb', setId: 'tmdb' }))).toBeNull();
});

it('offers creators who improve on what is there, and other styles covering half of it', () => {
	const wide = ['0', '1', '2'].map((slot) => art('Wide', slot));
	const narrow = ['0', '1'].map((slot) => art('Narrow', slot));
	const names = (picked: (string | null)[]) =>
		matchingOptions(slots(...picked), [...narrow, ...wide], { favourites: new Set() }).map(
			({ author }) => author
		);
	expect(names([null, null, null])).toEqual(['Wide', 'Narrow']);
	expect(names(['by:narrow', 'by:narrow', null])).toEqual(['Wide']);
	expect(names(['by:wide', 'by:wide', 'by:wide'])).toEqual(['Narrow']);
});

it('puts a favourite first when they cover at least half', () => {
	const wide = ['0', '1', '2', '3'].map((slot) => art('Wide', slot));
	const ana = ['0', '1'].map((slot) => art('Ana', slot));
	const options = (count: number) =>
		matchingOptions(
			slots(...Array.from({ length: count }, () => null)),
			[...wide, art('Wide', '4'), ...ana],
			{ favourites: new Set(['ana']) }
		);
	expect(options(4)[0]).toMatchObject({ author: 'Ana', favourite: true });
	expect(options(5)[0].author).toBe('Wide');
});

it("stays within the creator's biggest set, even over a better score", () => {
	const main = ['0', '1'].map((slot) => art('Ana', slot, { setId: 'main' }));
	const other = art('Ana', '0', { setId: 'other', score: 9 });
	const [option] = matchingOptions(slots(null, null), [other, ...main], { favourites: new Set() });
	expect([...option.picks.values()].map(({ setId }) => setId)).toEqual(['main', 'main']);
});

it("offers a creator's other sets as looks of their own, never mixed", () => {
	const set = (setId: string, ...at: string[]) => at.map((slot) => art('Ana', slot, { setId }));
	const candidates = [
		...set('full', '0', '1', '2'),
		...set('minimal', '0', '1'),
		// A single poster is not a style, and a repeat of one already shown adds nothing.
		...set('loose', '2'),
		art('Bo', '0'),
		art('Bo', '1')
	];
	const options = matchingOptions(
		slots(null, null, null),
		candidates,
		{ favourites: new Set() },
		true
	);
	expect(
		options.map(({ author, design, designs, picks }) => [author, design, designs, picks.size])
	).toEqual([
		['Ana', 1, 2, 3],
		['Ana', 2, 2, 2],
		['Bo', 1, 1, 2]
	]);
	expect([...options[1].picks.values()].map(({ setId }) => setId)).toEqual(['minimal', 'minimal']);
	expect(new Set(options.map(({ key }) => key)).size).toBe(3);
});

it('still offers another set once the creator is picked everywhere', () => {
	const candidates = ['full', 'minimal'].flatMap((setId) =>
		['0', '1'].map((slot) => art('Ana', slot, { setId }))
	);
	const options = matchingOptions(slots('by:ana', 'by:ana'), candidates, { favourites: new Set() });
	expect(options.map(({ design }) => design)).toEqual([2]);
});

it('puts creators applied before first, and unnamed sets after named ones covering half', () => {
	const by = (author: string | null, setId: string, count: number) =>
		Array.from({ length: count }, (_, slot) => art(author, String(slot), { setId }));
	const candidates = [
		...by(null, 'unnamed', 4),
		...by('Wide', 'w', 3),
		...by('Known', 'k', 2),
		...by('Small', 's', 2)
	];
	const order = (habits: Map<string, number>, of: number) =>
		matchingOptions(
			slots(...Array.from({ length: of }, () => null)),
			candidates,
			{ favourites: new Set(), habits },
			true
		).map(({ author }) => author);
	expect(order(new Map([['known', 9]]), 4)).toEqual(['Known', 'Wide', 'Small', null]);
	expect(order(new Map([['known', 1]]), 5)[0]).toBe('Wide');
	expect(order(new Map([['known', 9]]), 5)).toEqual(['Wide', null, 'Known', 'Small']);
});

it('keeps the widest look when too many named creators come before it', () => {
	const candidates = [
		...['0', '1', '2'].map((slot) => art(null, slot, { setId: 'unnamed' })),
		...Array.from({ length: 9 }, (_, n) => ['0', '1'].map((slot) => art(`C${n}`, slot))).flat()
	];
	const options = matchingOptions(slots(null, null, null), candidates, { favourites: new Set() });
	expect(options).toHaveLength(8);
	expect(options.at(-1)).toMatchObject({ author: null, designs: 1 });
});
