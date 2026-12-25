import type { MediaServer, ServerArtwork } from '$lib/server/media-server';
import {
	downloadRemoteArtwork,
	RemoteArtworkDownloadError,
	safeArtworkRedirectPolicy,
	type DownloadedRemoteArtwork,
	type RemoteArtworkFetch,
	type RemoteArtworkUrlValidator
} from '$lib/server/remote-artwork';
import type {
	ApplyOperationExecutionContext,
	ApplyOperationExecutionResult,
	ApplyPlanExecutionResult
} from '$lib/server/plans/apply-executor';
import type { ApplyPlanOperation } from '$lib/server/plans/apply-plan';
import {
	sha256Bytes,
	unavailableArtworkVerification,
	verifyServerArtworkRead,
	type ArtworkVerificationResult
} from '$lib/server/revisions/verification';
import type { ArtworkLockManager } from './artwork-locks';
import type { ArtworkRevisionLedger } from './ledger';
import type { ArtworkSnapshotRepository } from './snapshots';

interface PreparedOperation {
	previewOnly: boolean;
	beforeSnapshotId: string;
	beforeArtwork: ServerArtwork | null | undefined;
	expectedBytes: ArrayBuffer;
	expectedContentType: string;
	expectedSha256: string;
}

export interface ArtworkApplyCoordinatorOptions {
	snapshots: ArtworkSnapshotRepository;
	ledger: ArtworkRevisionLedger;
	planId: string;
	jobId?: number | null;
	collectionHistory?: {
		collectionId: string;
		targetItemIds: number[];
	};
	/** Locks each applied slot against the server's agents; absent, nothing is locked. */
	artworkLocks?: ArtworkLockManager;
	clock?: () => Date;
	/**
	 * Test/integration seam; null or empty results fail the mandatory preflight.
	 * ArrayBuffer remains accepted for backwards compatibility and is treated as JPEG.
	 */
	fetchArtworkBytes?: (
		url: string
	) => Promise<ArrayBuffer | Pick<DownloadedRemoteArtwork, 'bytes' | 'contentType'> | null>;
	/** A better file than the selection's own URL when one exists; null uses that URL. */
	fetchOriginalArtwork?: (
		selection: ApplyPlanOperation['selection']
	) => Promise<Pick<DownloadedRemoteArtwork, 'bytes' | 'contentType'> | null>;
}

function safeNow(clock: () => Date): Date {
	const now = new Date(clock().getTime());
	if (!Number.isFinite(now.getTime())) throw new TypeError('Artwork coordinator clock is invalid');
	return now;
}

const MAX_PREFLIGHT_ARTWORK_BYTES = 50 * 1024 * 1024;

/**
 * Validate and download the exact frozen selection before any media-server mutation.
 * Known provider provenance stays on its strict asset-host allowlist. Custom and
 * providerless legacy selections keep their original URL semantics and use the
 * redirect policy shared by the media-server adapters.
 */
export async function preflightServerArtwork(
	url: string,
	provider: string | null,
	fetchImpl?: RemoteArtworkFetch
): Promise<Pick<DownloadedRemoteArtwork, 'bytes' | 'contentType'>> {
	const validateUrl: RemoteArtworkUrlValidator =
		provider === null || provider === 'custom'
			? safeArtworkRedirectPolicy
			: (target) => trustedProviderArtworkUrl(target, provider);
	const downloaded = await downloadRemoteArtwork(url, {
		maxBytes: MAX_PREFLIGHT_ARTWORK_BYTES,
		timeoutMs: 30_000,
		maxRedirects: 3,
		validateUrl,
		...(fetchImpl ? { fetchImpl } : {})
	});
	return { bytes: downloaded.bytes, contentType: downloaded.contentType };
}

/** Exported for direct unit testing of the per-provider artwork host allowlist. */
export function trustedProviderArtworkUrl(url: string | URL, provider: string | null): boolean {
	if (!provider) return false;
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return false;
	}
	if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port)
		return false;
	const host = parsed.hostname.toLowerCase();
	switch (provider) {
		case 'mediux':
			// api.mediux.pro is the retired host still referenced by older selections.
			return host === 'img.mediux.io' || host === 'api.mediux.pro';
		case 'tmdb':
			return host === 'image.tmdb.org';
		case 'theposterdb':
			// Candidates parsed from a set page live on the asset CDN
			// (images.theposterdb.com); the apex hosts stay trusted for the legacy
			// /api/assets fallback candidates.
			return (
				host === 'images.theposterdb.com' ||
				host === 'theposterdb.com' ||
				host === 'www.theposterdb.com'
			);
		case 'fanarttv':
			return host === 'fanart.tv' || host.endsWith('.fanart.tv');
		default:
			return false;
	}
}

