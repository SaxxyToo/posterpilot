import type { CapabilitySupport, MediaServerCapabilities, MediaServerIdentity } from './types';

const EVIDENCE = new Set<MediaServerCapabilities['evidence']>([
	'provider_contract',
	'advertised',
	'verified',
	'unknown'
]);

function support(value: unknown, fallback: CapabilitySupport): CapabilitySupport {
	if (value === true || value === 'supported') return 'supported';
	if (value === false || value === 'unsupported') return 'unsupported';
	if (value === 'unknown') return 'unknown';
	return fallback;
}

/** Provider contracts are conservative: unsupported operations stay explicit. */
export function defaultMediaServerCapabilities(): MediaServerCapabilities {
	return {
		posterWrite: 'supported',
		backgroundWrite: 'supported',
		seasonWrite: 'supported',
		episodeWrite: 'supported',
		// Jellyfin locks via the item-level `LockData` flag (no per-image lock exists),
		// which protects applied artwork from its automatic metadata agents.
		fieldLock: 'supported',
		currentImageRetrieval: 'supported',
		artworkDelete: 'supported',
		nativeCollectionDiscovery: 'supported',
		collectionArtwork: 'supported',
		evidence: 'provider_contract',
		limitations: ['field_lock_item_level', 'field_lock_blocks_item_metadata_refresh']
	};
}

const FIELD_LOCK_LIMITATION = 'field_lock_';

/** Merge stored advertised/verified values into the conservative provider contract. */
export function normalizeMediaServerCapabilities(
	value: Record<string, unknown> | null | undefined
): MediaServerCapabilities {
	const fallback = defaultMediaServerCapabilities();
	if (!value) return fallback;
	const rawEvidence = value.evidence;
	const evidence =
		typeof rawEvidence === 'string' &&
		EVIDENCE.has(rawEvidence as MediaServerCapabilities['evidence'])
			? (rawEvidence as MediaServerCapabilities['evidence'])
			: fallback.evidence;
	return {
		posterWrite: support(value.posterWrite, fallback.posterWrite),
		backgroundWrite: support(value.backgroundWrite, fallback.backgroundWrite),
		seasonWrite: support(value.seasonWrite, fallback.seasonWrite),
		episodeWrite: support(value.episodeWrite, fallback.episodeWrite),
		// fieldLock is a shipped code contract, not a discovered capability: older
		// stored snapshots predate the Jellyfin LockData implementation and
		// claim "unsupported". A stale cache must not keep locking disabled, so the
		// contract always wins for this field.
		fieldLock: fallback.fieldLock,
		currentImageRetrieval: support(value.currentImageRetrieval, fallback.currentImageRetrieval),
		artworkDelete: support(value.artworkDelete, fallback.artworkDelete),
		nativeCollectionDiscovery: support(
			value.nativeCollectionDiscovery,
			fallback.nativeCollectionDiscovery ?? 'unknown'
		),
		collectionArtwork: support(value.collectionArtwork, fallback.collectionArtwork ?? 'unknown'),
		evidence,
		limitations: Array.isArray(value.limitations)
			? [
					// The field-lock limitations describe the same shipped contract as
					// `fieldLock` above, so they come from the code, never the snapshot.
					...value.limitations.filter(
						(entry): entry is string =>
							typeof entry === 'string' && !entry.startsWith(FIELD_LOCK_LIMITATION)
					),
					...fallback.limitations.filter((entry) => entry.startsWith(FIELD_LOCK_LIMITATION))
				]
			: fallback.limitations
	};
}

export function mediaServerIdentity(
	instanceId?: string | null,
	name?: string | null
): MediaServerIdentity {
	return { type: 'jellyfin', instanceId: instanceId || null, name: name?.trim() || null };
}
