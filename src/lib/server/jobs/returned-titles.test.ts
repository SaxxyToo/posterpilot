import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { createHash, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import * as schema from '$lib/server/db/schema';
import { assumeArtworkLost, checkLostArtwork } from '$lib/server/lost-artwork';
import { listLostPicks, restoreLostArtwork } from '$lib/server/restore-artwork';
import { listStagedTitles, loadPicksInPlace } from '$lib/server/staged-picks';
import { anyPickWaiting } from '$lib/server/waiting-picks-sql';
import { followReplacedFiles } from './follow-replaced';
import {
	adoptReturnedTitles,
	findReturnedTitles,
	type KnownTitle,
	type ServerTitle
} from './returned-titles';

const at = (day: number) => new Date(Date.UTC(2026, 0, day));

describe('findReturnedTitles', () => {
	const known = (id: number, values: Partial<KnownTitle> = {}): KnownTitle => ({
		id,
		ratingKey: `key-${id}`,
		sectionKey: 'movies',
		type: 'movie',
		tmdbId: '603',
		imdbId: null,
		tvdbId: null,
		manualMatchPinned: false,
		sourceRemovedAt: at(1),
		remembered: true,
		disposable: false,
		...values
	});
	const present = (id: string, guids = { tmdb: '603' }, sectionKey = 'movies'): ServerTitle => ({
		sectionKey,
		item: { id, type: 'movie', guids }
	});
	const ids = (...args: Parameters<typeof findReturnedTitles>) =>
		findReturnedTitles(...args).map((row) => [row.mediaItemId, row.ratingKey, row.duplicateId]);

	it('follows a removed title to its new id', () => {
		expect(ids([known(1)], [present('new')])).toEqual([[1, 'new', null]]);
	});

	it('leaves titles alone that are still there, or are something else', () => {
		expect(ids([known(1, { sourceRemovedAt: null })], [present('new')])).toEqual([]);
		expect(ids([known(1)], [present('new', { tmdb: '604' })])).toEqual([]);
		expect(ids([known(1)], [present('new', { tmdb: '603' }, 'shows')])).toEqual([]);
		expect(ids([known(1, { tmdbId: null })], [present('new')])).toEqual([]);
	});

	it('does not guess between two new copies', () => {
		expect(ids([known(1)], [present('hd'), present('uhd')])).toEqual([]);
	});

	it('prefers the entry with picks, then the one that left last', () => {
		const blank = known(1, { remembered: false, sourceRemovedAt: at(9) });
		expect(ids([blank, known(2)], [present('new')])).toEqual([[2, 'new', null]]);
		expect(ids([known(3, { sourceRemovedAt: at(5) }), known(4)], [present('new')])).toEqual([
			[3, 'new', null]
		]);
	});

	it('replaces a blank entry, but never one that is in use', () => {
		const current = (disposable: boolean) =>
			known(2, { ratingKey: 'new', sourceRemovedAt: null, remembered: false, disposable });
		expect(ids([known(1), current(true)], [present('new')])).toEqual([[1, 'new', 2]]);
		expect(ids([known(1), current(false)], [present('new')])).toEqual([]);
		expect(ids([known(1, { remembered: false }), current(true)], [present('new')])).toEqual([]);
	});
});

describe('artwork of titles with new files', () => {
	let client: Client;
	let path: string;
	const database = () => drizzle(client, { schema });
	const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer;
	const hash = (text: string) => createHash('sha256').update(text).digest('hex');
	/** What the pretend Jellyfin shows, by `<item id>:<kind>`. */
	let images: Record<string, string>;
	let episodeId: string;
	const readArtwork = vi.fn(async (id: string, kind: 'poster' | 'background') => {
		const text = images[`${id}:${kind}`];
		if (text === 'down') throw new Error('unreachable');
		return text ? { kind, url: null, identity: text, data: bytes(text), contentType: null } : null;
	});
	const child = (id: string, number: number) => ({
		id,
		number,
		currentPosterUrl: null,
		currentBackgroundUrl: null,
		serverUpdatedAt: null
	});
	const server = {
		readArtwork,
		listSeasons: async () => [child('season-1', 1)],
		listEpisodes: async () => [child(episodeId, 2)]
	} as unknown as Parameters<typeof checkLostArtwork>[0]['server'];
	const check = (now = at(20)) =>
		checkLostArtwork({ database: database(), server, serverInstanceId: 's', now });
	const adopt = (id: string) =>
		adoptReturnedTitles(
			database(),
			's',
			[{ sectionKey: 'lib', item: { id, type: 'movie', guids: { tmdb: '603' } } }],
			at(19)
		);

	const title = (id: number, values: Partial<typeof schema.mediaItems.$inferInsert> = {}) =>
		database()
			.insert(schema.mediaItems)
			.values({
				id,
				serverInstanceId: 's',
				ratingKey: `key-${id}`,
				sectionKey: 'lib',
				type: 'movie',
				title: `Title ${id}`,
				...values
			});
	/** Apply artwork whose content is its own address. */
	async function applied(
		mediaItemId: number,
		kind: 'poster' | 'background' | 'title_card',
		url: string,
		day: number,
		slot: { season: number | null; episode: number | null } = { season: null, episode: null }
	) {
		const base = { serverInstanceId: 's', mediaItemId, kind, ...slot };
		await database()
			.insert(schema.artworkRevisions)
			.values({
				id: randomUUID(),
				groupId: 'g',
				action: 'apply',
				destination: 'server',
				outcome: 'success',
				proposedFingerprint: hash(url),
				createdAt: at(day),
				...base
			});
		await database()
			.insert(schema.appliedPosters)
			.values({ url, method: 'server', status: 'success', appliedAt: at(day), ...base });
	}
	/** Slots waiting on Staged; the SQL counterpart has to agree on the titles. */
	async function waiting() {
		const staged = await listStagedTitles(database(), 's');
		const rows = await database()
			.select({ id: schema.mediaItems.id })
			.from(schema.mediaItems)
			.where(sql`${schema.mediaItems.sourceRemovedAt} is null and ${anyPickWaiting}`);
		expect(rows.map(({ id }) => id).sort()).toEqual(staged.map((row) => row.mediaItemId).sort());
		return staged.flatMap((row) => row.picks.map((pick) => `${row.mediaItemId}:${pick.kind}`));
	}
	/** The sync loop clears the marker once it has updated the entry. */
	const updated = (id: number) =>
		database()
			.update(schema.mediaItems)
			.set({ sourceRemovedAt: null })
			.where(eq(schema.mediaItems.id, id));

	beforeEach(async () => {
		path = `/tmp/posterpilot-returned-${randomUUID()}.db`;
		client = createClient({ url: `file:${path}` });
		await migrate(database(), { migrationsFolder: 'drizzle' });
		await database().insert(schema.serverInstances).values({
			id: 's',
			name: 'Home',
			normalizedName: 'home',
			type: 'jellyfin',
			baseUrl: 'http://jellyfin.test'
		});
		await database()
			.insert(schema.artworkRevisionGroups)
			.values({ id: 'g', serverInstanceId: 's', kind: 'apply', initiator: 'test' });
		images = {};
		episodeId = 'episode-old';
		readArtwork.mockClear();
		await title(1, {
			tmdbId: '603',
			selectedPosterUrl: 'poster',
			selectedBackgroundUrl: 'backdrop',
			sourceRemovedAt: at(10)
		});
		await applied(1, 'poster', 'poster', 2);
		await applied(1, 'background', 'backdrop', 2);
	});
	afterEach(() => {
		client.close();
		for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
	});

	it('keeps the entry and only stages what Jellyfin no longer shows', async () => {
		expect(await adopt('new')).toEqual([1]);
		await updated(1);
		images = { 'new:poster': 'poster', 'new:background': 'something else' };
		expect(await check()).toBe(1);
		expect(await waiting()).toEqual(['1:background']);
		expect(await loadPicksInPlace(database(), 's', 1)).toEqual({ 'poster::': ['poster'] });

		await applied(1, 'background', 'backdrop', 19);
		expect(await waiting()).toEqual([]);
		readArtwork.mockClear();
		expect(await check(at(26))).toBe(0);
		expect(readArtwork).not.toHaveBeenCalled();
	});

	it('puts back only what was in place before', async () => {
		await adopt('new');
		await updated(1);
		images = { 'new:poster': 'poster' };
		await check();
		const lost = async () => (await listLostPicks(database(), 's')).map(({ key }) => key);
		expect(await lost()).toEqual(['1:background::']);

		const pick = (selectedBackgroundUrl: string | null, ignored = false) =>
			database()
				.update(schema.mediaItems)
				.set({ selectedBackgroundUrl, ignored })
				.where(eq(schema.mediaItems.id, 1));
		await pick('picked since');
		expect(await lost()).toEqual([]);
		await pick('backdrop', true);
		expect(await lost()).toEqual([]);
		await pick('backdrop');
		await applied(1, 'background', 'backdrop', 21);
		expect(await lost()).toEqual([]);
	});

	it('tries each loss three times, not counting a failure to queue', async () => {
		await adopt('new');
		await updated(1);
		images = { 'new:poster': 'poster' };
		await check();
		const apply = vi.fn(async (ids: number[], slots: ReadonlySet<string>) => {
			void ids;
			void slots;
		});
		const restore = (minutes: number) =>
			restoreLostArtwork(database(), 's', apply, at(22).getTime() + minutes * 60_000);

		apply.mockRejectedValueOnce(new Error('another job is running'));
		await expect(restore(0)).rejects.toThrow();
		expect(await restore(0)).toBe(1);
		expect(apply).toHaveBeenLastCalledWith([1], new Set(['1:background::']));
		expect(await restore(1)).toBe(0);
		expect(await restore(40)).toBe(1);
		expect(await restore(80)).toBe(1);
		expect(await restore(500)).toBe(0);

		// Replaced once more: a new loss.
		await assumeArtworkLost(database(), 's', [1], at(23));
		expect(await restore(3000)).toBe(2);
	});

	it('looks again next time when Jellyfin was not ready', async () => {
		await adopt('new');
		await updated(1);
		images = { 'new:poster': 'down' };
		expect(await check()).toBe(2);
		expect(await waiting()).toEqual(['1:poster', '1:background']);
		images = { 'new:poster': 'poster', 'new:background': 'backdrop' };
		expect(await check(at(21))).toBe(0);
		expect(await waiting()).toEqual([]);
	});

	it('trusts artwork chosen in Jellyfin as long as there is some', async () => {
		const picks = { '1:poster::': { url: 'poster', at: at(5).getTime() } };
		await database()
			.insert(schema.settings)
			.values({ key: 'jellyfinPicks', value: JSON.stringify(picks) });
		await adopt('new');
		await updated(1);
		images = { 'new:background': 'backdrop' };
		expect(await check()).toBe(1);
		expect(await waiting()).toEqual(['1:poster']);
		images['new:poster'] = 'whatever';
		expect(await check(at(21))).toBe(0);
		expect(await waiting()).toEqual([]);
	});

	it('drops the blank entry an earlier sync made', async () => {
		await title(2, { ratingKey: 'new', tmdbId: '603' });
		await database().insert(schema.posterCandidates).values({
			serverInstanceId: 's',
			mediaItemId: 2,
			setId: 'x',
			provider: 'tmdb',
			kind: 'poster',
			url: 'other'
		});
		await database().insert(schema.events).values({
			serverInstanceId: 's',
			level: 'info',
			type: 'sync',
			message: 'seen',
			mediaItemId: 2
		});
		expect(await adopt('new')).toEqual([1]);
		const [event] = await database().select().from(schema.events);
		expect(event.mediaItemId).toBe(1);
		const rows = await database().select().from(schema.mediaItems);
		expect(rows.map(({ id, ratingKey }) => [id, ratingKey])).toEqual([[1, 'new']]);
		expect(await database().select().from(schema.posterCandidates)).toEqual([]);
	});

	it('finds a title again right before applying, without a sync', async () => {
		await updated(1);
		await title(4, { tmdbId: '700' });
		const listItems = vi.fn(async () => [
			{ id: 'new', type: 'movie', guids: { tmdb: '603' } },
			{ id: 'key-4', type: 'movie', guids: { tmdb: '700' } }
		]);
		const follow = (gone: string[], mediaItemIds: number[]) =>
			followReplacedFiles({
				database: database(),
				server: { findMissingItems: async () => gone, listItems } as never,
				serverInstanceId: 's',
				mediaItemIds,
				now: at(19)
			});
		const entries = async () =>
			(await database().select().from(schema.mediaItems)).map((row) => [
				row.id,
				row.ratingKey,
				row.sourceRemovedAt
			]);

		expect(await follow([], [1, 4])).toBe(0);
		expect(listItems).not.toHaveBeenCalled();
		expect(await follow(['key-1'], [1, 4])).toBe(1);
		expect(await entries()).toEqual([
			[1, 'new', null],
			[4, 'key-4', null]
		]);
		expect(await waiting()).toEqual(['1:poster', '1:background']);

		// Gone without a successor: left for the sync to judge.
		listItems.mockResolvedValue([]);
		expect(await follow(['key-4'], [4])).toBe(0);
		expect(await entries()).toContainEqual([4, 'key-4', null]);
	});

	it('notices a title card that went with its episode file', async () => {
		await title(3, { type: 'show' });
		const slot = { season: 1, episode: 2 };
		await applied(3, 'title_card', 'card', 2, slot);
		await database()
			.insert(schema.childSelections)
			.values({ serverInstanceId: 's', mediaItemId: 3, kind: 'title_card', url: 'card', ...slot });
		// The first look only remembers the episode, the second finds it unchanged.
		await check();
		await check(at(21));
		expect(readArtwork).not.toHaveBeenCalled();
		episodeId = 'episode-new';
		expect(await check(at(22))).toBe(1);
		expect(await waiting()).toEqual(['3:title_card']);
		images['episode-new:poster'] = 'card';
		expect(await check(at(23))).toBe(0);
		expect(await waiting()).toEqual([]);
	});
});
