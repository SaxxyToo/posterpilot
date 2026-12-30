import { fetchThePosterDbOriginal } from '$lib/server/posters/providers/theposterdb-original';
import { logEvent } from '$lib/server/events';
import { redact } from '$lib/server/config/redact';
import { env } from '$env/dynamic/private';
import { createArtworkApplyCoordinator } from '$lib/server/artwork-revisions/apply-coordinator';
import { createLiveArtworkLockManager } from '$lib/server/artwork-revisions/artwork-locks-db';
import { createArtworkRevisionLedger } from '$lib/server/artwork-revisions/ledger';
import {
	ArtworkSnapshotStore,
	resolveArtworkSnapshotDirectory
} from '$lib/server/artwork-revisions/snapshot-store';
import { createArtworkSnapshotRepository } from '$lib/server/artwork-revisions/snapshots';
import { db } from '$lib/server/db';
import { refreshCoverageAfter } from '$lib/server/coverage/refresh';
import { assertCollectionApplyContextFresh } from '$lib/server/collections/apply-scope';
import { appliedPosters } from '$lib/server/db/schema';
import { resolveDataPaths } from '$lib/server/data-paths';
import { resolveConfig } from '$lib/server/config';
import { getActiveServerInstance } from '$lib/server/server-instances';
import {
	exactApplyPreviewResponse,
	confirmApplyPlan,
	type ConfirmApplyPlanRequest
} from './apply-api';
import { createApplyDestinationResolver } from './apply-destinations';
import {
	executeFrozenApplyPlan,
	type ApplyOperationExecutionResult,
	type ApplyPlanExecutionHooks,
	type ApplyPlanExecutionResult
} from './apply-executor';
import { type ApplyPlanOperation, type FrozenApplyJobPayload } from './apply-plan';
import { assertApplyPlanFresh } from './apply-plan-validation';
import { createDatabaseApplyPlanner, loadDatabaseApplyPlannerItemData } from './apply-planner-db';
import {
	ApplyPlannerError,
	type ApplyItemRef,
	type PlanArtworkApplyRequest
} from './apply-planner';
import {
	createDatabaseApplyServerRegistry,
	type ApplyServerBinding,
	type ApplyServerRegistry
} from './apply-server-registry';
import { followReplacedFiles } from '$lib/server/jobs/follow-replaced';
import { operationPlanStore } from './operation-plan-store';
import { resolveScopedApplyTargets } from './apply-targets';

const databaseServerRegistry = createDatabaseApplyServerRegistry();

/** Resolve the active named server used as the mutation authorization scope. */
export async function activeApplyServerInstanceId(): Promise<string> {
	const active = await getActiveServerInstance();
	if (!active) throw new ApplyPlannerError('scope_mismatch', 'No active server instance');
	return active.id;
}

export async function resolveDatabaseApplyTargets(
	itemIds: number[],
	expectedServerInstanceId: string
): Promise<ApplyItemRef[]> {
	return resolveScopedApplyTargets(db, itemIds, expectedServerInstanceId);
}

/** Best effort: without it, applying to a title with a new file fails and says so. */
async function followTargets(targets: readonly ApplyItemRef[]): Promise<void> {
	for (const [serverInstanceId, refs] of Map.groupBy(targets, (ref) => ref.serverInstanceId)) {
		try {
			const { server } = await databaseServerRegistry.resolve(serverInstanceId);
			const titles = await followReplacedFiles({
				database: db,
				server,
				serverInstanceId,
				mediaItemIds: refs.map((ref) => ref.mediaItemId)
			});
			if (titles) {
				await logEvent('info', 'apply', 'Found titles again whose files were replaced', {
					serverInstanceId,
					titles
				});
			}
		} catch (error) {
			await logEvent('warn', 'apply', 'Could not look for replaced files before applying', {
				serverInstanceId,
				error: error instanceof Error ? error.message : String(error)
			});
		}
	}
}

export async function previewDatabaseArtworkApply(
	request: PlanArtworkApplyRequest,
	{
		onlyWaiting = false,
		onlySlots
	}: { onlyWaiting?: boolean; onlySlots?: ReadonlySet<string> } = {}
) {
	await followTargets(request.targets);
	const planner = createDatabaseApplyPlanner({
		onlyWaiting,
		onlySlots,
		resolveDestinationSlots: createApplyDestinationResolver({
			serverRegistry: databaseServerRegistry
		})
	});
	return exactApplyPreviewResponse(await planner(request));
}

export async function confirmDatabaseArtworkApply(
	request: ConfirmApplyPlanRequest,
	enqueue: (payload: FrozenApplyJobPayload) => Promise<number>,
	options: {
		validateContext?: (payload: import('./apply-plan').ApplyPlanPayloadV1) => Promise<void>;
	} = {}
) {
	return confirmApplyPlan(request, {
		store: operationPlanStore,
		loadItemData: loadDatabaseApplyPlannerItemData,
		resolveDestinationSlots: createApplyDestinationResolver({
			serverRegistry: databaseServerRegistry
		}),
		validateContext: options.validateContext,
		enqueue
	});
}

