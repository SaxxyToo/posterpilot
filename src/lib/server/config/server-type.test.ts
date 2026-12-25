import { describe, expect, it } from 'vitest';
import { resolveServerType } from './server-type';

const none = { plexConfigured: false, jellyfinConfigured: false, embyConfigured: false };

describe('resolveServerType', () => {
	it('defaults a fresh install to Jellyfin', () => {
		expect(resolveServerType(undefined, none)).toBe('jellyfin');
		expect(resolveServerType('', none)).toBe('jellyfin');
	});

	it('honors an explicit value regardless of which credentials exist', () => {
		expect(resolveServerType('plex', { ...none, jellyfinConfigured: true })).toBe('plex');
		expect(resolveServerType(' Emby ', { ...none, plexConfigured: true })).toBe('emby');
		expect(resolveServerType('JELLYFIN', { ...none, plexConfigured: true })).toBe('jellyfin');
	});

	it('keeps a Plex-only install on Plex when the type was never set', () => {
		expect(resolveServerType(undefined, { ...none, plexConfigured: true })).toBe('plex');
	});

	it('prefers Jellyfin when the type is unset and several servers have credentials', () => {
		expect(
			resolveServerType(undefined, { ...none, plexConfigured: true, jellyfinConfigured: true })
		).toBe('jellyfin');
		expect(
			resolveServerType(undefined, { ...none, plexConfigured: true, embyConfigured: true })
		).toBe('jellyfin');
	});

	it('treats an unrecognized value as unset', () => {
		expect(resolveServerType('kodi', none)).toBe('jellyfin');
		expect(resolveServerType('kodi', { ...none, plexConfigured: true })).toBe('plex');
	});
});
