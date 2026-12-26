/**
 * Caching for servers that answer with an ETag. Once a saved answer expires, or on a
 * forced refresh, the server is asked whether it changed instead of for all of it again.
 * A "does not exist" answer is saved too, so it is not asked for again until it expires.
 * Storage and network are injected so this stays `$env`-free.
 */

import { packResponse, unpackResponse, type SavedResponse } from './cache-body';
import { HttpStatusError } from './status-error';

const DAY_MS = 86_400_000;

export type ConditionalResponse =
	| { notModified: true }
	| { notModified: false; body: string; etag: string | null };

export interface RevalidatedRequest {
	/** Shown in the error for a remembered "does not exist" answer. */
	target: string;
	ttlDays: number;
	forceRefresh: boolean;
	read(): Promise<{ body: string; ageMs: number } | null>;
	write(body: string): Promise<void>;
	/** Sends `etag` as If-None-Match when there is one. */
	request(etag: string | null): Promise<ConditionalResponse>;
}

function isMissing(error: unknown): error is HttpStatusError {
	return error instanceof HttpStatusError && [404, 410].includes(error.status);
}

export async function readThroughRevalidated(options: RevalidatedRequest): Promise<string> {
	const row = await options.read();
	const saved: SavedResponse | null = row ? await unpackResponse(row.body) : null;
	if (row && saved && !options.forceRefresh && row.ageMs <= options.ttlDays * DAY_MS) {
		if (saved.missing) throw new HttpStatusError(`HTTP 404 for ${options.target}`, 404);
		return saved.body;
	}

	const known = saved && !saved.missing && saved.etag ? saved : null;
	let current: { body: string; etag: string | null };
	try {
		const response = await options.request(known?.etag ?? null);
		if (!response.notModified) current = response;
		else if (known) current = known;
		else throw new Error(`Unexpected 304 for ${options.target}`);
	} catch (error) {
		if (isMissing(error)) await options.write(await packResponse({ missing: true }));
		throw error;
	}
	// Saved again even when unchanged, which restarts its lifetime.
	await options.write(
		await packResponse({ missing: false, body: current.body, etag: current.etag })
	);
	return current.body;
}
