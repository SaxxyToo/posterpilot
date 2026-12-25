import { env } from '$env/dynamic/private';
import { resolveDataPaths } from '$lib/server/data-paths';
import { refreshCoverageAfter } from '$lib/server/coverage/refresh';
import { db } from '$lib/server/db';
import { enqueueJobDetailed } from '$lib/server/jobs/runner';
import { assertMutationsAllowed } from '$lib/server/maintenance';
import { createDatabaseApplyServerRegistry } from '$lib/server/plans/apply-server-registry';
import { operationPlanStore } from '$lib/server/plans/operation-plan-store';
import { getMediaItem } from '$lib/server/queries';
import { getActiveServerInstance } from '$lib/server/server-instances';
import { createLiveArtworkLockManager } from './artwork-locks-db';
import { createArtworkRevisionLedger } from './ledger';
import { ArtworkSnapshotStore, resolveArtworkSnapshotDirectory } from './snapshot-store';
import { createArtworkSnapshotRepository } from './snapshots';
import {
	createArtworkUndoExecutor,
	type ArtworkUndoExecutionResult,
	type ArtworkUndoExecutor,
	type ExecuteArtworkUndoInput
} from './undo-executor';
import {
	assertUndoPlanPayload,
	UNDO_PLAN_KIND,
	type FrozenUndoJobPayload,
	type UndoPlanPayloadV1,
	type UndoPlanScope,
	type UndoPlanSlot
} from './undo-plan';
import {
	confirmArtworkUndoPlan,
	createArtworkUndoPlanner,
	type ArtworkUndoPlannerDependencies,
	type ArtworkUndoPreview,
	type ConfirmedArtworkUndoPlan
} from './undo-planner';

export type ActiveItemUndoScope =
	| { kind: 'item' }
	| { kind: 'revision'; revisionId: string }
	| { kind: 'slot'; slot: UndoPlanSlot }
	| { kind: 'season'; season: number }
	| { kind: 'destination'; destination: 'server' }
	| { kind: 'group'; revisionGroupId: string };

export interface PreviewActiveItemArtworkUndoInput {
	mediaItemId: number;
	scope?: ActiveItemUndoScope;
}

export interface ConfirmActiveItemArtworkUndoInput {
	mediaItemId: number;
	planId: string;
	digest: string;
}

/** Confirmation hands the frozen plan to the durable queue and returns its job. */
export interface ConfirmedArtworkUndoJob {
	jobId: number;
	planId: string;
	digest: string;
	operationCount: number;
}

type ArtworkUndoRuntimeErrorCode =
	| 'invalid_request'
	| 'server_instance_not_found'
	| 'item_not_found'
	| 'undo_scope_not_found'
	| 'plan_scope_mismatch';

/** Locale-neutral runtime failure. No path, URL, or credential is retained. */
class ArtworkUndoRuntimeError extends Error {
	constructor(readonly code: ArtworkUndoRuntimeErrorCode | string) {
		super(code);
		this.name = 'ArtworkUndoRuntimeError';
	}
}

interface ActiveItemRecord {
	id: number;
	serverInstanceId: string;
}

interface UndoPlanInspector {
	validate<T = unknown>(
		id: string,
		expectations?: {
			kind?: string;
			digest?: string;
			serverInstanceId?: string | null;
		}
	): Promise<{ payload: T }>;
}

export interface ArtworkUndoRuntimeDependencies {
	plannerDependencies: ArtworkUndoPlannerDependencies;
	planStore: UndoPlanInspector;
	/** Hands the consumed, frozen plan to the durable worker. */
	enqueue(payload: FrozenUndoJobPayload): Promise<number>;
	getActiveServerInstanceId(): Promise<string | null>;
	getItem(mediaItemId: number, serverInstanceId: string): Promise<ActiveItemRecord | null>;
	mutationsAllowed?(): void;
	previewPlan?: ReturnType<typeof createArtworkUndoPlanner>;
	confirmPlan?: (
		input: Parameters<typeof confirmArtworkUndoPlan>[0]
	) => Promise<ConfirmedArtworkUndoPlan>;
}

function positiveItemId(value: number): boolean {
	return Number.isSafeInteger(value) && value > 0;
}

function validIdentifier(value: string): boolean {
	return value.length > 0 && value.trim() === value;
}

function assertSlot(slot: UndoPlanSlot): void {
	if (!['poster', 'background', 'title_card'].includes(slot.kind)) {
		throw new ArtworkUndoRuntimeError('invalid_request');
	}
	if (slot.season !== null && (!Number.isSafeInteger(slot.season) || slot.season < 0)) {
		throw new ArtworkUndoRuntimeError('invalid_request');
	}
	if (slot.episode !== null && (!Number.isSafeInteger(slot.episode) || slot.episode < 0)) {
		throw new ArtworkUndoRuntimeError('invalid_request');
	}
	if (slot.kind === 'title_card') {
		if (slot.season === null || slot.episode === null) {
			throw new ArtworkUndoRuntimeError('invalid_request');
		}
	} else if (slot.episode !== null) {
		throw new ArtworkUndoRuntimeError('invalid_request');
	}
}

