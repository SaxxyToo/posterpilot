export const REVIEW_STATES = [
	'new',
	'unresolved',
	'no_candidates',
	'suggestion_ready',
	'staged',
	'partial_failure',
	'externally_changed',
	'ignored',
	'completed'
] as const;

export type ReviewState = (typeof REVIEW_STATES)[number];

export interface ReviewFacts {
	ignored: boolean;
	/** Part of the last job failed. Only matters while something is still waiting. */
	partialFailure: boolean;
	externallyChanged: boolean;
	/** A pick that is not applied yet. */
	hasStagedSelection: boolean;
	/** Picks were made and every one is applied. */
	picksApplied: boolean;
	resolved: boolean;
	reviewed: boolean;
	hasCandidates: boolean;
	discoveryStatus: string;
}

/** One deterministic actionable state, ordered from exceptions to ordinary work. */
export function deriveReviewState(facts: ReviewFacts): ReviewState {
	if (facts.ignored) return 'ignored';
	if (facts.partialFailure && facts.hasStagedSelection) return 'partial_failure';
	if (facts.externallyChanged) return 'externally_changed';
	if (facts.hasStagedSelection) return 'staged';
	if (!facts.resolved) return 'unresolved';
	if (facts.reviewed || facts.picksApplied) return 'completed';
	if (facts.hasCandidates) return 'suggestion_ready';
	if (facts.discoveryStatus === 'empty' || facts.discoveryStatus === 'succeeded') {
		return 'no_candidates';
	}
	return 'new';
}
