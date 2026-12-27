import { describe, expect, it } from 'vitest';
import { appreciation, isLiked, mostLikedFirst } from './votes';

const tmdb = (votes: number | null, rating: number | null) => ({ provider: 'tmdb', votes, rating });
const fanart = (votes: number | null) => ({ provider: 'fanarttv', votes, rating: null });

describe('votes', () => {
	it('ranks Fanart.tv artwork by likes', () => {
		expect(mostLikedFirst([fanart(0), fanart(12), fanart(3)]).map((a) => a.votes)).toEqual([
			12, 3, 0
		]);
	});

	it('does not let one perfect vote beat many good ones', () => {
		expect(appreciation(tmdb(1, 10))).toBeLessThan(appreciation(tmdb(14, 7)));
	});

	it('puts artwork people disliked below artwork nobody rated', () => {
		expect(appreciation(tmdb(8, 2))).toBeLessThan(appreciation(tmdb(0, 0)));
	});

	it('keeps the order of artwork saved before votes were', () => {
		const old = [tmdb(null, null), { ...tmdb(null, null), id: 2 }];
		expect(mostLikedFirst(old)).toEqual(old);
	});

	it('only calls artwork unliked when votes say so', () => {
		expect(isLiked(fanart(null))).toBe(true);
		expect(isLiked(fanart(1))).toBe(true);
		expect(isLiked(fanart(0))).toBe(false);
		expect(isLiked(tmdb(6, 3))).toBe(false);
	});
});
