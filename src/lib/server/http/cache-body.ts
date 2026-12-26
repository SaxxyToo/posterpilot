import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';

const compress = promisify(gzip);
const decompress = promisify(gunzip);

/** Marks a compressed body. No web page or JSON document starts like this. */
const PREFIX = 'gzip:';
/** Below this, compressing saves nothing worth the work. */
const MIN_LENGTH = 1024;

/** Provider pages shrink to a fraction of their size, and a large library saves thousands. */
export async function packCacheBody(body: string): Promise<string> {
	if (body.length < MIN_LENGTH) return body;
	return PREFIX + (await compress(body)).toString('base64');
}

/** Reads both compressed bodies and ones saved before compression existed. */
export async function unpackCacheBody(stored: string): Promise<string> {
	if (!stored.startsWith(PREFIX)) return stored;
	return (await decompress(Buffer.from(stored.slice(PREFIX.length), 'base64'))).toString('utf8');
}

/** What the cache keeps for a server that supports ETags. */
export type SavedResponse =
	| { missing: true }
	| { missing: false; body: string; etag: string | null };

const ETAG_PREFIX = 'etag:';
const MISSING = 'missing:';

/** The ETag stays outside the compressed body, so cleanup can tell these rows apart. */
export async function packResponse(response: SavedResponse): Promise<string> {
	if (response.missing) return MISSING;
	const body = await packCacheBody(response.body);
	return response.etag ? `${ETAG_PREFIX}${JSON.stringify(response.etag)}\n${body}` : body;
}

export async function unpackResponse(stored: string): Promise<SavedResponse> {
	if (stored === MISSING) return { missing: true };
	const end = stored.indexOf('\n');
	if (!stored.startsWith(ETAG_PREFIX) || end < 0) {
		return { missing: false, body: await unpackCacheBody(stored), etag: null };
	}
	return {
		missing: false,
		body: await unpackCacheBody(stored.slice(end + 1)),
		etag: JSON.parse(stored.slice(ETAG_PREFIX.length, end)) as string
	};
}