function scopedUndoPlan(
	serverInstanceId: string,
	mediaItemId: number,
	scope: ActiveItemUndoScope
): UndoPlanScope {
	switch (scope.kind) {
		case 'item':
			return { kind: 'item', serverInstanceId, mediaItemId };
		case 'revision':
			if (!validIdentifier(scope.revisionId)) {
				throw new ArtworkUndoRuntimeError('invalid_request');
			}
			return { kind: 'revision', serverInstanceId, revisionId: scope.revisionId };
		case 'slot':
			assertSlot(scope.slot);
			return {
				kind: 'slot',
				serverInstanceId,
				target: { kind: 'item', mediaItemId },
				slot: scope.slot
			};
		case 'season':
			if (!Number.isSafeInteger(scope.season) || scope.season < 0) {
				throw new ArtworkUndoRuntimeError('invalid_request');
			}
			return { kind: 'season', serverInstanceId, mediaItemId, season: scope.season };
		case 'destination':
			if (scope.destination !== 'server') {
				throw new ArtworkUndoRuntimeError('invalid_request');
			}
			return {
				kind: 'destination',
				serverInstanceId,
				target: { kind: 'item', mediaItemId },
				destination: scope.destination
			};
		case 'group':
			if (!validIdentifier(scope.revisionGroupId)) {
				throw new ArtworkUndoRuntimeError('invalid_request');
			}
			return {
				kind: 'group',
				serverInstanceId,
				revisionGroupId: scope.revisionGroupId
			};
	}
}

function planContainsItem(payload: UndoPlanPayloadV1, mediaItemId: number): boolean {
	return payload.operations.some(
		(operation) => operation.target.kind === 'item' && operation.target.mediaItemId === mediaItemId
	);
}

function previewContainsItem(preview: ArtworkUndoPreview, mediaItemId: number): boolean {
	return preview.operations.some(
		(operation) => operation.target.kind === 'item' && operation.target.mediaItemId === mediaItemId
	);
}

/**
 * Bind the generic planner/executor to the active item route. The item in the URL
 * is an authorization anchor even for revision/group scopes and is checked again
 * before the single-use plan is consumed.
 */
export function createArtworkUndoRuntime(dependencies: ArtworkUndoRuntimeDependencies) {
	const mutationsAllowed = dependencies.mutationsAllowed ?? assertMutationsAllowed;
	const previewPlan =
		dependencies.previewPlan ?? createArtworkUndoPlanner(dependencies.plannerDependencies);
	const confirmPlan =
		dependencies.confirmPlan ??
		((input: Parameters<typeof confirmArtworkUndoPlan>[0]) =>
			confirmArtworkUndoPlan(input, dependencies.plannerDependencies));

	async function activeItem(mediaItemId: number): Promise<ActiveItemRecord> {
		if (!positiveItemId(mediaItemId)) throw new ArtworkUndoRuntimeError('invalid_request');
		const serverInstanceId = await dependencies.getActiveServerInstanceId();
		if (!serverInstanceId) {
			throw new ArtworkUndoRuntimeError('server_instance_not_found');
		}
		const item = await dependencies.getItem(mediaItemId, serverInstanceId);
		if (!item || item.id !== mediaItemId || item.serverInstanceId !== serverInstanceId) {
			throw new ArtworkUndoRuntimeError('item_not_found');
		}
		return item;
	}

	async function preview(input: PreviewActiveItemArtworkUndoInput): Promise<ArtworkUndoPreview> {
		mutationsAllowed();
		const item = await activeItem(input.mediaItemId);
		const scope = scopedUndoPlan(item.serverInstanceId, item.id, input.scope ?? { kind: 'item' });
		const result = await previewPlan({ scope });
		if (!previewContainsItem(result, item.id)) {
			throw new ArtworkUndoRuntimeError('undo_scope_not_found');
		}
		return result;
	}

	async function confirm(
		input: ConfirmActiveItemArtworkUndoInput
	): Promise<ConfirmedArtworkUndoJob> {
		mutationsAllowed();
		const item = await activeItem(input.mediaItemId);
		if (!validIdentifier(input.planId) || !/^[a-f0-9]{64}$/.test(input.digest)) {
			throw new ArtworkUndoRuntimeError('invalid_request');
		}
		const inspected = await dependencies.planStore.validate<unknown>(input.planId, {
			kind: UNDO_PLAN_KIND,
			digest: input.digest,
			serverInstanceId: item.serverInstanceId
		});
		try {
			assertUndoPlanPayload(inspected.payload);
		} catch {
			throw new ArtworkUndoRuntimeError('plan_scope_mismatch');
		}
		if (
			inspected.payload.scope.serverInstanceId !== item.serverInstanceId ||
			!planContainsItem(inspected.payload, item.id)
		) {
			throw new ArtworkUndoRuntimeError('plan_scope_mismatch');
		}

		const confirmed = await confirmPlan({
			planId: input.planId,
			digest: input.digest,
			serverInstanceId: item.serverInstanceId
		});
		if (!planContainsItem(confirmed.payload, item.id)) {
			throw new ArtworkUndoRuntimeError('plan_scope_mismatch');
		}
		// The plan is consumed here, so the frozen payload — not the plan id — is what
		// the worker replays. A restart mid-undo therefore resumes the same operations
		// instead of losing them with the request that started them.
		const jobId = await dependencies.enqueue({
			kind: 'undo',
			planId: confirmed.planId,
			digest: confirmed.digest,
			plan: confirmed.payload
		});
		return {
			jobId,
			planId: confirmed.planId,
			digest: confirmed.digest,
			operationCount: confirmed.payload.summary.operationCount
		};
	}

	return { preview, confirm };
}

