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
