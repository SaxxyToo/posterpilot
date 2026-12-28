import { expect, it } from 'vitest';
import { groupReplaced } from './replaced-groups';

const entry = (
	revisionId: string,
	overrides: Partial<{ mediaItemId: number; kind: string; season: number; problem: string }> = {}
) => ({
	revisionId,
	mediaItemId: 1,
	kind: 'title_card',
	season: null,
	problem: null,
	...overrides
});

it('folds one show’s broken title cards into a single line', () => {
	const cards = Array.from({ length: 25 }, (_, index) =>
		entry(`r${index}`, { season: 1, problem: 'retired_link' })
	);
	const groups = groupReplaced(cards);
	expect(groups).toHaveLength(1);
	expect(groups[0].entries).toHaveLength(25);
});

it('keeps other titles, kinds and problems apart', () => {
	const base = { season: 1, problem: 'retired_link' };
	expect(
		groupReplaced([
			entry('a', base),
			entry('b', { ...base, mediaItemId: 2 }),
			entry('c', { ...base, kind: 'poster' }),
			entry('d', { ...base, problem: 'ignored' })
		])
	).toHaveLength(4);
});

it('leaves everything that can be re-applied selectable on its own', () => {
	expect(groupReplaced([entry('a', { season: 1 }), entry('b', { season: 1 })])).toHaveLength(2);
});
