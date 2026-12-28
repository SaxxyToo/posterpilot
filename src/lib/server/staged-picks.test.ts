import { afterEach, beforeEach, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import * as schema from '$lib/server/db/schema';
import { recordJellyfinPick } from '$lib/server/jellyfin-picker/picks';
import { isPickWaiting } from '$lib/posters/waiting';
import { reviewStateExpression } from '$lib/server/review/state-sql';
import { listStagedTitles, loadPicksInPlace } from './staged-picks';
import { anyPickWaiting } from './waiting-picks-sql';

let client: Client;
let path: string;
const database = () => drizzle(client, { schema });
const url = (name: string) => `https://images.test/${name}.jpg`;

async function addTitle(id: number, values: Partial<typeof schema.mediaItems.$inferInsert>) {
	await database()
		.insert(schema.mediaItems)
		.values({
			id,
			serverInstanceId: 's',
			ratingKey: `r${id}`,
			sectionKey: 'movies',
			type: 'movie',
			title: `Movie ${id}`,
			...values
		});
}

async function applied(
	mediaItemId: number,
	name: string,
	at: number,
	values: Partial<typeof schema.appliedPosters.$inferInsert> = {}
) {
	await database()
		.insert(schema.appliedPosters)
		.values({
			serverInstanceId: 's',
			mediaItemId,
			url: url(name),
			method: 'server',
			status: 'success',
			kind: 'poster',
			appliedAt: new Date(at * 1000),
			...values
		});
}

/** What is waiting, after checking that the SQL used by Review and the library agrees. */
async function waiting() {
	const titles = await listStagedTitles(database(), 's');
	const bySql = await database()
		.select({ id: schema.mediaItems.id })
		.from(schema.mediaItems)
		.where(anyPickWaiting)
		.orderBy(schema.mediaItems.id);
	expect(bySql.map(({ id }) => id)).toEqual(titles.map(({ mediaItemId }) => mediaItemId));
	return titles.map(({ mediaItemId, picks }) => [mediaItemId, picks.map(({ kind }) => kind)]);
}

const reviewState = async (id: number) =>
	(
		await database()
			.select({ id: schema.mediaItems.id, state: reviewStateExpression })
			.from(schema.mediaItems)
	).find((row) => row.id === id)?.state;

beforeEach(async () => {
	path = `/tmp/posterpilot-staged-${randomUUID()}.db`;
	client = createClient({ url: `file:${path}` });
	await migrate(database(), { migrationsFolder: 'drizzle' });
	await client.execute('PRAGMA foreign_keys = OFF');
});

afterEach(() => {
	client.close();
	rmSync(path, { force: true });
});

it('lists only picks that differ from what was applied last', async () => {
	await addTitle(1, { selectedPosterUrl: url('a'), selectedBackgroundUrl: url('b') });
	await applied(1, 'a', 10);
	await addTitle(2, { selectedPosterUrl: url('a') });
	await applied(2, 'a', 10);
	// Applied once, replaced by another, then picked again.
	await addTitle(3, { selectedPosterUrl: url('a') });
	await applied(3, 'a', 10);
	await applied(3, 'c', 20);
	// A failed attempt leaves it waiting.
	await addTitle(4, { selectedPosterUrl: url('a') });
	await applied(4, 'a', 10, { status: 'failed' });
	await addTitle(5, {});
	expect(await waiting()).toEqual([
		[1, ['background']],
		[3, ['poster']],
		[4, ['poster']]
	]);
});

it('flags a partly failed job only while something is still missing', async () => {
	await addTitle(9, {});
	await addTitle(1, {
		resolved: true,
		selectedPosterUrl: url('a'),
		selectedBackgroundUrl: url('b')
	});
	await applied(1, 'a', 10);
	const [job] = await database()
		.insert(schema.jobs)
		.values({ type: 'apply', serverInstanceId: 's' })
		.returning();
	await database()
		.insert(schema.jobItemOutcomes)
		.values(
			(['success', 'failed'] as const).map((status) => ({
				jobId: job.id,
				serverInstanceId: 's',
				mediaItemId: 1,
				kind: status === 'failed' ? ('background' as const) : ('poster' as const),
				status
			}))
		);
	const matching = () =>
		database()
			.select({ id: schema.mediaItems.id })
			.from(schema.mediaItems)
			.where(eq(reviewStateExpression, 'partial_failure'));
	// Shown and filtered by the same rule.
	expect(await reviewState(1)).toBe('partial_failure');
	expect(await matching()).toEqual([{ id: 1 }]);
	// The backdrop that failed to upload again was already there.
	await applied(1, 'b', 10, { kind: 'background' });
	expect(await reviewState(1)).toBe('completed');
	expect(await matching()).toEqual([]);
});

it('tells season artwork apart from the title and leaves out picks made in Jellyfin', async () => {
	await addTitle(1, { type: 'show', selectedPosterUrl: url('a') });
	await applied(1, 'a', 10);
	await database()
		.insert(schema.childSelections)
		.values({ serverInstanceId: 's', mediaItemId: 1, kind: 'poster', season: 1, url: url('a') });
	expect(await waiting()).toEqual([[1, ['poster']]]);

	await recordJellyfinPick(
		database(),
		{ mediaItemId: 1, kind: 'poster', season: 1, episode: null },
		url('a')
	);
	expect(await waiting()).toEqual([]);
});

it('says why a title cannot be applied', async () => {
	await addTitle(1, { selectedPosterUrl: url('a'), ignored: true });
	await addTitle(2, { selectedPosterUrl: 'https://api.mediux.pro/assets/x' });
	const titles = await listStagedTitles(database(), 's');
	expect(titles.map(({ problem }) => problem)).toEqual(['ignored', 'retired_link']);
	expect(titles[1].picks[0].previewUrl).toBeNull();
});

it('is no longer staged in Review once every pick is applied', async () => {
	await addTitle(1, {
		resolved: true,
		hasCandidates: true,
		selectedPosterUrl: url('a'),
		selectedBackgroundUrl: url('b')
	});
	await applied(1, 'a', 10);
	expect(await reviewState(1)).toBe('staged');
	await applied(1, 'b', 10, { kind: 'background' });
	expect(await reviewState(1)).toBe('completed');
	await database()
		.update(schema.mediaItems)
		.set({ selectedPosterUrl: url('new') });
	expect(await reviewState(1)).toBe('staged');
});

it('knows which addresses are in place for one title', async () => {
	await addTitle(1, { type: 'show' });
	await applied(1, 'old', 10);
	await applied(1, 'a', 20);
	await applied(1, 'card', 20, { kind: 'title_card', season: 1, episode: 2 });
	await recordJellyfinPick(
		database(),
		{ mediaItemId: 1, kind: 'background', season: null, episode: null },
		url('b')
	);
	const inPlace = await loadPicksInPlace(database(), 's', 1);
	const root = { season: null, episode: null };
	expect(isPickWaiting(inPlace, { kind: 'poster', ...root }, url('a'))).toBe(false);
	expect(isPickWaiting(inPlace, { kind: 'poster', ...root }, url('old'))).toBe(true);
	expect(isPickWaiting(inPlace, { kind: 'background', ...root }, url('b'))).toBe(false);
	expect(isPickWaiting(inPlace, { kind: 'background', ...root }, null)).toBe(false);
	expect(isPickWaiting(inPlace, { kind: 'title_card', season: 1, episode: 2 }, url('card'))).toBe(
		false
	);
});
