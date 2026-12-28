export type ReviewShortcut =
	| 'previous'
	| 'next'
	| 'stage_suggestion'
	| 'ignore'
	| 'compare'
	| 'apply_next';

const SHORTCUTS: Record<string, ReviewShortcut> = {
	k: 'previous',
	j: 'next',
	s: 'stage_suggestion',
	i: 'ignore',
	c: 'compare',
	a: 'apply_next'
};

export function isEditableReviewTarget(
	target: { tagName?: string; isContentEditable?: boolean } | null | undefined
): boolean {
	if (!target) return false;
	const tag = target.tagName?.toLowerCase();
	return Boolean(
		target.isContentEditable || tag === 'input' || tag === 'textarea' || tag === 'select'
	);
}

interface KeyInput {
	key: string;
	altKey?: boolean;
	ctrlKey?: boolean;
	metaKey?: boolean;
	repeat?: boolean;
}

export type QueueShortcut = { pick: number } | 'next' | 'previous' | 'keep';

/** Keys for Review's one-title-at-a-time queue; `pick` counts from zero. */
export function queueShortcutForKey(input: KeyInput): QueueShortcut | null {
	if (input.altKey || input.ctrlKey || input.metaKey || input.repeat) return null;
	if (/^[1-9]$/u.test(input.key)) return { pick: Number(input.key) - 1 };
	const key = input.key.toLocaleLowerCase('en-US');
	if (key === 'j') return 'next';
	if (key === 'k') return 'previous';
	return key === 'r' ? 'keep' : null;
}

export function reviewShortcutForKey(input: KeyInput): ReviewShortcut | null {
	if (input.altKey || input.ctrlKey || input.metaKey || input.repeat) return null;
	return SHORTCUTS[input.key.toLocaleLowerCase('en-US')] ?? null;
}

export function reviewShortcutsBlocked(input: {
	busy?: boolean;
	reviewBusy?: boolean;
	finishingAdvance?: boolean;
	confirmationOpen?: boolean;
	undoBusy?: boolean;
	undoOpen?: boolean;
	modalOpen?: boolean;
}): boolean {
	return Object.values(input).some(Boolean);
}
