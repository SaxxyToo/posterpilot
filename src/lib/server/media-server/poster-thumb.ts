/**
 * Build a grid-sized poster URL for the thumbnail proxy. Pure and `$env`-free.
 *
 * Jellyfin honors a `fillWidth` query param on its image URLs, so no image-processing
 * dependency is needed.
 */
/** Target width (px) for a grid poster thumbnail. */
export const GRID_THUMB_WIDTH = 360;

/** Add a scoped cache version without dropping existing server auth/query fields. */
export function versionedArtworkUrl(originalUrl: string, artworkVersion: number): string {
	if (!originalUrl) return originalUrl;
	const safeVersion = Number.isInteger(artworkVersion) && artworkVersion >= 0 ? artworkVersion : 0;
	const url = new URL(originalUrl);
	url.searchParams.set('posterpilot_v', String(safeVersion));
	return url.toString();
}

/**
 * Given an item's stored (token-bearing) poster URL, return the URL to fetch for a
 * grid-sized thumbnail.
 */
export function resizedPosterUrl(originalUrl: string, width: number = GRID_THUMB_WIDTH): string {
	if (!originalUrl) return originalUrl;
	const sep = originalUrl.includes('?') ? '&' : '?';
	return `${originalUrl}${sep}fillWidth=${width}&quality=90`;
}
