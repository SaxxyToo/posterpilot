/**
 * When coverage is re-derived, and from what.
 *
 * The projection is a cache over two sources it does not own: the immutable
 * revision ledger and the current per-slot server observation. This module
 * gathers those, hands them to the pure reconciler, and
 * writes the result through the store. It mutates nothing else — no server
 * artwork, no manual match, and above all no `reviewedAt`. Workflow
 * completion is the user's statement about their own queue; destination evidence
 * is ours about the world, and reconciling one must never edit the other.
 *
 * Two shapes fall out of that.
 *
 * Refreshing is scoped and replacing, not incremental. `replace()` drops the
 * scope's previous rows in the same transaction that writes the new ones, so a
 * slot that stopped being observed — an undone apply — disappears instead of lingering as evidence forever.
 *
 * A refresh never fails its trigger. An apply that succeeded and then could not
 * update a cache is still a successful apply, so every call site goes through
 * `refreshCoverageAfter`, which logs and swallows. The store is rebuildable by
 * construction; a skipped refresh costs staleness, which the next trigger or the
 * stale read repairs.
 */

import { and, eq, inArray, isNull, type SQL } from 'drizzle-orm';
import type { LibSQLDatabase } from 'drizzle-orm/libsql';
import type * as schema from '$lib/server/db/schema';
import {
	artworkRevisions,
	artworkSlotStates,
	artworkSnapshots,
	mediaItems
} from '$lib/server/db/schema';
import { db } from '$lib/server/db';
import { logEvent } from '$lib/server/events';
import { observeServerArtworkForCoverage } from './observe-server';
import { applySlotKey, type ApplySlot } from '$lib/server/plans/apply-plan';
import type { CoverageDestination } from '$lib/artwork-coverage';
import { toCoverageOccurrence, type CoverageOccurrence } from './occurrences';
import { coverageSlot, toCoverageObservations } from './observations';
import {
	reconcileServerCoverage,
	type ServerCoverageRequest,
	type ServerRevisionEvidence,
	type ServerSlotObservation
} from './reconcile-server';
import {
	coverageStore,
	isReobservableCoverage,
	type CoverageRow,
	type CoverageStore
} from './store';

/** The slice of the projection one refresh pass rebuilds. */
export interface CoverageRefreshScope {
	serverInstanceId: string;
	/** `media_items.section_key`, to rebuild one library after a scoped sync. */
	librarySectionKey?: string;
	/** Exact occurrences, for the apply/undo/stale-read paths. */
	mediaItemIds?: number[];
}

export interface CoverageRefreshResult {
	destination: CoverageDestination;
	/** Occurrences that had any evidence to reconcile at this destination. */
	occurrences: number;
	written: number;
	deleted: number;
}

/**
 * Why coverage was re-derived. Locale-neutral and stable: it lands in the event
 * log, where a support bundle has to distinguish "the apply path never ran a
 * refresh" from "it ran and failed".
 */
export type CoverageRefreshTrigger = 'sync' | 'apply' | 'undo' | 'stale_read';

/**
 * How old an item's evidence may be before a read re-observes it.
 *
 * Nothing tells us when someone re-postered a title in Jellyfin directly, so the
 * only defence against silently green coverage is to re-observe on a cadence.
 * Fifteen minutes keeps an item-detail page honest without turning every page
 * load into a write.
 */
export const COVERAGE_MAX_AGE_MS = 15 * 60_000;

/** Media items per evidence query and per replaced scope. SQLite caps bound parameters. */
const SCOPE_CHUNK_SIZE = 200;

type CoverageRefreshDatabase = Pick<LibSQLDatabase<typeof schema>, 'select'>;
type CoverageRefreshStore = Pick<CoverageStore, 'replace' | 'listStale' | 'getItemCoverage'>;

export interface CoverageRefreshDependencies {
	database: CoverageRefreshDatabase;
	store: CoverageRefreshStore;
	/**
	 * Re-reads artwork from the media server for these occurrences, refreshing the
	 * slot-state fingerprints the server pass reconciles from.
	 *
	 * Only the stale sweep uses it, and only it can make that sweep mean anything:
	 * reconciling alone rereads the fingerprints we already had, so a poster
	 * swapped directly in Jellyfin would never be noticed while the row's `observedAt`
	 * advanced anyway — the projection would claim fresh evidence it never
	 * gathered. Injected because this is the one network call in a module that is
	 * otherwise database-only, and absent in tests by design.
	 */
	observeServerArtwork?: (input: {
		serverInstanceId: string;
		mediaItemIds: number[];
	}) => Promise<void>;
	clock?: () => Date;
}

