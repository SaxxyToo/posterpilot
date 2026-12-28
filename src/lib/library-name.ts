/** The name a library has in Jellyfin; its key means nothing to a person. */
export function libraryName(
	libraries: readonly { key: string; title: string }[],
	key: string,
	fallback: string
): string {
	return libraries.find((library) => library.key === key)?.title.trim() || fallback;
}