function serverArtworkKind(operation: ApplyPlanOperation): 'poster' | 'background' {
	return operation.slot.kind === 'background' ? 'background' : 'poster';
}

function preparedArtwork(
	result: ArrayBuffer | Pick<DownloadedRemoteArtwork, 'bytes' | 'contentType'> | null
): Pick<DownloadedRemoteArtwork, 'bytes' | 'contentType'> {
	if (!result) throw new RemoteArtworkDownloadError('remote_artwork_empty');
	const downloaded =
		result instanceof ArrayBuffer ? { bytes: result, contentType: 'image/jpeg' } : result;
	if (downloaded.bytes.byteLength === 0) {
		throw new RemoteArtworkDownloadError('remote_artwork_empty');
	}
	return downloaded;
}

function artworkFingerprint(artwork: ServerArtwork | null | undefined): string | null | undefined {
	return artwork === undefined ? undefined : artwork === null ? null : sha256Bytes(artwork.data);
}

function assertArtworkMatches(
	actual: ServerArtwork | null | undefined,
	expectedFingerprint: string | null | undefined
): void {
	if (actual === undefined || expectedFingerprint === undefined) {
		throw new Error('Current server artwork could not be verified before the artwork write');
	}
	if (artworkFingerprint(actual) !== expectedFingerprint) {
		throw new Error('Frozen destination changed before the artwork write');
	}
}

function safeSelectionProvenance(operation: ApplyPlanOperation): Record<string, unknown> {
	return {
		operationId: operation.id,
		selectionSource: operation.selection.selectionSource,
		sourceItem: operation.selection.sourceItem,
		providerAssetId: operation.selection.providerAssetId,
		setId: operation.selection.setId,
		setAuthor: operation.selection.setAuthor,
		designFamily: operation.selection.designFamily,
		language: operation.selection.language,
		discoveryRunId: operation.selection.discoveryRunId,
		resolvedTmdbId: operation.selection.resolvedTmdbId,
		resolvedMediaType: operation.selection.resolvedMediaType,
		score: operation.selection.score,
		width: operation.selection.width,
		height: operation.selection.height
	};
}

function failedVerification(result: ApplyOperationExecutionResult): ArtworkVerificationResult {
	return {
		ok: false,
		verification: 'failed',
		observedFingerprint: null,
		errorCode: 'artwork_write_failed',
		error: result.error ?? 'Artwork write failed.'
	};
}

/**
 * Bridge the frozen executor to immutable snapshots and append-only revisions.
 * A group is created lazily before the first operation for each server, so a
 * cancelled cross-server job never leaves untouched groups pending.
 */
