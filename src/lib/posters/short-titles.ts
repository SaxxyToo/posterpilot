/** Shorter than this fits under a poster as it is. */
const FITS = 18;
/** A bare "2" or "Vol. 2" says less than the whole title. */
const MIN_REST = 7;

const words = (title: string) => title.trim().split(/\s+/);

/**
 * Titles without the opening words most of the list shares, for captions with little room:
 * "Harry Potter and the Goblet of Fire" becomes "Goblet of Fire". In the order given.
 */
export function shortTitles(titles: readonly string[]): string[] {
	const counts = new Map<string, number>();
	for (const title of titles) {
		const parts = words(title);
		for (let length = 2; length <= parts.length; length++) {
			const opening = parts.slice(0, length).join(' ').toLowerCase();
			counts.set(opening, (counts.get(opening) ?? 0) + 1);
		}
	}
	const wanted = Math.max(3, titles.length / 2);
	return titles.map((title) => {
		if (title.length <= FITS) return title;
		const parts = words(title);
		// The series' own name: the first film is often called just that.
		if ((counts.get(parts.join(' ').toLowerCase()) ?? 0) > 1) return title;
		for (let length = parts.length - 1; length >= 2; length--) {
			if ((counts.get(parts.slice(0, length).join(' ').toLowerCase()) ?? 0) < wanted) continue;
			const rest = parts
				.slice(length)
				.join(' ')
				.replace(/^[\s:–—-]+/, '');
			return rest.length >= MIN_REST ? rest[0].toUpperCase() + rest.slice(1) : title;
		}
		return title;
	});
}
