import { expect, it } from 'vitest';
import { readBuildInfo } from './build-info';

it('reads the image stamp and ignores a missing or malformed one', () => {
	expect(
		readBuildInfo({
			BUILD_DATE: '2026-12-27T18:30:00Z',
			BUILD_REVISION: 'dd9a7018b5b466881ec1a13b0b6d4c64683c0c50'
		})
	).toEqual({ date: '2026-12-27T18:30:00.000Z', revision: 'dd9a701' });
	expect(readBuildInfo({ BUILD_DATE: '', BUILD_REVISION: '' })).toEqual({
		date: null,
		revision: null
	});
	expect(readBuildInfo({ BUILD_DATE: 'soon', BUILD_REVISION: '<b>' })).toEqual({
		date: null,
		revision: null
	});
});