/** The `media_items` columns every occurrence, destination, and identity is derived from. */
const occurrenceColumns = {
	mediaItemId: mediaItems.id,
	itemServerInstanceId: mediaItems.serverInstanceId,
	sectionKey: mediaItems.sectionKey,
	type: mediaItems.type,
	mediaType: mediaItems.mediaType,
	tmdbId: mediaItems.tmdbId,
	tvdbId: mediaItems.tvdbId,
	imdbId: mediaItems.imdbId
};

interface OccurrenceRow {
	mediaItemId: number;
	itemServerInstanceId: string;
	sectionKey: string;
	type: 'movie' | 'show';
	mediaType: 'movie' | 'tv' | null;
	tmdbId: string | null;
	tvdbId: string | null;
	imdbId: string | null;
}

function toRefreshOccurrence(row: OccurrenceRow): CoverageOccurrence {
	return toCoverageOccurrence({
		serverInstanceId: row.itemServerInstanceId,
		mediaItemId: row.mediaItemId,
		librarySectionKey: row.sectionKey,
		mediaType: row.mediaType,
		tmdbId: row.tmdbId
	});
}

/**
 * Accumulates the slots one occurrence is asked about.
 *
 * Absence is computed against *requested* slots, so this set decides which
 * `missing` rows exist at all. It is built from evidence — revisions and current
 * slot observations — never from the shape of the library: materializing a
 * `missing` row for every slot of every episode of every show would dwarf the
 * evidence it surrounds, and an item nobody has ever touched is already reported
 * as uncovered by the projection's absence.
 */
class SlotSet {
	private readonly slots = new Map<string, ApplySlot>();

	add(raw: { kind: string; season: number | null; episode: number | null }): ApplySlot | null {
		const slot = coverageSlot(raw);
		if (!slot) return null;
		this.slots.set(applySlotKey(slot), slot);
		return slot;
	}

	get size(): number {
		return this.slots.size;
	}

	values(): ApplySlot[] {
		return [...this.slots.values()];
	}
}

function chunked<T>(values: readonly T[], size: number): T[][] {
	const chunks: T[][] = [];
	for (let index = 0; index < values.length; index += size) {
		chunks.push(values.slice(index, index + size));
	}
	return chunks;
}

/**
 * Split one scope into the sub-scopes a single pass may rebuild.
 *
 * An id list longer than SQLite's bound-parameter budget has to be chunked, and
 * chunking a *replace* is safe precisely because every chunk names its own ids:
 * each sub-scope deletes and rewrites only the occurrences it reconciled.
 */
function scopeChunks(scope: CoverageRefreshScope): CoverageRefreshScope[] {
	if (!scope.mediaItemIds) return [scope];
	const ids = [...new Set(scope.mediaItemIds)];
	if (ids.length === 0) return [];
	return chunked(ids, SCOPE_CHUNK_SIZE).map((mediaItemIds) => ({ ...scope, mediaItemIds }));
}

/** Conditions restricting evidence to the scope's active occurrences on its server. */
function scopeConditions(scope: CoverageRefreshScope): SQL[] {
	const conditions: SQL[] = [
		eq(mediaItems.serverInstanceId, scope.serverInstanceId),
		// A copy that left its library has no artwork on that server to be covered.
		isNull(mediaItems.sourceRemovedAt)
	];
	if (scope.librarySectionKey) {
		conditions.push(eq(mediaItems.sectionKey, scope.librarySectionKey));
	}
	if (scope.mediaItemIds) conditions.push(inArray(mediaItems.id, scope.mediaItemIds));
	return conditions;
}