function cachedRegistry(registry: ApplyServerRegistry): ApplyServerRegistry {
	const cache = new Map<string, Promise<ApplyServerBinding>>();
	return {
		resolve(serverInstanceId) {
			let pending = cache.get(serverInstanceId);
			if (!pending) {
				pending = registry.resolve(serverInstanceId);
				cache.set(serverInstanceId, pending);
			}
			return pending;
		}
	};
}

async function recordLegacyOutcome(
	operation: ApplyPlanOperation,
	result: ApplyOperationExecutionResult
): Promise<void> {
	await db.insert(appliedPosters).values({
		serverInstanceId: operation.target.serverInstanceId,
		mediaItemId: operation.target.mediaItemId,
		candidateId: operation.selection.candidateId,
		url: operation.selection.url,
		method: 'server',
		destination: operation.destination,
		status: result.status,
		sourceProvider: operation.selection.provider,
		error: result.error ?? null,
		kind: operation.slot.kind,
		season: operation.slot.season,
		episode: operation.slot.episode
	});
}

/** Job adapter: validate once more at execution, then consume no mutable selection state. */
export async function executeDatabaseFrozenApplyJob(
	payload: FrozenApplyJobPayload,
	hooks: ApplyPlanExecutionHooks = {},
	context: { jobId?: number | null } = {}
) {
	const config = await resolveConfig();
	const registry = cachedRegistry(databaseServerRegistry);
	const resolveDestinationSlots = createApplyDestinationResolver({ serverRegistry: registry });
	await assertApplyPlanFresh(payload.plan, {
		loadItemData: loadDatabaseApplyPlannerItemData,
		resolveDestinationSlots,
		validateContext:
			payload.plan.context.source === 'collection'
				? (plan) => assertCollectionApplyContextFresh(db, plan)
				: undefined
	});
	const snapshotStore = new ArtworkSnapshotStore(
		resolveArtworkSnapshotDirectory(resolveDataPaths(env.DATABASE_URL, env.APP_KEY_FILE))
	);
	const coordinator = createArtworkApplyCoordinator({
		fetchOriginalArtwork: async (selection) => {
			try {
				return await fetchThePosterDbOriginal(selection, config);
			} catch (error) {
				await logEvent(
					'warn',
					'apply',
					'ThePosterDB full-size download failed; applied the smaller preview instead',
					{ error: redact(error instanceof Error ? error.message : String(error), config) }
				);
				return null;
			}
		},
		snapshots: createArtworkSnapshotRepository(db, snapshotStore),
		ledger: createArtworkRevisionLedger(db),
		artworkLocks: createLiveArtworkLockManager(db),
		planId: payload.planId,
		jobId: context.jobId ?? null,
		collectionHistory:
			payload.plan.context.source === 'collection'
				? {
						collectionId: payload.plan.context.collectionId,
						targetItemIds: payload.plan.scope.targetItemIds
					}
				: undefined
	});
	const result = await executeFrozenApplyPlan(
		payload.planId,
		payload.digest,
		payload.plan,
		{
			serverRegistry: registry,
			prepareOperation: coordinator.prepareOperation,
			executeServerOperation: coordinator.executeServerOperation,
			recordOutcome: async (operation, operationResult, operationContext) => {
				const recorded = await coordinator.recordOutcome(
					operation,
					operationResult,
					operationContext
				);
				// Keep the compatibility projection while the item UI migrates fully to
				// the immutable revision timeline. It is never the source for undo.
				await recordLegacyOutcome(operation, recorded).catch(() => undefined);
				return recorded;
			}
		},
		hooks
	);
	await coordinator.finalize(result);
	await refreshAppliedCoverage(result);
	return result;
}

/**
 * Re-derive coverage for exactly the occurrences this plan touched.
 *
 * After `finalize` rather than before: the revision group is closed by then, so
 * reconciliation reads a ledger whose outcomes and verifications are final
 * instead of a half-written one. Scoped to the plan's items because a plan is
 * the unit the user just acted on — rebuilding the whole server here would make
 * a five-item apply pay for a forty-thousand-item library.
 *
 * A refresh failure is swallowed: an apply that succeeded and then could not
 * update a cache is still a successful apply, and the next sync, undo, or stale
 * read rebuilds what this pass missed.
 */
async function refreshAppliedCoverage(result: ApplyPlanExecutionResult): Promise<void> {
	const byServer = new Map<string, Set<number>>();
	for (const item of result.items) {
		let ids = byServer.get(item.serverInstanceId);
		if (!ids) {
			ids = new Set<number>();
			byServer.set(item.serverInstanceId, ids);
		}
		ids.add(item.mediaItemId);
	}
	// Cross-server applies write to several servers in one plan, and coverage is
	// per occurrence, so each server's copies are reconciled in their own scope.
	for (const [serverInstanceId, mediaItemIds] of byServer) {
		await refreshCoverageAfter('apply', { serverInstanceId, mediaItemIds: [...mediaItemIds] });
	}
}
