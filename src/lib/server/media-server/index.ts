/**
 * Media-server provider factory + public surface of the module.
 *
 * `createMediaServer(connection)` constructs the provider for one explicit
 * server instance with its credentials bound. The whole app (sync, discover,
 * apply, the settings test) obtains a `MediaServer` from here and never
 * imports a provider directly.
 */

import { jellyfinProvider } from './jellyfin';
import { mediaServerIdentity, normalizeMediaServerCapabilities } from './capabilities';
import type { MediaServer, ServerType } from './types';

export type {
	MediaServer,
	ServerType,
	ServerItem,
	ServerChild,
	ServerLibrary,
	ServerItemCredits,
	ServerNativeCollection,
	ServerNativeCollectionMember,
	ConnectionResult,
	LockField,
	MediaServerIdentity,
	MediaServerCapabilities,
	CapabilitySupport,
	ServerArtwork,
	ServerArtworkKind
} from './types';

/** Credentials-bound input used by the named-server registry. */
export interface MediaServerConnection {
	instanceId?: string | null;
	name?: string | null;
	type: ServerType;
	baseUrl: string;
	credential: string;
	capabilities?: Record<string, unknown> | null;
}

/**
 * Construct a provider for one explicit server instance. Keeping this factory here
 * prevents apply/jobs from importing provider implementations or falling back to
 * whichever legacy server happens to be active.
 */
export function createMediaServer(connection: MediaServerConnection): MediaServer {
	const context = {
		identity: mediaServerIdentity(connection.instanceId, connection.name),
		capabilities: normalizeMediaServerCapabilities(connection.capabilities)
	};
	return jellyfinProvider(connection.baseUrl, connection.credential, context);
}
