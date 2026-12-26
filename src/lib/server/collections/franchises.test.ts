import { expect, it } from 'vitest';
import { groupFranchises, type FranchiseTitle } from './franchises';

let nextId = 1;
const title = (name: string, studios: string[], more: Partial<FranchiseTitle> = {}) => ({
	id: nextId++,
	title: name,
	type: 'movie' as const,
	studios,
	genres: [],
	collection: null,
	...more
});
const animated = { genres: ['Animation', 'Family'] };

it('groups by studio and by name, and leaves other work by the same studio out', () => {
	const titles = [
		title('Iron Man', ['Paramount', 'Marvel Studios']),
		title('X-Men', ['20th Century Fox', 'Marvel Entertainment']),
		title('Mulan', ['Walt Disney Feature Animation'], animated),
		title('Moana', ['Walt Disney Animation Studios'], animated),
		title('Tron', ['Walt Disney Productions']),
		title('Coco', ['Walt Disney Pictures', 'Pixar'], animated),
		title('Up', ['Pixar'], animated),
		title('Rogue One: A Star Wars Story', ['Lucasfilm Ltd.']),
		title('The Empire Strikes Back', ['Lucasfilm Ltd.'], { collection: 'Star Wars Collection' }),
		title('Willow', ['Lucasfilm Ltd.']),
		title('Ponyo', ['Studio Ghibli'], animated)
	];
	const names = new Map(titles.map(({ id, title: name }) => [id, name]));
	expect(
		groupFranchises(titles).map(({ name, itemIds }) => [name, itemIds.map((id) => names.get(id))])
	).toEqual([
		['Marvel', ['Iron Man', 'X-Men']],
		['Star Wars', ['Rogue One: A Star Wars Story', 'The Empire Strikes Back']],
		['Disney Classics', ['Mulan', 'Moana']],
		['Pixar', ['Coco', 'Up']]
	]);
});

it('takes in the rest of a series that is mostly there', () => {
	const inSeries = { collection: 'Venom Collection' };
	const titles = [
		title('Venom', ['Marvel Entertainment'], inSeries),
		title('Venom: The Last Dance', ['Columbia Pictures'], inSeries)
	];
	expect(groupFranchises(titles)[0].itemIds).toHaveLength(2);
});
