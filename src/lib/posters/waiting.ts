export interface SlotOfTitle {
	kind: string;
	season: number | null;
	episode: number | null;
}

/** Addresses already on the server for a title, by slot key. */
export type PicksInPlace = Record<string, string[]>;

export const pickSlotKey = ({ kind, season, episode }: SlotOfTitle): string =>
	`${kind}:${season ?? ''}:${episode ?? ''}`;

/** A pick waits until its address is the one in place. */
export function isPickWaiting(
	inPlace: PicksInPlace,
	slot: SlotOfTitle,
	url: string | null | undefined
): boolean {
	return Boolean(url) && !inPlace[pickSlotKey(slot)]?.includes(url!);
}
