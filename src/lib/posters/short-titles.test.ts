import { expect, it } from 'vitest';
import { shortTitles } from './short-titles';

it('drops the opening most titles share', () => {
	expect(
		shortTitles([
			"Harry Potter and the Philosopher's Stone",
			'Harry Potter and the Goblet of Fire',
			'Harry Potter and the Deathly Hallows: Part 1',
			'Harry Potter and the Deathly Hallows: Part 2'
		])
	).toEqual([
		"Philosopher's Stone",
		'Goblet of Fire',
		'Deathly Hallows: Part 1',
		'Deathly Hallows: Part 2'
	]);
	expect(
		shortTitles([
			'Mission: Impossible',
			'Mission: Impossible II',
			'Mission: Impossible - Fallout',
			'Mission: Impossible - Dead Reckoning'
		])
	).toEqual(['Mission: Impossible', 'Mission: Impossible II', 'Fallout', 'Dead Reckoning']);
});

it('leaves titles alone when only a few share an opening or little would be left', () => {
	const mixed = [
		'Captain America: Civil War',
		'Captain America: The Winter Soldier',
		'Captain America: The First Avenger',
		'Iron Man',
		'Thor',
		'Ant-Man',
		'Black Widow'
	];
	expect(shortTitles(mixed)).toEqual(mixed);
	const numbered = [
		'Guardians of the Galaxy',
		'Guardians of the Galaxy Vol. 2',
		'Guardians of the Galaxy Vol. 3'
	];
	expect(shortTitles(numbered)).toEqual(numbered);
});
