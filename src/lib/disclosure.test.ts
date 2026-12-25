import { describe, expect, it } from 'vitest';
import { disclosureState, nextDisclosureLimit } from './disclosure';

describe('disclosure state', () => {
	it('reveals stable batches and reports the exact remainder', () => {
		expect(disclosureState(30, 65, 30)).toEqual({
			shown: 30,
			remaining: 35,
			next: 30
		});
		expect(nextDisclosureLimit(30, 65, 30)).toBe(60);
		expect(disclosureState(60, 65, 30)).toEqual({ shown: 60, remaining: 5, next: 5 });
		expect(nextDisclosureLimit(60, 65, 30)).toBe(65);
	});

	it('keeps disclosure bounded and clamps malformed counts', () => {
		expect(disclosureState(40, 41, 40)).toEqual({
			shown: 40,
			remaining: 1,
			next: 1
		});
		expect(disclosureState(100, 3, 40)).toEqual({ shown: 3, remaining: 0, next: 0 });
		expect(disclosureState(-1, Number.NaN, 0)).toEqual({ shown: 0, remaining: 0, next: 0 });
	});
});
