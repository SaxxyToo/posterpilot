import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { saveSettings } from '$lib/server/config';
import { loginByName, MediaServerLoginError } from '$lib/server/media-server/jellyfin';
import { logEvent } from '$lib/server/events';
import { materializeLegacyServerInstance } from '$lib/server/server-instances';

/**
 * Log in to Jellyfin with a username + password, exchanging them for an access
 * token that is stored (encrypted) as the server's credential — so the user never
 * has to hunt for an API key. The password is used only for this request and is
 * never persisted.
 */
export const POST: RequestHandler = async ({ request }) => {
	const body = (await request.json().catch(() => ({}))) as {
		baseUrl?: string;
		username?: string;
		password?: string;
	};
	const baseUrl = (body.baseUrl ?? '').trim();
	const username = (body.username ?? '').trim();
	const password = body.password ?? '';
	if (!baseUrl || !username) {
		return json({ error: 'A server URL and username are required.' }, { status: 400 });
	}
	try {
		const result = await loginByName(baseUrl, username, password);
		await saveSettings({ jellyfinUrl: baseUrl, jellyfinApiKey: result.accessToken });
		await materializeLegacyServerInstance();
		await logEvent('info', 'settings', 'Logged in to Jellyfin', { user: result.userName });
		return json({ ok: true, userName: result.userName });
	} catch (e) {
		// 401 for rejected credentials, 502 for upstream/network failures. Only the
		// curated login-error text is safe to surface; anything unexpected stays generic.
		if (e instanceof MediaServerLoginError) {
			return json({ error: e.message }, { status: e.status });
		}
		return json({ error: 'Login failed unexpectedly. Check the server logs.' }, { status: 502 });
	}
};
