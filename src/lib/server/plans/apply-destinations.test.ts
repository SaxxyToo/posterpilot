import { describe, expect, it, vi } from 'vitest';
import type { MediaServer } from '$lib/server/media-server';
import { sha256Bytes } from '$lib/server/revisions/verification';
import { createApplyDestinationResolver } from './apply-destinations';
import type { ApplyItemIdentity, ApplySlot } from './apply-plan';
import type { ResolveApplyDestinationsInput } from './apply-planner';

function input(
	slot: ApplySlot = { kind: 'poster', season: null, episode: null }
): ResolveApplyDestinationsInput {
	const identity: ApplyItemIdentity = {
		serverInstanceId: 'server-a',
		mediaItemId: 1,
		librarySectionKey: 'movies',
		sourceId: 'movie-1',
		type: 'movie' as const,
		tmdbId: '101',
		imdbId: null,
		tvdbId: null,
		mediaType: 'movie' as const,
		updatedAt: null,
		selectionUpdatedAt: null,
		selectionRevision: 0
	};
	const target = {
		item: {
			identity,
			ignored: false,
			sourceRemoved: false,
			discovery: { status: 'succeeded', runId: 'run-1', completedAt: null },
			currentSlots: []
		},
		candidates: [],
		storedSelections: []
	};
	return {
		context: { source: 'single' },
		target,
		selectionFrom: target,
		selections: [
			{
				selectionSource: 'stored',
				sourceItem: { serverInstanceId: 'server-a', mediaItemId: 1 },
				slot,
				candidateId: null,
				url: 'https://art.example/poster.jpg',
				provider: 'custom',
				providerAssetId: null,
				setId: null,
				setAuthor: null,
				designFamily: null,
				language: null,
				discoveryRunId: null,
				resolvedTmdbId: '101',
				resolvedMediaType: 'movie',
				stale: false,
				score: null,
				width: null,
				height: null,
				fingerprint: 'selection-fingerprint'
			}
		],
		destinations: ['server']
	};
}

function resolver(server: Partial<MediaServer>) {
	return createApplyDestinationResolver({
		serverRegistry: {
			resolve: async (serverInstanceId: string) => ({
				serverInstanceId,
				fingerprint: `fingerprint-${serverInstanceId}`,
				server: {
					type: 'jellyfin',
					applyBackgroundUrl: vi.fn(),
					listSeasons: vi.fn(async () => [{ id: 'season-2', number: 2 }]),
					listEpisodes: vi.fn(async () => [{ id: 'episode-5', number: 5 }]),
					...server
				} as never
			})
		}
	});
}

describe('apply destination resolver', () => {
	it('targets the item itself and fingerprints the live artwork', async () => {
		const data = new TextEncoder().encode('live poster').buffer;
		const readArtwork = vi.fn(async () => ({
			kind: 'poster' as const,
			url: 'https://server.invalid/live',
			identity: 'tag-1',
			data,
			contentType: 'image/jpeg'
		}));
		const [slot] = await resolver({ readArtwork })(input());

		expect(readArtwork).toHaveBeenCalledWith('movie-1', 'poster');
		expect(slot).toMatchObject({
			destination: 'server',
			targetId: 'movie-1',
			capability: 'supported',
			skipCode: null,
			current: { url: 'https://server.invalid/live', fingerprint: sha256Bytes(data) }
		});

		const [replaced] = await resolver({
			readArtwork: async () => ({ ...(await readArtwork()), identity: 'tag-2' })
		})(input());
		expect(replaced.current.destinationFingerprint).not.toBe(slot.current.destinationFingerprint);
	});

	it.each([
		[{ kind: 'poster', season: 2, episode: null }, 'season-2'],
		[{ kind: 'title_card', season: 2, episode: 5 }, 'episode-5']
	] satisfies Array<[ApplySlot, string]>)('maps %o to its own server id', async (slot, id) => {
		await expect(resolver({})(input(slot))).resolves.toMatchObject([
			{ targetId: id, skipCode: null }
		]);
	});

	it('skips a season the server does not have', async () => {
		await expect(
			resolver({})(input({ kind: 'poster', season: 9, episode: null }))
		).resolves.toMatchObject([
			{
				targetId: null,
				skipCode: 'target_unresolved',
				parameters: { season: 9, episode: null }
			}
		]);
	});

	it('marks backgrounds unsupported when the server cannot write them', async () => {
		await expect(
			resolver({ applyBackgroundUrl: undefined })(
				input({ kind: 'background', season: null, episode: null })
			)
		).resolves.toMatchObject([{ capability: 'unsupported' }]);
	});
});
