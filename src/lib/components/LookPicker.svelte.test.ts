import { expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LookPicker from './LookPicker.svelte';

const image = (mediaItemId: number, candidateId: number, votes: number | null = null) => ({
	mediaItemId,
	candidateId,
	provider: 'tmdb',
	url: 'https://image.test/x.jpg',
	votes,
	rating: votes === null ? null : 7.25
});
const look = {
	author: null,
	provider: null,
	setId: null,
	favourite: false,
	design: 1,
	designs: 1,
	used: 0
};
const props = {
	kind: 'background' as const,
	label: 'Backdrops',
	looks: [
		{ ...look, key: 'titled', kind: 'titled' as const, images: [image(1, 11, 14), image(2, 21)] },
		{ ...look, key: 'by:ana', kind: 'creator' as const, author: 'Ana', images: [image(1, 12)] }
	],
	titles: [
		{ id: 1, title: 'First' },
		{ id: 2, title: 'Second' }
	],
	picked: new Set([1])
};

it('uses the look on screen, or only fills the titles without a pick', async () => {
	const onUse = vi.fn();
	const screen = await render(LookPicker, { ...props, onUse });
	await screen.getByRole('button', { name: /Pick these 2 backdrops/ }).click();
	expect(onUse).toHaveBeenLastCalledWith(props.looks[0].images);
	await screen.getByRole('button', { name: /Only the 1 without/ }).click();
	expect(onUse).toHaveBeenLastCalledWith([props.looks[0].images[1]]);
});

it('switches looks, says which titles one lacks, and reads votes out', async () => {
	const screen = await render(LookPicker, { ...props, onUse: vi.fn() });
	await expect
		.element(screen.getByText(/Rated 7\.\d out of 10 by 14 people on TMDB/))
		.toBeInTheDocument();
	await screen.getByRole('button', { name: /Ana/ }).click();
	await expect
		.element(screen.getByRole('button', { name: /Ana/ }))
		.toHaveAttribute('aria-pressed', 'true');
	await expect.element(screen.getByText('Nothing in this look')).toBeVisible();
});

it('keeps a creator to one button, with their sets underneath', async () => {
	const onUse = vi.fn();
	const ana = { ...look, kind: 'creator' as const, author: 'Ana', designs: 2 };
	const looks = [
		{ ...ana, key: 'by:ana', images: [image(1, 11), image(2, 21)] },
		{ ...ana, key: 'by:ana#mediux:2', design: 2, images: [image(1, 12), image(2, 22)] }
	];
	const screen = await render(LookPicker, { ...props, looks, onUse });
	expect(screen.getByRole('button', { name: /Ana/ }).elements()).toHaveLength(1);
	await screen.getByRole('button', { name: /Set 2/ }).click();
	await screen.getByRole('button', { name: /Pick these 2 backdrops/ }).click();
	expect(onUse).toHaveBeenLastCalledWith(looks[1].images);
});

it('fills a gap in a look with artwork by someone else', async () => {
	const onUse = vi.fn();
	const other = { ...image(2, 29), author: 'Bo', picked: false };
	const screen = await render(LookPicker, {
		...props,
		looks: [props.looks[1]],
		choices: (id: number) => (id === 2 ? [other] : []),
		onUse
	});
	await screen.getByRole('button', { name: 'Choose artwork for Second' }).click();
	await screen.getByRole('button', { name: /by Bo/ }).click();
	await screen.getByRole('button', { name: /Pick these 2 backdrops/ }).click();
	expect(onUse).toHaveBeenLastCalledWith([props.looks[1].images[0], other]);
});
