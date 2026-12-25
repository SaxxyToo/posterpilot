import { expect, it } from 'vitest';
import { packCacheBody, unpackCacheBody } from './cache-body';

it('round-trips a page in much less space', async () => {
	const page = '<div class="poster">Amélie — アニメ</div>'.repeat(500);
	const stored = await packCacheBody(page);
	expect(stored.length).toBeLessThan(page.length / 5);
	expect(await unpackCacheBody(stored)).toBe(page);
});

it('still reads bodies saved uncompressed', async () => {
	expect(await packCacheBody('{"ok":true}')).toBe('{"ok":true}');
	expect(await unpackCacheBody('<html>old</html>')).toBe('<html>old</html>');
});
