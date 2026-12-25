import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
	class LoginError extends Error {
		constructor(
			message: string,
			readonly status: number
		) {
			super(message);
		}
	}
	return {
		LoginError,
		login: vi.fn(),
		saveSettings: vi.fn(),
		materialize: vi.fn(),
		logEvent: vi.fn()
	};
});

vi.mock('$lib/server/config', () => ({ saveSettings: h.saveSettings }));
vi.mock('$lib/server/media-server/emby', () => ({
	MediaServerLoginError: h.LoginError,
	loginByName: h.login
}));
vi.mock('$lib/server/events', () => ({ logEvent: h.logEvent }));
vi.mock('$lib/server/server-instances', () => ({
	materializeLegacyServerInstance: h.materialize
}));

import { POST } from './+server';

function request(flavor: 'jellyfin' | 'emby' = 'jellyfin') {
	return new Request('http://localhost/api/media-server/login', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
			flavor,
			baseUrl: 'http://media.invalid',
			username: 'admin',
			password: 'secret'
		})
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	h.login.mockResolvedValue({ accessToken: 'access-token', userName: 'Admin' });
});

describe('POST /api/media-server/login', () => {
	it.each([
		[
			'jellyfin',
			{
				serverType: 'jellyfin',
				jellyfinUrl: 'http://media.invalid',
				jellyfinApiKey: 'access-token'
			}
		],
		['emby', { serverType: 'emby', embyUrl: 'http://media.invalid', embyApiKey: 'access-token' }]
	] as const)('saves the %s settings and materializes the server', async (flavor, settings) => {
		const response = await POST({ request: request(flavor) } as Parameters<typeof POST>[0]);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true, userName: 'Admin' });
		expect(h.saveSettings).toHaveBeenCalledWith(settings);
		expect(h.materialize).toHaveBeenCalledWith();
	});
});
