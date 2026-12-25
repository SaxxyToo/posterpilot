import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

import { buildUndoPlan, type UndoPlanPayloadV1 } from './undo-plan';
import type { ArtworkUndoPlannerDependencies, ArtworkUndoPreview } from './undo-planner';
import { createArtworkUndoRuntime, type ArtworkUndoRuntimeDependencies } from './undo-runtime';

const currentFingerprint = 'a'.repeat(64);
const restoreFingerprint = 'b'.repeat(64);
function plan(mediaItemId = 7, serverInstanceId = 'server-a') {
	return buildUndoPlan({
		plannedAt: '2026-07-11T12:00:00.000Z',
		scope: { kind: 'item', serverInstanceId, mediaItemId },
		operations: [
			{
				revisionId: 'revision-1',
				revisionGroupId: 'apply-group-1',
				revisionCreatedAt: '2026-07-11T11:00:00.000Z',
				serverInstanceId,
				target: { kind: 'item', mediaItemId },
				destination: 'server',
				targetId: 'rating-key-7',
				slot: { kind: 'poster', season: null, episode: null },
				beforeSnapshotId: 'snapshot-1',
				current: {
					state: 'present',
					fingerprint: currentFingerprint,
					artworkVersion: 3
				},
				snapshot: {
					state: 'present',
					fingerprint: restoreFingerprint,
					restorable: true
				}
			}
		]
	});
}

function publicPreview(payload: UndoPlanPayloadV1, digest: string): ArtworkUndoPreview {
	return {
		planId: 'undo-plan-1',
		digest,
		scope: payload.scope,
		operations: payload.operations.map((operation) => ({
			id: operation.id,
			revisionId: operation.revisionId,
			revisionGroupId: operation.revisionGroupId,
			beforeSnapshotId: operation.beforeSnapshotId,
			serverInstanceId: operation.serverInstanceId,
			target: operation.target,
			destination: operation.destination,
			slot: operation.slot,
			current: {
				state: operation.current.state,
				artworkVersion: operation.current.artworkVersion
			},
			snapshot: {
				state: operation.snapshot.state,
				restorable: operation.snapshot.restorable
			}
		})),
		summary: payload.summary
	};
}

function runtimeHarness(options: { planItemId?: number; activeServer?: string | null } = {}) {
	const built = plan(options.planItemId ?? 7);
	const previewPlan = vi.fn().mockResolvedValue(publicPreview(built.payload, built.digest));
	const confirmPlan = vi.fn().mockResolvedValue({
		planId: 'undo-plan-1',
		digest: built.digest,
		payload: built.payload
	});
	const enqueue = vi.fn().mockResolvedValue(42);
	const validate = vi.fn().mockResolvedValue({ payload: built.payload });
	const getItem = vi.fn(async (id: number, serverInstanceId: string) =>
		id === 7 && serverInstanceId === 'server-a' ? { id: 7, serverInstanceId: 'server-a' } : null
	);
	const dependencies: ArtworkUndoRuntimeDependencies = {
		plannerDependencies: {} as ArtworkUndoPlannerDependencies,
		enqueue,
		planStore: { validate },
		getActiveServerInstanceId: vi.fn().mockResolvedValue(options.activeServer ?? 'server-a'),
		getItem,
		mutationsAllowed: vi.fn(),
		previewPlan,
		confirmPlan
	};
	return {
		runtime: createArtworkUndoRuntime(dependencies),
		built,
		previewPlan,
		confirmPlan,
		enqueue,
		validate,
		getItem
	};
}

describe('active-item artwork undo runtime', () => {
	it('previews without executing and binds item scope to the active server', async () => {
		const harness = runtimeHarness();
		const preview = await harness.runtime.preview({ mediaItemId: 7 });

		expect(preview.planId).toBe('undo-plan-1');
		expect(harness.previewPlan).toHaveBeenCalledWith({
			scope: { kind: 'item', serverInstanceId: 'server-a', mediaItemId: 7 }
		});
		expect(harness.enqueue).not.toHaveBeenCalled();
	});

	it('validates plan ownership before consuming and enqueues the exact confirmed payload', async () => {
		const harness = runtimeHarness();
		const job = await harness.runtime.confirm({
			mediaItemId: 7,
			planId: 'undo-plan-1',
			digest: harness.built.digest
		});

		expect(harness.validate).toHaveBeenCalledWith('undo-plan-1', {
			kind: 'artwork_undo',
			digest: harness.built.digest,
			serverInstanceId: 'server-a'
		});
		expect(harness.confirmPlan).toHaveBeenCalledWith({
			planId: 'undo-plan-1',
			digest: harness.built.digest,
			serverInstanceId: 'server-a'
		});
		expect(harness.enqueue).toHaveBeenCalledWith({
			kind: 'undo',
			planId: 'undo-plan-1',
			digest: harness.built.digest,
			plan: harness.built.payload
		});
		expect(job).toMatchObject({ jobId: 42, planId: 'undo-plan-1', digest: harness.built.digest });
	});

	it('rejects the wrong item or server before plan confirmation', async () => {
		const wrongItem = runtimeHarness({ planItemId: 8 });
		await expect(
			wrongItem.runtime.confirm({
				mediaItemId: 7,
				planId: 'undo-plan-1',
				digest: wrongItem.built.digest
			})
		).rejects.toMatchObject({ code: 'plan_scope_mismatch' });
		expect(wrongItem.confirmPlan).not.toHaveBeenCalled();

		const wrongServer = runtimeHarness({ activeServer: 'server-b' });
		await expect(wrongServer.runtime.preview({ mediaItemId: 7 })).rejects.toMatchObject({
			code: 'item_not_found'
		});
		expect(wrongServer.previewPlan).not.toHaveBeenCalled();
	});

	it('rejects a revision/group preview that does not contain the URL item', async () => {
		const harness = runtimeHarness({ planItemId: 8 });
		await expect(
			harness.runtime.preview({
				mediaItemId: 7,
				scope: { kind: 'revision', revisionId: 'revision-1' }
			})
		).rejects.toMatchObject({ code: 'undo_scope_not_found' });
		expect(harness.enqueue).not.toHaveBeenCalled();
	});

	it('does not swallow stale or replay failures from exact confirmation', async () => {
		const harness = runtimeHarness();
		for (const code of ['plan_stale', 'plan_consumed']) {
			harness.confirmPlan.mockRejectedValueOnce(
				Object.assign(new Error('private state'), { code })
			);
			await expect(
				harness.runtime.confirm({
					mediaItemId: 7,
					planId: 'undo-plan-1',
					digest: harness.built.digest
				})
			).rejects.toMatchObject({ code });
		}
		expect(harness.enqueue).not.toHaveBeenCalled();
	});
});