let liveRuntime: ReturnType<typeof createArtworkUndoRuntime> | null = null;
let liveExecutor: ArtworkUndoExecutor | null = null;

/** Shared executor wiring: confirmation enqueues, and the worker executes with it. */
function executor(): ArtworkUndoExecutor {
	if (liveExecutor) return liveExecutor;
	const serverRegistry = createDatabaseApplyServerRegistry();
	const snapshotStore = new ArtworkSnapshotStore(
		resolveArtworkSnapshotDirectory(resolveDataPaths(env.DATABASE_URL, env.APP_KEY_FILE))
	);
	liveExecutor = createArtworkUndoExecutor({
		serverRegistry,
		snapshots: createArtworkSnapshotRepository(db, snapshotStore),
		ledger: createArtworkRevisionLedger(db),
		artworkLocks: createLiveArtworkLockManager(db)
	});
	return liveExecutor;
}

function runtime() {
	if (liveRuntime) return liveRuntime;
	const serverRegistry = createDatabaseApplyServerRegistry();
	const plannerDependencies: ArtworkUndoPlannerDependencies = {
		database: db,
		serverRegistry,
		planStore: operationPlanStore
	};
	liveRuntime = createArtworkUndoRuntime({
		plannerDependencies,
		planStore: operationPlanStore,
		enqueue: async (payload) => (await enqueueJobDetailed(payload, { trigger: 'undo' })).jobId,
		getActiveServerInstanceId: async () => (await getActiveServerInstance())?.id ?? null,
		getItem: async (mediaItemId, serverInstanceId) => {
			const item = await getMediaItem(mediaItemId, serverInstanceId);
			return item ? { id: item.id, serverInstanceId: item.serverInstanceId } : null;
		}
	});
	return liveRuntime;
}

/** Execute a frozen undo job. Called by the durable worker, never by a request. */
export async function executeFrozenArtworkUndoJob(
	input: ExecuteArtworkUndoInput
): Promise<ArtworkUndoExecutionResult> {
	const result = await executor()(input);
	await refreshUndoneCoverage(result);
	return result;
}

/**
 * Re-derive coverage for the occurrences this undo touched.
 *
 * An undo is the one operation that *withdraws* a claim: the ledger's successful
 * undo cancels the apply it reverses, so without this pass the projection would
 * keep reporting artwork we deliberately removed. The scoped replace also drops
 * rows for slots that now have no evidence at all, which an upsert-only refresh
 * would strand.
 *
 * Collection-scoped operations are skipped: a collection carries no canonical
 * identity, so it is outside coverage entirely.
 */
async function refreshUndoneCoverage(result: ArtworkUndoExecutionResult): Promise<void> {
	const byServer = new Map<string, Set<number>>();
	for (const operation of result.operations) {
		if (operation.target.kind !== 'item') continue;
		let ids = byServer.get(operation.serverInstanceId);
		if (!ids) {
			ids = new Set<number>();
			byServer.set(operation.serverInstanceId, ids);
		}
		ids.add(operation.target.mediaItemId);
	}
	for (const [serverInstanceId, mediaItemIds] of byServer) {
		await refreshCoverageAfter('undo', { serverInstanceId, mediaItemIds: [...mediaItemIds] });
	}
}

export function previewActiveItemArtworkUndo(
	input: PreviewActiveItemArtworkUndoInput
): Promise<ArtworkUndoPreview> {
	return runtime().preview(input);
}

export function confirmActiveItemArtworkUndo(
	input: ConfirmActiveItemArtworkUndoInput
): Promise<ConfirmedArtworkUndoJob> {
	return runtime().confirm(input);
}