export function createCoverageRefresher(dependencies: CoverageRefreshDependencies) {
	const { database, store } = dependencies;
	const clock = dependencies.clock ?? (() => new Date());

	/**
	 * Reconcile direct-server coverage for one scope.
	 *
	 * The ledger says what we wrote and what fingerprint we expected; the slot
	 * states say what the server serves now. Both are read here and compared by
	 * the pure reconciler, which is why an item somebody re-postered in Jellyfin comes
	 * back `externally_changed` instead of quietly staying green.
	 */
	async function refreshServerScope(scope: CoverageRefreshScope): Promise<CoverageRefreshResult> {
		const conditions = scopeConditions(scope);
		const [revisionRows, slotStateRows] = await Promise.all([
			database
				.select({
					...occurrenceColumns,
					revisionId: artworkRevisions.id,
					revisionServerInstanceId: artworkRevisions.serverInstanceId,
					destination: artworkRevisions.destination,
					action: artworkRevisions.action,
					kind: artworkRevisions.kind,
					season: artworkRevisions.season,
					episode: artworkRevisions.episode,
					outcome: artworkRevisions.outcome,
					verification: artworkRevisions.verification,
					proposedFingerprint: artworkRevisions.proposedFingerprint,
					servedFingerprint: artworkSnapshots.sha256,
					createdAt: artworkRevisions.createdAt,
					completedAt: artworkRevisions.completedAt
				})
				.from(artworkRevisions)
				.innerJoin(mediaItems, eq(mediaItems.id, artworkRevisions.mediaItemId))
				.leftJoin(artworkSnapshots, eq(artworkSnapshots.id, artworkRevisions.afterSnapshotId))
				.where(
					and(
						eq(artworkRevisions.serverInstanceId, scope.serverInstanceId),
						eq(artworkRevisions.destination, 'server'),
						// Collections carry no TMDB identity and are outside canonical coverage.
						isNull(artworkRevisions.mediaCollectionId),
						...conditions
					)
				),
			database
				.select({
					...occurrenceColumns,
					kind: artworkSlotStates.kind,
					season: artworkSlotStates.season,
					episode: artworkSlotStates.episode,
					currentFingerprint: artworkSlotStates.currentFingerprint,
					lastObservedAt: artworkSlotStates.lastObservedAt,
					lastVerifiedAt: artworkSlotStates.lastVerifiedAt,
					externalChangedAt: artworkSlotStates.externalChangedAt
				})
				.from(artworkSlotStates)
				.innerJoin(mediaItems, eq(mediaItems.id, artworkSlotStates.mediaItemId))
				.where(
					and(
						eq(artworkSlotStates.serverInstanceId, scope.serverInstanceId),
						isNull(artworkSlotStates.mediaCollectionId),
						...conditions
					)
				)
		]);

		const occurrences = new Map<number, CoverageOccurrence>();
		const slots = new Map<number, SlotSet>();
		const slotsFor = (row: OccurrenceRow): SlotSet => {
			if (!occurrences.has(row.mediaItemId)) {
				occurrences.set(row.mediaItemId, toRefreshOccurrence(row));
			}
			let set = slots.get(row.mediaItemId);
			if (!set) {
				set = new SlotSet();
				slots.set(row.mediaItemId, set);
			}
			return set;
		};

		const revisions: ServerRevisionEvidence[] = [];
		for (const row of revisionRows) {
			const slot = slotsFor(row).add(row);
			if (!slot) continue;
			revisions.push({
				revisionId: row.revisionId,
				serverInstanceId: row.revisionServerInstanceId,
				mediaItemId: row.mediaItemId,
				mediaCollectionId: null,
				destination: row.destination,
				action: row.action,
				kind: slot.kind,
				season: slot.season,
				episode: slot.episode,
				outcome: row.outcome,
				verification: row.verification,
				proposedFingerprint: row.proposedFingerprint,
				servedFingerprint: row.servedFingerprint,
				createdAt: row.createdAt,
				completedAt: row.completedAt
			});
		}

		const observations: ServerSlotObservation[] = [];
		for (const row of slotStateRows) {
			// An observation alone never creates a request. A full rescan writes slot
			// states for every item on the server, and turning each one into a
			// `missing` row would materialize the whole library — the projection's
			// contract is that an untouched item has no coverage rows and is reported
			// by the anti-join, so only items our ledger has touched are asked about.
			if (!occurrences.has(row.mediaItemId)) continue;
			const slot = slotsFor(row).add(row);
			if (!slot) continue;
			observations.push({
				serverInstanceId: row.itemServerInstanceId,
				mediaItemId: row.mediaItemId,
				kind: slot.kind,
				season: slot.season,
				episode: slot.episode,
				currentFingerprint: row.currentFingerprint,
				lastObservedAt: row.lastObservedAt,
				lastVerifiedAt: row.lastVerifiedAt,
				externalChangedAt: row.externalChangedAt
			});
		}

		const requests: ServerCoverageRequest[] = [];
		for (const [mediaItemId, set] of slots) {
			const occurrence = occurrences.get(mediaItemId);
			if (!occurrence || set.size === 0) continue;
			requests.push({
				occurrenceKey: occurrence.occurrenceKey,
				serverInstanceId: occurrence.serverInstanceId,
				mediaItemId: occurrence.mediaItemId,
				identityKey: occurrence.identityKey,
				slots: set.values()
			});
		}

		const evidence = reconcileServerCoverage({ requests, revisions, observations });
		const { deleted, written } = await store.replace(
			{ ...scope, destination: 'server' },
			toCoverageObservations(evidence, clock())
		);
		return { destination: 'server', occurrences: requests.length, deleted, written };
	}

	async function refreshCoverage(scope: CoverageRefreshScope): Promise<CoverageRefreshResult[]> {
		const results: CoverageRefreshResult[] = [];
		for (const chunk of scopeChunks(scope)) results.push(await refreshServerScope(chunk));
		return results;
	}

	/**
	 * Re-observe the oldest evidence on a server.
	 *
	 * Coverage going stale is the projection's central risk: nothing tells us when
	 * a user changed a poster directly. This walks the oldest rows rather than the
	 * whole server so the cost stays bounded no matter how large the library is.
	 */
	async function refreshStaleCoverage(input: {
		serverInstanceId: string;
		staleBefore?: Date;
		limit?: number;
	}): Promise<CoverageRefreshResult[]> {
		const rows = await store.listStale({
			serverInstanceId: input.serverInstanceId,
			observedBefore: input.staleBefore ?? new Date(clock().getTime() - COVERAGE_MAX_AGE_MS),
			limit: input.limit
		});
		const mediaItemIds = [...new Set(rows.map((row) => row.mediaItemId))];
		if (mediaItemIds.length === 0) return [];
		// Observe before reconciling, and let a failure propagate rather than
		// reconciling anyway: stamping a fresh `observedAt` onto evidence we did not
		// actually re-check would retire the row from this sweep while leaving a
		// stale `applied_on_server` in place — the external change it exists to catch
		// would then never be caught. Failing keeps the row stale for the next pass.
		await dependencies.observeServerArtwork?.({
			serverInstanceId: input.serverInstanceId,
			mediaItemIds
		});
		return refreshCoverage({ serverInstanceId: input.serverInstanceId, mediaItemIds });
	}

	/**
	 * Read one occurrence's coverage, re-observing it first when it has gone stale.
	 *
	 * An occurrence with no rows at all is not refreshed: it has no evidence to be
	 * stale, the anti-join already reports it as needing artwork, and refreshing on
	 * every detail view would turn a read of an untouched library into a write per
	 * page load. Its first evidence arrives from an apply, a sync, or a rebuild.
	 */
	async function readItemCoverage(
		serverInstanceId: string,
		mediaItemId: number,
		options: { maxAgeMs?: number } = {}
	): Promise<CoverageRow[]> {
		const rows = await store.getItemCoverage(serverInstanceId, mediaItemId);
		const staleBefore = new Date(clock().getTime() - (options.maxAgeMs ?? COVERAGE_MAX_AGE_MS));
		// Only rows a refresh can actually advance count as stale here. A
		// server-destination episode row keeps the `observedAt` its claim pinned, so
		// treating it as stale would re-run observation, file parsing, and a replace
		// on every page load of that title, forever, without changing anything.
		if (
			!rows.some(
				(row) => isReobservableCoverage(row) && row.observedAt.getTime() < staleBefore.getTime()
			)
		) {
			return rows;
		}
		// Observe before reconciling, exactly as the sweep does. Reconciling alone
		// rereads the fingerprints already stored while advancing `observedAt`, so
		// opening the detail page on a poster someone swapped in Jellyfin would keep
		// reporting it applied *and* mark that evidence fresh — retiring the row
		// from the stale sweep that would otherwise have caught the change.
		const refreshed = await swallow(
			'stale_read',
			{ serverInstanceId, mediaItemIds: [mediaItemId] },
			async () => {
				await dependencies.observeServerArtwork?.({
					serverInstanceId,
					mediaItemIds: [mediaItemId]
				});
				return refreshCoverage({ serverInstanceId, mediaItemIds: [mediaItemId] });
			}
		);
		// A failed refresh returns the evidence we already had. Stale coverage is
		// still evidence; refusing to render the pane would be strictly worse.
		return refreshed ? store.getItemCoverage(serverInstanceId, mediaItemId) : rows;
	}

	/**
	 * The only entry point a trigger should call.
	 *
	 * Returns whether the refresh completed, and never throws: reconciliation is a
	 * cache update, and an apply, undo, sync, or migration that succeeded must not
	 * be reported as failed because the cache could not be rebuilt afterwards.
	 */
	async function refreshSafely(
		trigger: CoverageRefreshTrigger,
		scope: CoverageRefreshScope
	): Promise<boolean> {
		return swallow(trigger, scope, () => refreshCoverage(scope));
	}

	/**
	 * Re-observe a server's oldest evidence without failing its trigger.
	 *
	 * The bounded variant exists for read paths: a page that inspects a destination
	 * should repair what has gone stale, but must not pay for a whole-server rebuild
	 * before it can render.
	 */
	async function refreshStaleSafely(
		trigger: CoverageRefreshTrigger,
		input: { serverInstanceId: string; staleBefore?: Date; limit?: number }
	): Promise<boolean> {
		return swallow(trigger, { serverInstanceId: input.serverInstanceId }, () =>
			refreshStaleCoverage(input)
		);
	}

	/** One swallow, one event code — so a silent skip is never silent in the log. */
	async function swallow(
		trigger: CoverageRefreshTrigger,
		scope: CoverageRefreshScope,
		run: () => Promise<unknown>
	): Promise<boolean> {
		try {
			await run();
			return true;
		} catch (error) {
			await logEvent('warn', 'coverage', 'Artwork coverage reconciliation failed', {
				serverInstanceId: scope.serverInstanceId,
				code: 'coverage_reconciliation_failed',
				trigger,
				librarySectionKey: scope.librarySectionKey ?? null,
				occurrences: scope.mediaItemIds?.length ?? null,
				error: error instanceof Error ? error.message : String(error)
			});
			return false;
		}
	}

	return {
		refreshCoverage,
		refreshStaleCoverage,
		readItemCoverage,
		refreshCoverageAfter: refreshSafely,
		refreshStaleCoverageAfter: refreshStaleSafely
	};
}

