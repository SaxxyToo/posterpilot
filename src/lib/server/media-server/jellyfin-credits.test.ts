import { expect, it } from 'vitest';
import { mapItemCredits } from './jellyfin-parse';

it('reads studio names and genres, and copes with items that have none', () => {
	expect(
		mapItemCredits({
			Items: [
				{ Id: 'a', Studios: [{ Name: 'Pixar' }, { Name: null }], Genres: ['Animation'] },
				{ Id: 'b' }
			]
		})
	).toEqual([
		{ id: 'a', studios: ['Pixar'], genres: ['Animation'] },
		{ id: 'b', studios: [], genres: [] }
	]);
});
