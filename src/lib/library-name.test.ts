import { expect, it } from 'vitest';
import { libraryName } from './library-name';

it('names a library and never shows its key', () => {
	const libraries = [
		{ key: 'f137', title: 'Movies' },
		{ key: 'b2', title: ' ' }
	];
	expect(libraryName(libraries, 'f137', 'Library')).toBe('Movies');
	expect(libraryName(libraries, 'b2', 'Library')).toBe('Library');
	expect(libraryName(libraries, 'gone', 'Library')).toBe('Library');
});
