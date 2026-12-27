import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import * as schema from '$lib/server/db/schema';
import { loadCollectionPicker } from './picker';
import {
	clearCollectionPick,
	CollectionPicksChangedError,
	saveCollectionPicks,
	type CollectionPick
} from './picks-store';

let client: Client;
let path: string;
const database = () => drizzle(client, { schema });
const url = (id: number) => `https://images.test/${id}.jpg`;

type Candidate = Partial<typeof schema.posterCandidates.$inferInsert>;
/** Candidate ids say what they are: title 1's artwork is 11, 12, … */
const art = (id: number, values: Candidate = {}) =>
	database()
		.insert(schema.posterCandidates)
		.values({
			id,
			serverInstanceId: 's',
			mediaItemId: Math.floor(id / 10),
			setId: `set-${id}`,
			provider: 'mediux',
			kind: 'poster',
			url: url(id),
			...values
		});
const tmdbBackdrop = (id: number, values: Candidate = {}) =>
	art(id, {
		kind: 'background',
		provider: 'tmdb',
		setId: 'tmdb',
		languageProvenance: 'untagged',
		votes: 0,
		rating: 0,
		...values
	});

const picker = (preferTitled = false) =>
	loadCollectionPicker(database(), 's', [1, 2, 3], {
		taste: { favourites: new Set(), creators: new Map(), habits: new Map() },
		languagePolicy: { mode: 'all' },
		titleLanguage: 'en',
		preferTitled,
		suggest: true
	});
const save = (picks: CollectionPick[]) => saveCollectionPicks(database(), 's', 'c', picks);
const picks = async () =>
	(
		await client.execute(
			'select id, selected_poster_candidate_id p, selected_background_candidate_id b, selection_revision r from media_items order by id'
		)
	).rows.map(({ id, p, b, r }) => [id, p, b, r]);

beforeEach(async () => {
	path = `/tmp/posterpilot-picker-${randomUUID()}.db`;
	client = createClient({ url: `file:${path}` });
	await migrate(database(), { migrationsFolder: 'drizzle' });
	await client.execute('PRAGMA foreign_keys = OFF');
	await database()
		.insert(schema.mediaCollections)
		.values({ id: 'c', serverInstanceId: 's', source: 'tmdb', sourceId: '9', name: 'Saga' });
	for (const id of [1, 2, 3, 4]) {
		await database()
			.insert(schema.mediaItems)
			.values({
				id,
				serverInstanceId: 's',
				ratingKey: `r${id}`,
				sectionKey: 'movies',
				type: 'movie',
				title: `Movie ${id}`,
				hasCandidates: id !== 3
			});
		if (id === 4) continue;
		await database()
			.insert(schema.collectionMemberships)
			.values({
				serverInstanceId: 's',
				collectionId: 'c',
				mediaItemId: id,
				source: 'tmdb',
				sourceMemberId: String(id),
				availableLocally: true
			});
	}
});

afterEach(() => {
	client.close();
	for (const suffix of ['', '-wal', '-shm']) rmSync(path + suffix, { force: true });
});

describe('collection picker', () => {
	it('offers a look per creator, in the order the titles are listed', async () => {
		await art(21, { setAuthor: 'Ana' });
		await art(11, { setAuthor: 'Ana' });
		await art(12, { setAuthor: 'Lone' });
		const { posterLooks, unsearched, titles } = await picker();
		expect(posterLooks.map(({ author, used, images }) => [author, used, images.length])).toEqual([
			['Ana', 0, 2]
		]);
		expect(posterLooks[0].images.map(({ candidateId }) => candidateId)).toEqual([11, 21]);
		expect(unsearched).toEqual([3]);
		expect(titles[3].poster).toEqual({ pickedUrl: null, options: [] });
	});

	it('leads with titled backdrops when they are preferred, for the whole and per title', async () => {
		await tmdbBackdrop(11, { votes: 9, rating: 8 });
		await tmdbBackdrop(12, { language: 'en', languageProvenance: 'tagged' });
		const plain = await picker();
		expect(plain.backdropLooks.map(({ key }) => key)).toEqual(['plain', 'titled']);
		expect(plain.titles[1].background.options[0].candidateId).toBe(11);
		const titled = await picker(true);
		expect(titled.backdropLooks[0].key).toBe('titled');
		expect(titled.titles[1].background.options[0]).toMatchObject({
			candidateId: 12,
			reason: { kind: 'titled' }
		});
	});

	it('shows what is picked, and counts it towards its look', async () => {
		await art(11, { setAuthor: 'Ana' });
		await art(21, { setAuthor: 'Ana' });
		await save([{ mediaItemId: 1, kind: 'poster', candidateId: 11 }]);
		const { posterLooks, titles, matching } = await picker();
		expect(posterLooks[0].used).toBe(1);
		expect(matching).toBe(1);
		expect(titles[1].poster.pickedUrl).toBe(url(11));
		expect(titles[2].poster.pickedUrl).toBeNull();
	});
});

describe('collection picks', () => {
	it('saves both kinds for a title as one change, and takes one back', async () => {
		await art(11);
		await tmdbBackdrop(12);
		await save([
			{ mediaItemId: 1, kind: 'poster', candidateId: 11 },
			{ mediaItemId: 1, kind: 'background', candidateId: 12 }
		]);
		expect((await picks())[0]).toEqual([1, 11, 12, 1]);
		await clearCollectionPick(database(), 's', 'c', 1, 'poster');
		expect((await picks())[0]).toEqual([1, null, 12, 2]);
	});

	it('saves nothing when any pick is gone, of another kind, or outside the collection', async () => {
		await art(11);
		await art(41);
		const good: CollectionPick = { mediaItemId: 1, kind: 'poster', candidateId: 11 };
		for (const bad of [
			{ mediaItemId: 2, kind: 'poster' as const, candidateId: 29 },
			{ mediaItemId: 1, kind: 'background' as const, candidateId: 11 },
			{ mediaItemId: 2, kind: 'poster' as const, candidateId: 11 },
			{ mediaItemId: 4, kind: 'poster' as const, candidateId: 41 }
		]) {
			await expect(save([good, bad])).rejects.toBeInstanceOf(CollectionPicksChangedError);
		}
		await expect(clearCollectionPick(database(), 's', 'c', 4, 'poster')).rejects.toBeInstanceOf(
			CollectionPicksChangedError
		);
		expect(await picks()).toEqual([1, 2, 3, 4].map((id) => [id, null, null, 0]));
	});
});
