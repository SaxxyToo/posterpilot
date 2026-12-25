import { describe, expect, it } from 'vitest';
import { groupIntoSets, parseSeasonAssets, parseTitle, parseTitleAssets } from './parser';

function asset(n: number, over: Record<string, unknown> = {}) {
	return {
		id: `${String(n).repeat(8)}-1111-4111-8111-111111111111`,
		extension: 'jpg',
		language: 'en',
		width: 2000,
		height: 3000,
		set: { kind: 'movieSet', id: 100 + n },
		creator: { id: `creator-${n}`, username: `maker${n}` },
		createdAt: `2026-01-0${n}T00:00:00.000Z`,
		...over
	};
}

describe('MediUX API mapping', () => {
	it('maps posters and backdrops with full-size and thumbnail URLs', () => {
		const sets = groupIntoSets(
			parseTitleAssets({
				data: {
					posters: [asset(1, { extension: 'png' })],
					backdrops: [asset(2, { set: { kind: 'movieSet', id: 101 }, language: 'xx' })]
				}
			})
		);
		expect(sets).toHaveLength(1);
		expect(sets[0]).toMatchObject({ setId: '101', author: 'maker1' });
		expect(sets[0].candidates[0]).toEqual({
			setId: '101',
			setAuthor: 'maker1',
			providerAssetId: '11111111-1111-4111-8111-111111111111',
			url: 'https://img.mediux.io/assets/original/11111111-1111-4111-8111-111111111111.png',
			previewUrl: 'https://img.mediux.io/assets/w300/11111111-1111-4111-8111-111111111111.avif',
			kind: 'poster',
			season: null,
			episode: null,
			width: 2000,
			height: 3000,
			language: 'en',
			languageProvenance: 'tagged'
		});
		// `xx` is MediUX's code for textless artwork, not a language.
		expect(sets[0].candidates[1]).toMatchObject({
			kind: 'background',
			language: null,
			languageProvenance: 'untagged'
		});
	});

	it('maps season posters and episode title cards to their slots', () => {
		const slots = parseSeasonAssets(
			{
				data: {
					posters: [asset(1)],
					episodes: [
						{ episodeNumber: 4, titlecards: [asset(2)] },
						{ episodeNumber: 5, titlecards: [] }
					]
				}
			},
			3
		);
		expect(slots.map(({ kind, season, episode }) => ({ kind, season, episode }))).toEqual([
			{ kind: 'season', season: 3, episode: null },
			{ kind: 'title_card', season: 3, episode: 4 }
		]);
	});

	it('orders sets newest first and groups set-less uploads by creator', () => {
		const sets = groupIntoSets(
			parseTitleAssets({
				data: { posters: [asset(1), asset(3, { set: null }), asset(2)], backdrops: [] }
			})
		);
		expect(sets.map((set) => set.setId)).toEqual(['creator-creator-3', '102', '101']);
	});

	it('rejects an unexpected response instead of reporting no artwork', () => {
		expect(() => parseTitleAssets({ data: { images: [] } })).toThrow();
		expect(() => parseTitle({ data: null })).toThrow();
	});
});
