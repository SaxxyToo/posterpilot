/** Where one replaced piece of artwork sits, and what stops it from being applied again. */
interface ReplacedEntry {
	revisionId: string;
	mediaItemId: number;
	kind: string;
	season: number | null;
	problem: string | null;
}

export interface ReplacedGroup<T> {
	key: string;
	/** The entry to describe the group with. */
	first: T;
	entries: T[];
}

/**
 * Season and episode artwork with the same problem is one thing to fix, however many
 * episodes it covers. Anything that can be re-applied stays a choice of its own.
 */
export function groupReplaced<T extends ReplacedEntry>(entries: readonly T[]): ReplacedGroup<T>[] {
	const groups = new Map<string, ReplacedGroup<T>>();
	for (const entry of entries) {
		const key =
			entry.problem && entry.season !== null
				? `${entry.mediaItemId}:${entry.kind}:${entry.problem}`
				: entry.revisionId;
		const group = groups.get(key);
		if (group) group.entries.push(entry);
		else groups.set(key, { key, first: entry, entries: [entry] });
	}
	return [...groups.values()];
}
