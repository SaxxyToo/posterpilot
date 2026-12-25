import { describe, expect, it } from 'vitest';
import {
	defaultMediaServerCapabilities,
	mediaServerIdentity,
	normalizeMediaServerCapabilities
} from './capabilities';

describe('media-server capability normalization', () => {
	it('publishes conservative provider contracts without inferring unsupported operations', () => {
		expect(defaultMediaServerCapabilities()).toMatchObject({
			posterWrite: 'supported',
			backgroundWrite: 'supported',
			fieldLock: 'supported',
			currentImageRetrieval: 'supported',
			artworkDelete: 'supported',
			nativeCollectionDiscovery: 'supported',
			collectionArtwork: 'supported',
			evidence: 'provider_contract'
		});
		expect(defaultMediaServerCapabilities().limitations.includes('field_lock_not_applicable')).toBe(
			false
		);
	});

	it('declares the item-level lock contract and its metadata scope for Jellyfin', () => {
		const limitations = defaultMediaServerCapabilities().limitations;
		expect(limitations).toContain('field_lock_item_level');
		expect(limitations).toContain('field_lock_blocks_item_metadata_refresh');
	});

	it('normalizes stored boolean and string capabilities while retaining safe defaults', () => {
		expect(
			normalizeMediaServerCapabilities({
				posterWrite: false,
				backgroundWrite: 'supported',
				nativeCollectionDiscovery: false,
				evidence: 'verified',
				limitations: ['poster_write_disabled', 42]
			})
		).toEqual({
			posterWrite: 'unsupported',
			backgroundWrite: 'supported',
			seasonWrite: 'supported',
			episodeWrite: 'supported',
			fieldLock: 'supported',
			currentImageRetrieval: 'supported',
			artworkDelete: 'supported',
			nativeCollectionDiscovery: 'unsupported',
			collectionArtwork: 'supported',
			evidence: 'verified',
			limitations: [
				'poster_write_disabled',
				'field_lock_item_level',
				'field_lock_blocks_item_metadata_refresh'
			]
		});
	});

	it('lets the shipped field-lock contract override a stale stored cache', () => {
		// Capabilities stored per instance are a snapshot of what the code believed at
		// connect time. The Jellyfin fieldLock contract changed from "no lock
		// concept" to LockData, so a pre-upgrade cache must not keep locking disabled.
		expect(normalizeMediaServerCapabilities({ fieldLock: 'unsupported' }).fieldLock).toBe(
			'supported'
		);
		expect(normalizeMediaServerCapabilities({ fieldLock: false }).fieldLock).toBe('supported');
		// The lock's scope travels with the contract too: a pre-upgrade snapshot's
		// `field_lock_not_applicable` must not hide that the lock covers the whole item.
		expect(
			normalizeMediaServerCapabilities({
				limitations: ['field_lock_not_applicable', 'custom_note']
			}).limitations
		).toEqual(['custom_note', 'field_lock_item_level', 'field_lock_blocks_item_metadata_refresh']);
	});

	it('normalizes concrete non-secret instance identity', () => {
		expect(mediaServerIdentity('server-1', '  Cinema  ')).toEqual({
			instanceId: 'server-1',
			name: 'Cinema',
			type: 'jellyfin'
		});
		expect(mediaServerIdentity()).toEqual({
			instanceId: null,
			name: null,
			type: 'jellyfin'
		});
	});
});