export type CoverageRefresher = ReturnType<typeof createCoverageRefresher>;

/** The singleton every job, apply, undo, and read path refreshes through. */
export const coverageRefresher = createCoverageRefresher({
	database: db,
	store: coverageStore,
	observeServerArtwork: observeServerArtworkForCoverage
});

/**
 * Refresh coverage for a scope without ever failing the operation that triggered it.
 *
 * Call sites use this rather than the refresher directly so the swallow is one
 * decision in one place instead of a try/catch repeated at every trigger.
 */
export function refreshCoverageAfter(
	trigger: CoverageRefreshTrigger,
	scope: CoverageRefreshScope
): Promise<boolean> {
	return coverageRefresher.refreshCoverageAfter(trigger, scope);
}

/** Read one occurrence's coverage, re-observing stale evidence on demand. */
export function readItemCoverage(
	serverInstanceId: string,
	mediaItemId: number,
	options?: { maxAgeMs?: number }
): Promise<CoverageRow[]> {
	return coverageRefresher.readItemCoverage(serverInstanceId, mediaItemId, options);
}

/** Re-observe the oldest evidence on a server. Throws; wrap it at the call site. */
export function refreshStaleCoverage(input: {
	serverInstanceId: string;
	staleBefore?: Date;
	limit?: number;
}): Promise<CoverageRefreshResult[]> {
	return coverageRefresher.refreshStaleCoverage(input);
}

