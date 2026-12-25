import { ProviderError, providerErrorCode } from './provider-error';
import { loginToThePosterDb } from './theposterdb-auth';

/**
 * In-memory ThePosterDB session cache, keyed by credentials so a settings change picks
 * up a fresh session automatically instead of reusing a stale one. Login is a scraped
 * form POST (not a cheap API call) and ThePosterDB's own cookies live ~2h, so callers
 * share one session across discoveries instead of logging in per item. A failed login
 * is remembered too: a library-wide search with a wrong password must not submit it
 * once per title.
 */

const SESSION_TTL_MS = 90 * 60 * 1000; // refresh before the observed ~2h cookie lifetime
const FAILURE_TTL_MS = 10 * 60 * 1000;

/** `failure` is set only when credentials are configured and signing in did not work. */
export interface ThePosterDbLogin {
	cookie: string | null;
	failure: ProviderError | null;
}

let cached: (ThePosterDbLogin & { key: string; expiresAt: number }) | null = null;
let inflight: { key: string; promise: Promise<ThePosterDbLogin> } | null = null;

function sessionKey(username: string, password: string): string {
	return JSON.stringify([username, password]);
}

async function login(key: string, username: string, password: string): Promise<ThePosterDbLogin> {
	let result: ThePosterDbLogin;
	try {
		result = { cookie: await loginToThePosterDb(username, password), failure: null };
	} catch (error) {
		const failure =
			error instanceof ProviderError
				? error
				: new ProviderError(providerErrorCode(error), String(error));
		result = { cookie: null, failure };
	}
	const ttl = result.failure === null ? SESSION_TTL_MS : FAILURE_TTL_MS;
	cached = { ...result, key, expiresAt: Date.now() + ttl };
	return result;
}

/** Sign in, or reuse the last outcome, keeping the reason when it failed. */
export async function getThePosterDbLogin(
	username: string | null,
	password: string | null
): Promise<ThePosterDbLogin> {
	if (!username || !password) return { cookie: null, failure: null };
	const key = sessionKey(username, password);
	if (cached?.key === key && cached.expiresAt > Date.now()) {
		return { cookie: cached.cookie, failure: cached.failure };
	}
	if (inflight?.key === key) return inflight.promise;

	const promise = login(key, username, password).finally(() => {
		if (inflight?.promise === promise) inflight = null;
	});
	inflight = { key, promise };
	return promise;
}

/** Get a session cookie, or null when unconfigured/failed. */
export async function getThePosterDbSession(
	username: string | null,
	password: string | null
): Promise<string | null> {
	return (await getThePosterDbLogin(username, password)).cookie;
}

/** Force the next call to log in again (e.g. a request came back looking logged-out). */
export function invalidateThePosterDbSession(): void {
	if (cached?.cookie) cached = null;
}
