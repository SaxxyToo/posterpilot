export interface BuildInfo {
	/** When the image was built; null for a local build. */
	date: string | null;
	/** Short commit id. */
	revision: string | null;
}

/** The stamp the published image carries. Anything malformed counts as absent. */
export function readBuildInfo(env: Record<string, string | undefined>): BuildInfo {
	const date = env.BUILD_DATE ? new Date(env.BUILD_DATE) : null;
	const revision = env.BUILD_REVISION?.trim() ?? '';
	return {
		date: date && !Number.isNaN(date.getTime()) ? date.toISOString() : null,
		revision: /^[0-9a-f]{7,40}$/i.test(revision) ? revision.slice(0, 7) : null
	};
}
