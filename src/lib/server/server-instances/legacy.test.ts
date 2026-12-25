import { describe, expect, it } from 'vitest';
import { legacyServerConnectionFromConfig } from './legacy';

describe('legacy server connection selection', () => {
	it('describes the configured Jellyfin server', () => {
		expect(
			legacyServerConnectionFromConfig({
				jellyfinUrl: 'http://jellyfin:8096',
				jellyfinApiKey: 'jellyfin-key'
			})
		).toEqual({
			type: 'jellyfin',
			baseUrl: 'http://jellyfin:8096',
			credential: 'jellyfin-key',
			connectionSettings: null
		});
	});
});
