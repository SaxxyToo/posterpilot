<script lang="ts">
	import VoteCount from '$lib/components/VoteCount.svelte';
	import { shortTitles } from '$lib/posters/short-titles';
	import { m } from '$lib/paraglide/messages';
	import { providerLabel } from '$lib/provider-label';

	interface Image {
		mediaItemId: number;
		candidateId: number;
		provider: string;
		url: string;
		votes: number | null;
		rating: number | null;
	}
	interface Look {
		key: string;
		kind: 'titled' | 'plain' | 'creator';
		author: string | null;
		provider: string | null;
		setId: string | null;
		favourite: boolean;
		design: number;
		designs: number;
		used: number;
		images: Image[];
	}
	interface Choice extends Image {
		author: string | null;
		picked: boolean;
	}

	let {
		kind,
		label,
		looks,
		titles,
		picked,
		choices,
		busy = false,
		onUse
	}: {
		kind: 'poster' | 'background';
		/** Names the group of looks for screen readers. */
		label: string;
		looks: readonly Look[];
		titles: readonly { id: number; title: string }[];
		/** Titles that have something picked for this kind already. */
		picked: ReadonlySet<number>;
		/** Artwork by anyone for a title, to fill a gap in a look with. */
		choices?: (titleId: number) => readonly Choice[];
		busy?: boolean;
		onUse: (images: Image[]) => void;
	} = $props();

	let chosenKey = $state<string | null>(null);
	const chosen = $derived(looks.find(({ key }) => key === chosenKey) ?? looks[0]);
	/** One entry per creator; their other sets follow the first one. */
	const groups = $derived(
		looks.reduce<Look[][]>((all, look) => {
			if (look.design === 1 || !all.length) all.push([look]);
			else all[all.length - 1].push(look);
			return all;
		}, [])
	);
	const sets = $derived(groups.find((group) => group.includes(chosen)) ?? []);
	/** What fills each gap, by look and title, as candidate ids: those outlive a reload. */
	let fills = $state<Record<string, number>>({});
	let fillingId = $state<number | null>(null);
	const fillKey = (titleId: number) => `${chosen?.key}|${titleId}`;
	const own = $derived(new Map(chosen?.images.map((image) => [image.mediaItemId, image])));
	const filled = $derived(
		titles.flatMap(({ id }) => {
			const candidateId = own.has(id) ? undefined : fills[fillKey(id)];
			if (candidateId === undefined) return [];
			return choices?.(id).find((choice) => choice.candidateId === candidateId) ?? [];
		})
	);
	const images = $derived<Image[]>([...(chosen?.images ?? []), ...filled]);
	const byTitle = $derived(new Map(images.map((image) => [image.mediaItemId, image])));
	const allPicked = $derived(
		chosen?.used === chosen?.images.length && filled.every((choice) => choice.picked)
	);
	const captions = $derived(shortTitles(titles.map(({ title }) => title)));
	/** The gap being filled, unless the look on screen has no such gap. */
	const filling = $derived(titles.findIndex(({ id }) => id === fillingId && !own.has(id)));
	const fillChoices = $derived(filling < 0 ? [] : (choices?.(titles[filling].id) ?? []));

	function choose(key: string): void {
		chosenKey = key;
		fillingId = null;
	}

	function fill(choice: Choice): void {
		const key = fillKey(choice.mediaItemId);
		if (fills[key] === choice.candidateId) delete fills[key];
		else fills[key] = choice.candidateId;
	}

	const thumb = (url: string) => `/api/thumb?url=${encodeURIComponent(url)}`;
	/** Filling gaps is only its own choice when some titles have a pick and some do not. */
	const gaps = $derived(images.filter((image) => !picked.has(image.mediaItemId)));
	const offersGaps = $derived(Boolean(chosen) && gaps.length > 0 && gaps.length < images.length);

	function name(look: Look): string {
		if (look.kind === 'titled') return m.look_titled();
		if (look.kind === 'plain') return m.look_plain();
		return look.author ?? m.matching_set({ id: (look.setId ?? '').replace(/^.*-/, '') });
	}
</script>

