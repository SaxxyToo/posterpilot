import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class AuthError extends Error {}
	return {
		AuthError,
		ensureClientId: vi.fn(),
		pollPin: vi.fn(),
		saveSettings: vi.fn(),
		materialize: vi.fn(),
		logEvent: vi.fn()
	};
});

vi.mock('$lib/server/config', () => ({
	ensurePlexClientId: h.ensureClientId,
	saveSettings: h.saveSettings
}));
vi.mock('$lib/server/media-server/plex-auth', () => ({
	PlexAuthError: h.AuthError,
	pollPin: h.pollPin
}));
vi.mock('$lib/server/events', () => ({ logEvent: h.logEvent }));
vi.mock('$lib/server/server-instances', () => ({
	materializeLegacyServerInstance: h.materialize
}));

import { GET } from './+server';

beforeEach(() => {
	vi.clearAllMocks();
	h.ensureClientId.mockResolvedValue('client-id');
	h.pollPin.mockResolvedValue('plex-token');
});

describe('GET /api/plex/pin/[id]', () => {
	it('saves the token and materializes the server', async () => {
		const response = await GET({ params: { id: '42' } } as Parameters<typeof GET>[0]);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ authorized: true });
		expect(h.saveSettings).toHaveBeenCalledWith({ plexToken: 'plex-token', serverType: 'plex' });
		expect(h.materialize).toHaveBeenCalledWith();
	});
});
