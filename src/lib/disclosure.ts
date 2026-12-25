export interface DisclosureState {
	shown: number;
	remaining: number;
	next: number;
}

function boundedCount(value: number): number {
	return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

/** Keep progressive disclosure arithmetic bounded and deterministic for untrusted payload counts. */
export function disclosureState(
	currentLimit: number,
	total: number,
	batchSize: number
): DisclosureState {
	const boundedTotal = boundedCount(total);
	const boundedBatch = boundedCount(batchSize);
	const shown = Math.min(boundedCount(currentLimit), boundedTotal);
	const remaining = boundedTotal - shown;
	return {
		shown,
		remaining,
		next: Math.min(boundedBatch, remaining)
	};
}

/** Reveal one stable batch without ever exceeding the available inventory. */
export function nextDisclosureLimit(
	currentLimit: number,
	total: number,
	batchSize: number
): number {
	const state = disclosureState(currentLimit, total, batchSize);
	return state.shown + state.next;
}
