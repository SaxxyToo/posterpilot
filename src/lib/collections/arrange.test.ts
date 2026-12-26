import { expect, it } from 'vitest';
import { arrangeCollections, type CollectionSource } from './arrange';

const collection = (id: string, source: CollectionSource, ...memberIds: number[]) => ({
	id,
	source,
	memberIds
});

it('lists the same titles once and puts series inside their franchise', () => {
	const arranged = arrangeCollections([
		collection('tmdb-thor', 'tmdb', 1, 2),
		collection('native-thor', 'native', 2, 1),
		collection('mcu', 'native', 1, 2, 3),
		collection('marvel', 'franchise', 1, 2, 3, 4),
		collection('matrix', 'tmdb', 8, 9),
		collection('ghibli', 'franchise', 5, 6),
		collection('native-ghibli', 'native', 5, 6)
	]);
	expect(
		arranged.map(({ collection: { id }, parts, big, nested }) => [
			id,
			parts.map((part) => part.id),
			big,
			nested
		])
	).toEqual([
		['native-thor', [], false, true],
		['mcu', ['native-thor'], false, true],
		['marvel', ['mcu', 'native-thor'], true, false],
		['matrix', [], false, false],
		['native-ghibli', [], true, false]
	]);
});

it('keeps collections that only overlap apart', () => {
	const arranged = arrangeCollections([
		collection('a', 'native', 1, 2),
		collection('b', 'native', 2, 3)
	]);
	expect(arranged.every(({ parts, nested }) => !parts.length && !nested)).toBe(true);
});
