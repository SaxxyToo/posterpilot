import { afterEach, describe, expect, it, vi } from 'vitest';
import { librariesNotSavingArtwork } from './artwork-storage';
import { jellyfinProvider } from './jellyfin';

const folder = (Name: string, CollectionType: string | null, SaveLocalMetadata?: boolean) => ({
	Name,
	CollectionType,
	LibraryOptions: SaveLocalMetadata === undefined ? null : { SaveLocalMetadata }
});

describe('librariesNotSavingArtwork', () => {
	it('names movie, show and mixed libraries with the option off', () => {
		expect(
			librariesNotSavingArtwork([
				folder('Movies', 'movies', false),
				folder('Shows', 'tvshows', true),
				folder('Mixed', null, false)
			])
		).toEqual(['Movies', 'Mixed']);
	});

	it('ignores other library types and unknown settings', () => {
		expect(
			librariesNotSavingArtwork([folder('Music', 'music', false), folder('Movies', 'movies')])
		).toEqual([]);
	});
});

describe('provider librariesNotSavingArtwork', () => {
	afterEach(() => vi.unstubAllGlobals());

	it('reads the library options from Jellyfin', async () => {
		const fetchMock = vi.fn(async (input: string | URL | Request) => {
			expect(String(input)).toBe('http://jf/Library/VirtualFolders');
			return Response.json([folder('Anime', 'tvshows', false)]);
		});
		vi.stubGlobal('fetch', fetchMock);
		const server = jellyfinProvider('http://jf/', 'key');
		await expect(server.librariesNotSavingArtwork?.()).resolves.toEqual(['Anime']);
	});
});
