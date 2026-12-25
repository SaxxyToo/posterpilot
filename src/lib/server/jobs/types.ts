import type { ApplyPlanExecutionResult } from '$lib/server/plans/apply-executor';
import type { FrozenApplyJobPayload } from '$lib/server/plans/apply-plan';
import type { FrozenUndoJobPayload } from '$lib/server/artwork-revisions/undo-plan';

/** Immutable inputs accepted by the durable worker. */
export type JobPayload =
	| {
			kind: 'sync';
			serverInstanceId: string;
			full?: boolean;
			librarySectionKey?: string;
			/** Present only for a failed-item retry. */
			itemIds?: number[];
	  }
	| {
			/** Selective normalization of legacy automatic cross-type TMDB matches. */
			kind: 'tmdb_repair';
			serverInstanceId: string;
			/** Present only for a failed-item retry. */
			itemIds?: number[];
	  }
	| {
			kind: 'discover';
			serverInstanceId: string;
			itemIds?: number[];
			forceRefresh?: boolean;
	  }
	| FrozenApplyJobPayload
	| FrozenUndoJobPayload;

export type JobExecutionKind = JobPayload['kind'];
export type PersistedJobType =
	| 'sync'
	| 'full_rescan'
	| 'tmdb_repair'
	| 'discover'
	| 'apply'
	| 'undo'
	| 'retry'
	/** Only found in the history of older versions. */
	| 'automation'
	| 'diagnostics'
	| 'backup'
	| 'restore'
	| 'collection_apply'
	| 'cross_server_apply';

export interface JobItemOutcomeInput {
	serverInstanceId: string;
	mediaItemId?: number | null;
	destination?: string | null;
	kind?: string | null;
	season?: number | null;
	episode?: number | null;
	status: 'success' | 'failed' | 'skipped' | 'interrupted';
	retryable?: boolean;
	result?: Record<string, unknown> | null;
	errorCode?: string | null;
	error?: unknown;
}

/** Helpers passed to a task. All writes are durable before the promise resolves. */
export interface JobContext {
	jobId: number;
	isCancelled(): boolean;
	setPhase(phase: string | null): Promise<void>;
	setTotal(total: number): Promise<void>;
	progress(processed: number, currentItem: string | null): Promise<void>;
	recordOutcome(outcome: JobItemOutcomeInput): Promise<void>;
}

export interface JobTaskResult {
	summary: {
		processed: number;
		succeeded: number;
		failed: number;
		skipped?: number;
		interrupted?: number;
	};
	/** Present for the selective legacy TMDB normalization execution. */
	tmdbRepair?: {
		pendingBefore: number;
		pendingAfter: number;
	};
}

export type WorkerTaskResult = JobTaskResult | ApplyPlanExecutionResult;
