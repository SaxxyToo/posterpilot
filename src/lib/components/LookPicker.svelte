<script lang="ts">
	import VoteCount from '$lib/components/VoteCount.svelte';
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

	let {
		kind,
		label,
		looks,
		titles,
		picked,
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
	const byTitle = $derived(new Map(chosen?.images.map((image) => [image.mediaItemId, image])));
	/** Filling gaps is only its own choice when some titles have a pick and some do not. */
	const gaps = $derived((chosen?.images ?? []).filter((image) => !picked.has(image.mediaItemId)));
	const offersGaps = $derived(
		Boolean(chosen) && gaps.length > 0 && gaps.length < chosen.images.length
	);

	function name(look: Look): string {
		if (look.kind === 'titled') return m.look_titled();
		if (look.kind === 'plain') return m.look_plain();
		return look.author ?? m.matching_set({ id: (look.setId ?? '').replace(/^.*-/, '') });
	}
</script>

{#if chosen}
	<div class="flex flex-wrap gap-2" role="group" aria-label={label}>
		{#each groups as group (group[0].key)}
			{@const look = group[0]}
			{@const current = group.includes(chosen)}
			<button
				type="button"
				class="btn {current
					? 'btn-accent'
					: 'btn-ghost'} flex-col items-start gap-0 px-3 py-1.5 text-left"
				aria-pressed={current}
				disabled={busy}
				onclick={() => (chosenKey = look.key)}
			>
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
					onclick={() => (chosenKey = set.key)}
				>
					{m.look_set({ number: set.design, count: set.images.length })}
				</button>
			{/each}
		</div>
	{/if}

	<ul class="mt-4 flex gap-3 overflow-x-auto pb-2">
		{#each titles as title (title.id)}
			{@const image = byTitle.get(title.id)}
			<li class="flex-none {kind === 'poster' ? 'w-24 sm:w-28' : 'w-48 sm:w-56'}">
				<div
					class="overflow-hidden rounded-control bg-surface-raised {kind === 'poster'
						? 'aspect-[2/3]'
						: 'aspect-video'}"
				>
					{#if image}
						<img
							src={`/api/thumb?url=${encodeURIComponent(image.url)}`}
							alt=""
							loading="lazy"
							class="h-full w-full object-cover"
						/>
					{:else}
						<p class="p-2 text-xs text-text-muted">{m.look_missing()}</p>
					{/if}
				</div>
				<p class="mt-1 line-clamp-2 text-xs text-text-muted" title={title.title}>{title.title}</p>
				{#if image}<p class="text-[11px] text-text-secondary">
						<VoteCount artwork={image} />
					</p>{/if}
			</li>
		{/each}
	</ul>

	<div class="mt-3 flex flex-wrap items-center gap-2">
		<button
			type="button"
			class="btn btn-accent"
			disabled={busy || chosen.used === chosen.images.length}
			onclick={() => onUse(chosen.images)}
		>
			{chosen.used === chosen.images.length
				? m.look_used()
				: kind === 'poster'
					? m.look_use_posters({ count: chosen.images.length })
					: m.look_use_backdrops({ count: chosen.images.length })}
		</button>
		{#if offersGaps}
			<button type="button" class="btn btn-ghost" disabled={busy} onclick={() => onUse(gaps)}>
				{m.look_use_gaps({ count: gaps.length })}
			</button>
		{/if}
	</div>
{/if}
