export type ServerType = 'plex' | 'jellyfin' | 'emby';

/** The server a fresh install is assumed to manage until told otherwise. */
export const DEFAULT_SERVER_TYPE: ServerType = 'jellyfin';

export interface ServerTypeHints {
	plexConfigured: boolean;
	jellyfinConfigured: boolean;
	embyConfigured: boolean;
}

/**
 * Resolve the active server type. An explicit value always wins. When it is unset or
 * unrecognized the default is Jellyfin — except for an install that carries only Plex
 * credentials: Plex used to be the implicit default, so those installs never had to
 * set `SERVER_TYPE` and must keep resolving to Plex after an upgrade.
 */
export function resolveServerType(value: string | undefined, hints: ServerTypeHints): ServerType {
	const explicit = value?.trim().toLowerCase();
	if (explicit === 'plex' || explicit === 'jellyfin' || explicit === 'emby') return explicit;
	if (hints.plexConfigured && !hints.jellyfinConfigured && !hints.embyConfigured) return 'plex';
	return DEFAULT_SERVER_TYPE;
}
