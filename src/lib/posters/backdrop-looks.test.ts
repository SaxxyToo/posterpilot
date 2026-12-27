import { describe, expect, it } from 'vitest';
import { backdropLooks, type BackdropCandidate } from './backdrop-looks';

let id = 0;
function backdrop(mediaItemId: number, extra: Partial<BackdropCandidate> = {}): BackdropCandidate {
	id += 1;
	return {
		id,
		mediaItemId,
		provider: 'tmdb',
		setId: 'tmdb',
		setAuthor: null,
		kind: 'background',
		season: null,
		episode: null,
		score: null,
		url: `https://image.test/${id}.jpg`,
		language: null,
		languageProvenance: 'untagged',
		votes: 0,
		rating: 0,
		...extra
	};
}
const titled = (mediaItemId: number, votes: number, rating: number) =>
	backdrop(mediaItemId, { language: 'en', languageProvenance: 'tagged', votes, rating });
const options = { titleLanguage: 'en', preferTitled: true, favourites: new Set<string>() };
const picksOf = (look: { picks: Map<number, BackdropCandidate> } | undefined) =>
	[...(look?.picks ?? [])].map(([item, { id }]) => [item, id]);

describe('backdropLooks', () => {
	it('gives every title its best liked backdrop with the title on it', () => {
		const lone = titled(1, 1, 10);
		const loved = titled(1, 14, 7);
		const second = titled(2, 0, 0);
		const looks = backdropLooks([lone, loved, second, backdrop(1)], options);
		expect(looks[0].key).toBe('titled');
		expect(picksOf(looks[0])).toEqual([
			[1, loved.id],
			[2, second.id]
		]);
	});

	it('keeps text out of the plain look, and Fanart.tv out of the titled one', () => {
		const fanart = backdrop(1, {
			provider: 'fanarttv',
			setId: 'fanarttv',
			language: 'en',
			languageProvenance: 'tagged',
			votes: 4,
			rating: null
		});
		const unknown = backdrop(2, { provider: 'mediux', setId: 'x', languageProvenance: 'unknown' });
		const looks = backdropLooks([titled(1, 9, 9), fanart, unknown], options);
		expect(looks.map(({ key }) => key)).toEqual(['titled', 'plain']);
		expect(picksOf(looks[1])).toEqual([[1, fanart.id]]);
	});

	it('leads with plain backdrops unless titled ones are preferred', () => {
		const looks = backdropLooks([titled(1, 0, 0), backdrop(1)], {
			...options,
			preferTitled: false
		});
		expect(looks.map(({ key }) => key)).toEqual(['plain', 'titled']);
	});

	it('offers creators with backdrops for at least two titles, favourites first', () => {
		const by = (author: string, item: number) =>
			backdrop(item, {
				provider: 'mediux',
				setId: `${author}-${item}`,
				setAuthor: author,
				languageProvenance: 'unknown'
			});
		const looks = backdropLooks(
			[by('Ana', 1), by('Ana', 2), by('Ana', 3), by('Bo', 1), by('Bo', 2), by('Cy', 1)],
			{ ...options, favourites: new Set(['bo']) }
		);
		expect(looks.map(({ author, picks }) => [author, picks.size])).toEqual([
			['Bo', 2],
			['Ana', 3]
		]);
	});

	it('leaves out links that no longer work', () => {
		expect(
			backdropLooks([backdrop(1, { url: 'https://api.mediux.pro/assets/x' })], options)
		).toEqual([]);
	});
});
