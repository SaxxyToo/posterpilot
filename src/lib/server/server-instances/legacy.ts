import type { ServerInstanceType } from './validation';

export const LEGACY_SERVER_INSTANCE_ID = 'legacy-default';
export const LEGACY_SERVER_INSTANCE_NAME = 'Default server';

/** Structural subset of AppConfig kept pure so tests do not import `$env`. */
export interface LegacyConfigurationSource {
	jellyfinUrl: string | null;
	jellyfinApiKey: string | null;
}

export interface LegacyServerConnection {
	type: ServerInstanceType;
	baseUrl: string | null;
	credential: string | null;
	connectionSettings: Record<string, unknown> | null;
}

/** The connection described by the original single-server settings. */
export function legacyServerConnectionFromConfig(
	config: LegacyConfigurationSource
): LegacyServerConnection {
	return {
		type: 'jellyfin',
		baseUrl: config.jellyfinUrl,
		credential: config.jellyfinApiKey,
		connectionSettings: null
	};
}
