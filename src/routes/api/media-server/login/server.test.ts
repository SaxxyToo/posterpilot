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
vi.mock('$lib/server/media-server/jellyfin', () => ({
	MediaServerLoginError: h.LoginError,
	loginByName: h.login
}));
vi.mock('$lib/server/events', () => ({ logEvent: h.logEvent }));
vi.mock('$lib/server/server-instances', () => ({
	materializeLegacyServerInstance: h.materialize
}));

import { POST } from './+server';

function request() {
	return new Request('http://localhost/api/media-server/login', {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({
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
	it('saves the login and materializes the server', async () => {
		const response = await POST({ request: request() } as Parameters<typeof POST>[0]);

		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true, userName: 'Admin' });
		expect(h.saveSettings).toHaveBeenCalledWith({
			jellyfinUrl: 'http://media.invalid',
			jellyfinApiKey: 'access-token'
		});
		expect(h.materialize).toHaveBeenCalledWith();
	});
});