/** Bounded stale sweep for read paths, with the same never-fail-the-trigger contract. */
export function refreshStaleCoverageAfter(
	trigger: CoverageRefreshTrigger,
	input: { serverInstanceId: string; staleBefore?: Date; limit?: number }
): Promise<boolean> {
	return coverageRefresher.refreshStaleCoverageAfter(trigger, input);
}

const inFlightStaleSweeps = new Map<string, Promise<boolean>>();

/**
 * Kick a bounded stale sweep without making the caller wait for it.
 *
 * A sweep re-downloads artwork bytes from the media server — background-job
 * work a page load must never block on. One sweep per server at a time: a
 * second page load while one is running would re-select the same oldest rows
 * and duplicate the downloads rather than repair more.
 */
export function refreshStaleCoverageInBackground(
	trigger: CoverageRefreshTrigger,
	input: { serverInstanceId: string; staleBefore?: Date; limit?: number }
): void {
	if (inFlightStaleSweeps.has(input.serverInstanceId)) return;
	// `refreshStaleCoverageAfter` never rejects, so the chain below cannot leave
	// an unhandled rejection behind.
	const sweep = coverageRefresher
		.refreshStaleCoverageAfter(trigger, input)
		.finally(() => inFlightStaleSweeps.delete(input.serverInstanceId));
	inFlightStaleSweeps.set(input.serverInstanceId, sweep);
}