export function createArtworkApplyCoordinator(options: ArtworkApplyCoordinatorOptions) {
	const clock = options.clock ?? (() => new Date());
	const prepared = new Map<string, PreparedOperation>();
	const groups = new Map<string, Promise<string>>();

	function ensureGroup(serverInstanceId: string): Promise<string> {
		let pending = groups.get(serverInstanceId);
		if (!pending) {
			pending = options.ledger
				.createGroup({
					serverInstanceId,
					operationPlanId: options.planId,
					jobId: options.jobId ?? null,
					kind: 'apply',
					initiator: options.jobId ? 'job' : 'user'
				})
				.then((group) => group.id);
			groups.set(serverInstanceId, pending);
		}
		return pending;
	}

	/**
	 * Read the slot's lock before the server write, so a lock the person set is
	 * told apart from the one the write itself takes, and return the step that
	 * locks the slot right after a successful write so the server's agents cannot
	 * overwrite the applied image. Neither step throws: the bytes are already on
	 * the server, so a lock failure must not record the apply as failed.
	 */
	async function claimArtworkLock(
		server: MediaServer,
		operation: ApplyPlanOperation,
		kind: 'poster' | 'background'
	): Promise<() => Promise<void>> {
		const locks = options.artworkLocks;
		if (!locks) return async () => undefined;
		const key = {
			serverInstanceId: operation.target.serverInstanceId,
			targetId: operation.targetId,
			kind
		};
		const claim = await locks.beforeApply(server, key);
		return () => locks.afterApply(server, key, claim);
	}

	async function prepareServer(operation: ApplyPlanOperation, server?: MediaServer): Promise<void> {
		const original = options.fetchArtworkBytes
			? await options.fetchArtworkBytes(operation.selection.url)
			: await options.fetchOriginalArtwork?.(operation.selection);
		const expected = preparedArtwork(
			original ??
				(await preflightServerArtwork(operation.selection.url, operation.selection.provider))
		);
		let beforeArtwork: ServerArtwork | null | undefined;
		if (server?.readArtwork) {
			try {
				beforeArtwork = await server.readArtwork(operation.targetId, serverArtworkKind(operation));
			} catch {
				beforeArtwork = undefined;
			}
		}
		if (beforeArtwork !== undefined) {
			assertArtworkMatches(beforeArtwork, operation.current.fingerprint);
		}

		const scope = {
			serverInstanceId: operation.target.serverInstanceId,
			mediaItemId: operation.target.mediaItemId,
			destination: 'server' as const,
			slot: operation.slot
		};
		await options.snapshots.captureServer({ ...scope, artwork: beforeArtwork, isOriginal: true });
		const before = await options.snapshots.captureServer({ ...scope, artwork: beforeArtwork });
		prepared.set(operation.id, {
			// ThePosterDB's public images are previews; only the download is full size.
			previewOnly: !original && operation.selection.provider === 'theposterdb',
			beforeSnapshotId: before.id,
			beforeArtwork,
			expectedBytes: expected.bytes,
			expectedContentType: expected.contentType,
			expectedSha256: sha256Bytes(expected.bytes)
		});
	}

	async function executeServerOperation(
		operation: ApplyPlanOperation,
		context: ApplyOperationExecutionContext
	): Promise<void> {
		const captured = prepared.get(operation.id);
		if (!captured) {
			throw new Error('Server operation was not prepared');
		}
		const server = context.server;
		if (!server?.readArtwork) {
			throw new Error('Current server artwork cannot be rechecked before the artwork write');
		}
		let liveArtwork: ServerArtwork | null | undefined;
		try {
			liveArtwork = await server.readArtwork(operation.targetId, serverArtworkKind(operation));
		} catch {
			liveArtwork = undefined;
		}
		// One verified read is required before the write, but either read may be
		// it. When prepare's read failed transiently, the live read is verified
		// against the plan's frozen fingerprint — the same expectation prepare
		// would have checked. When the live read failed but prepare verified,
		// that verification stands. Only when the destination was never read at
		// all does the write refuse to proceed: writing over artwork nobody could
		// see is the blind overwrite this check exists to prevent.
		if (liveArtwork !== undefined) {
			assertArtworkMatches(
				liveArtwork,
				captured.beforeArtwork !== undefined
					? artworkFingerprint(captured.beforeArtwork)
					: operation.current.fingerprint
			);
			if (captured.beforeArtwork === undefined) {
				// Prepare could not read the destination; this read just recovered it.
				// Persist it as the operation's before state, or the outcome recorder
				// would classify the verification unavailable and fail the apply —
				// and undo would keep an unavailable snapshot — even though the prior
				// bytes were in hand immediately before the mutation.
				const before = await options.snapshots.captureServer({
					serverInstanceId: operation.target.serverInstanceId,
					mediaItemId: operation.target.mediaItemId,
					destination: 'server',
					slot: operation.slot,
					artwork: liveArtwork
				});
				captured.beforeArtwork = liveArtwork;
				captured.beforeSnapshotId = before.id;
			}
		} else if (captured.beforeArtwork === undefined) {
			throw new Error('Current server artwork could not be verified before the artwork write');
		}
		if (context.isCancelled?.()) throw new Error('cancelled');

		if (operation.slot.kind === 'background') {
			if (!server.applyBackgroundBytes) {
				throw new Error('Target server does not support background artwork bytes');
			}
			const lockAppliedArtwork = await claimArtworkLock(server, operation, 'background');
			await server.applyBackgroundBytes(
				operation.targetId,
				captured.expectedBytes,
				captured.expectedContentType
			);
			await lockAppliedArtwork();
			return;
		}
		const lockAppliedArtwork = await claimArtworkLock(server, operation, 'poster');
		await server.applyPosterBytes(
			operation.targetId,
			captured.expectedBytes,
			captured.expectedContentType
		);
		await lockAppliedArtwork();
	}

	async function prepareOperation(
		operation: ApplyPlanOperation,
		context: ApplyOperationExecutionContext
	): Promise<void> {
		await ensureGroup(operation.target.serverInstanceId);
		await prepareServer(operation, context.server);
	}

	async function recordServerOutcome(
		operation: ApplyPlanOperation,
		result: ApplyOperationExecutionResult,
		server: MediaServer | undefined,
		groupId: string
	): Promise<ApplyOperationExecutionResult> {
		const before = prepared.get(operation.id) ?? null;
		let afterArtwork: ServerArtwork | null | undefined;
		let readError: unknown;
		if (server?.readArtwork) {
			try {
				afterArtwork = await server.readArtwork(operation.targetId, serverArtworkKind(operation));
			} catch (error) {
				readError = error;
				afterArtwork = undefined;
			}
		}
		const after = await options.snapshots.captureServer({
			serverInstanceId: operation.target.serverInstanceId,
			mediaItemId: operation.target.mediaItemId,
			destination: 'server',
			slot: operation.slot,
			artwork: afterArtwork
		});
		const observedFingerprint = afterArtwork ? sha256Bytes(afterArtwork.data) : null;

		let verification: ArtworkVerificationResult;
		if (result.status === 'failed') verification = failedVerification(result);
		else if (afterArtwork === undefined) verification = unavailableArtworkVerification(readError);
		else {
			verification = verifyServerArtworkRead({
				beforeState:
					before?.beforeArtwork === undefined
						? 'unavailable'
						: before.beforeArtwork === null
							? 'absent'
							: 'present',
				beforeIdentity: before?.beforeArtwork?.identity ?? null,
				beforeSha256:
					before?.beforeArtwork && before.beforeArtwork.data.byteLength > 0
						? sha256Bytes(before.beforeArtwork.data)
						: null,
				expectedSha256: before?.expectedSha256 ?? null,
				after: afterArtwork
			});
		}
		const verified = result.status === 'success' && verification.ok;
		const failed = result.status === 'failed' || !verification.ok;
		const observedAt = safeNow(clock);
		const recorded = await options.ledger.recordOutcome({
			groupId,
			serverInstanceId: operation.target.serverInstanceId,
			mediaItemId: operation.target.mediaItemId,
			beforeSnapshotId: before?.beforeSnapshotId ?? null,
			afterSnapshotId: after.id,
			action: 'apply',
			destination: 'server',
			kind: operation.slot.kind,
			season: operation.slot.season,
			episode: operation.slot.episode,
			applyMethod: 'server_bytes',
			sourceProvider: operation.selection.provider,
			provenance: safeSelectionProvenance(operation),
			priorFingerprint:
				before?.beforeArtwork && before.beforeArtwork.data.byteLength > 0
					? sha256Bytes(before.beforeArtwork.data)
					: operation.current.fingerprint,
			proposedFingerprint: before?.expectedSha256 ?? operation.selection.fingerprint,
			outcome: failed ? 'failed' : 'success',
			verification: verification.verification,
			errorCode: result.errorCode ?? verification.errorCode,
			error: result.error ?? verification.error,
			...(afterArtwork !== undefined
				? {
						slotState: {
							currentUrl: afterArtwork?.url ?? null,
							currentFingerprint: observedFingerprint,
							advanceArtworkVersion: verified,
							lastObservedAt: observedAt,
							...(verified ? { lastVerifiedAt: observedAt, externalChangedAt: null } : {})
						}
					}
				: {})
		});
		return {
			...result,
			status: failed ? 'failed' : 'success',
			verification: verification.verification,
			errorCode: result.errorCode ?? verification.errorCode ?? undefined,
			error: result.error ?? verification.error ?? undefined,
			observedFingerprint,
			...(!failed && before?.previewOnly ? { previewOnly: true as const } : {}),
			...(recorded.currentSlotState
				? { artworkVersion: recorded.currentSlotState.artworkVersion }
				: {})
		};
	}

	async function recordOutcome(
		operation: ApplyPlanOperation,
		result: ApplyOperationExecutionResult,
		context: ApplyOperationExecutionContext
	): Promise<ApplyOperationExecutionResult> {
		try {
			const groupId = await ensureGroup(operation.target.serverInstanceId);
			return await recordServerOutcome(operation, result, context.server, groupId);
		} finally {
			prepared.delete(operation.id);
		}
	}

	async function finalize(result: ApplyPlanExecutionResult): Promise<void> {
		const touched = new Set(result.items.map((item) => item.serverInstanceId));
		for (const serverInstanceId of touched) {
			const group = groups.get(serverInstanceId);
			if (!group) continue;
			await options.ledger.finalizeGroup({
				groupId: await group,
				serverInstanceId,
				summary: {
					planId: options.planId,
					jobId: options.jobId ?? null,
					...(options.collectionHistory ? { collectionHistory: options.collectionHistory } : {})
				}
			});
		}
	}

	return {
		prepareOperation,
		executeServerOperation,
		recordOutcome,
		finalize
	};
}

export type ArtworkApplyCoordinator = ReturnType<typeof createArtworkApplyCoordinator>;