{#if chosen}
	<!-- One row to swipe through on a phone, where sixteen of these would fill the page. -->
	<div
		class="flex gap-2 overflow-x-auto pb-2 sm:flex-wrap sm:overflow-visible sm:pb-0"
		role="group"
		aria-label={label}
	>
		{#each groups as group (group[0].key)}
			{@const look = group[0]}
			{@const current = group.includes(chosen)}
			<button
				type="button"
				class="btn {current
					? 'btn-accent'
					: 'btn-ghost'} flex-none flex-col items-start gap-0 px-3 py-1.5 text-left"
				aria-pressed={current}
				disabled={busy}
				onclick={() => choose(look.key)}
			>
				<span class="mb-1.5 flex gap-1" aria-hidden="true">
					{#each look.images.slice(0, kind === 'poster' ? 4 : 2) as image (image.candidateId)}
						<img
							src={thumb(image.url)}
							alt=""
							loading="lazy"
							class="rounded-sm bg-surface-raised object-cover {kind === 'poster'
								? 'aspect-[2/3] w-9 sm:w-11'
								: 'aspect-video w-[4.75rem] sm:w-24'}"
						/>
					{/each}
				</span>
				<span class="relative block text-sm">
					{#if look.favourite}<span aria-hidden="true">★ </span><span class="sr-only"
							>{m.shortlist_reason_favourite()}:
						</span>{/if}{name(look)}
				</span>
				<span class="block text-[11px] font-normal normal-case opacity-80">
					{look.provider ? `${providerLabel(look.provider)} · ` : ''}{m.look_covers({
						count: look.images.length,
						total: titles.length
					})}{group.length > 1 ? ` · ${m.look_set_count({ count: group.length })}` : ''}
				</span>
			</button>
		{/each}
	</div>

	{#if sets.length > 1}
		<div
			class="mt-3 flex flex-wrap items-center gap-2"
			role="group"
			aria-label={m.look_sets_label({ name: name(chosen) })}
		>
			{#each sets as set (set.key)}
				<button
					type="button"
					class="btn {set.key === chosen.key ? 'btn-accent' : 'btn-ghost'} px-3 py-1 text-xs"
					aria-pressed={set.key === chosen.key}
					disabled={busy}
					onclick={() => choose(set.key)}
				>
					{m.look_set({ number: set.design, count: set.images.length })}
				</button>
			{/each}
		</div>
	{/if}

	<ul class="mt-4 flex gap-3 overflow-x-auto pb-2">
		{#each titles as title, index (title.id)}
			{@const image = byTitle.get(title.id)}
			{@const gap = !own.has(title.id)}
			<li class="flex-none {kind === 'poster' ? 'w-24 sm:w-28' : 'w-48 sm:w-56'}">
				<div
					class="overflow-hidden rounded-control bg-surface-raised {kind === 'poster'
						? 'aspect-[2/3]'
						: 'aspect-video'}"
				>
					{#if image}
						<img src={thumb(image.url)} alt="" loading="lazy" class="h-full w-full object-cover" />
					{:else}
						<p class="p-2 text-xs text-text-muted">{m.look_missing()}</p>
					{/if}
				</div>
				<p class="mt-1 line-clamp-2 text-xs text-text-muted" title={title.title}>
					{captions[index]}
				</p>
				{#if image}<p class="text-[11px] text-text-secondary">
						<VoteCount artwork={image} />
					</p>{/if}
				{#if gap && choices?.(title.id).length}
					<button
						type="button"
						class="btn btn-ghost mt-1 w-full justify-center px-1 py-1 text-[11px]"
						disabled={busy}
						aria-expanded={fillingId === title.id}
						aria-label={m.look_fill_label({ title: title.title })}
						onclick={() => (fillingId = fillingId === title.id ? null : title.id)}
					>
						{image ? m.look_fill_change() : m.look_fill()}
					</button>
				{/if}
			</li>
		{/each}
	</ul>

	{#if fillChoices.length}
		<section
			class="mt-2 rounded-control border border-border p-3"
			aria-label={m.look_fill_title({ title: titles[filling].title })}
		>
			<p class="mb-2 text-xs text-text-secondary">
				{m.look_fill_title({ title: titles[filling].title })}
			</p>
			<ul class="flex gap-3 overflow-x-auto pb-2">
				{#each fillChoices as choice, index (choice.candidateId)}
					{@const on = fills[fillKey(choice.mediaItemId)] === choice.candidateId}
					{@const by = choice.author ?? providerLabel(choice.provider)}
					<li class="flex-none {kind === 'poster' ? 'w-20 sm:w-24' : 'w-40 sm:w-48'}">
						<button
							type="button"
							class="block w-full overflow-hidden rounded-control border-2 {on
								? 'border-accent-500'
								: 'border-transparent hover:border-border-hover'}"
							disabled={busy}
							aria-pressed={on}
							aria-label={m.look_fill_choice({
								author: by,
								number: index + 1,
								count: fillChoices.length
							})}
							onclick={() => fill(choice)}
						>
							<img
								src={thumb(choice.url)}
								alt=""
								loading="lazy"
								class="block w-full object-cover {kind === 'poster'
									? 'aspect-[2/3]'
									: 'aspect-video'}"
							/>
						</button>
						<p class="mt-1 truncate text-[11px] text-text-muted" title={by}>
							{#if on}<span aria-hidden="true">✓</span>{/if}
							{by}
						</p>
					</li>
				{/each}
			</ul>
		</section>
	{/if}

	<div class="mt-3 flex flex-wrap items-center gap-2">
		<button
			type="button"
			class="btn btn-accent"
			disabled={busy || allPicked}
			onclick={() => onUse(images)}
		>
			{allPicked
				? m.look_used()
				: kind === 'poster'
					? m.look_use_posters({ count: images.length })
					: m.look_use_backdrops({ count: images.length })}
		</button>
		{#if offersGaps}
			<button type="button" class="btn btn-ghost" disabled={busy} onclick={() => onUse(gaps)}>
				{m.look_use_gaps({ count: gaps.length })}
			</button>
		{/if}
	</div>
{/if}
