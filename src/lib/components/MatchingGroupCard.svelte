<script lang="ts">
	import { applyStoredPicks, postJson } from '$lib/apply-stored';
	import FindCoversButton from '$lib/components/FindCoversButton.svelte';
	import JobProgress from '$lib/components/JobProgress.svelte';
	import { providerLabel } from '$lib/provider-label';
	import { shortTitles } from '$lib/posters/short-titles';
	import { m } from '$lib/paraglide/messages';

	interface Option {
		key: string;
		author: string | null;
		setId: string;
		provider: string;
		favourite: boolean;
		design: number;
		designs: number;
		covers: number;
		posters: { key: string; title: string; season: number | null; url: string | null }[];
	}
	let {
		group,
		onChanged
	}: {
		/** Artwork was found or applied. */
		onChanged: () => unknown;
		group: {
			kind: 'franchise' | 'show';
			id: string;
			name: string;
			matching: number;
			total: number;
			/** Titles that need a search for artwork. */
			unsearched: number[];
			options: Option[];
		};
	} = $props();

	let chosenKey = $state<string | null>(null);
	/** Undefined while no creator found so far covers enough of it. */
	const chosen = $derived<Option | undefined>(
		group.options.find(({ key }) => key === chosenKey) ?? group.options[0]
	);
	let busy = $state(false);
	let jobId = $state<number | null>(null);
	let error = $state<string | null>(null);

	/** Titles picked but not applied yet, so trying again goes straight to applying. */
	let picked = $state<number[] | null>(null);

	async function use(): Promise<void> {
		if (busy || !chosen) return;
		busy = true;
		error = null;
		try {
			picked ??= (
				(await postJson('/api/matching', {
					kind: group.kind,
					id: group.id,
					creator: chosen.key
				})) as { itemIds: number[] }
			).itemIds;
			jobId = await applyStoredPicks(picked, 'waiting');
			if (!jobId) error = m.matching_already_applied();
		} catch {
			error = picked ? m.matching_not_applied() : m.matching_failed();
		} finally {
			busy = false;
		}
	}

	function creator({ author, setId }: Option): string {
		return author ?? m.matching_set({ id: setId.replace(/^.*-/, '') });
	}

	const captions = $derived(shortTitles((chosen?.posters ?? []).map(({ title }) => title)));

	/** The creator, and which of their sets when they have several. */
	function look(option: Option): string {
		return option.designs > 1
			? `${creator(option)} · ${m.matching_set_number({ number: option.design })}`
			: creator(option);
	}

	function label(poster: Option['posters'][number], index?: number): string {
		if (group.kind === 'franchise') return index === undefined ? poster.title : captions[index];
		return poster.season === null
			? m.matching_show_cover()
			: m.matching_season({ season: poster.season });
	}
</script>

<section class="surface p-4" aria-label={group.name}>
	<div class="flex flex-wrap items-start justify-between gap-3">
		<div>
			<h2 class="font-semibold">
				<a
					class="hover:text-accent-200"
					href={group.kind === 'show'
						? `/item/${group.id}?returnTo=/matching`
						: `/collections/${encodeURIComponent(group.id)}`}>{group.name}</a
				>
			</h2>
			<p class="mt-0.5 text-xs text-text-muted">
				{m.matching_now({ matching: group.matching, total: group.total })} ·
				<a
					class="underline hover:text-text-strong"
					href={group.kind === 'show'
						? `/item/${group.id}?returnTo=/matching`
						: `/collections/${encodeURIComponent(group.id)}`}
					aria-label={m.matching_backdrops_label({ name: group.name })}>{m.matching_backdrops()}</a
				>
			</p>
		</div>
		{#if chosen}
			<div class="flex max-w-full flex-wrap items-center gap-2">
				{#if group.options.length > 1}
					<select
						class="input max-w-full py-1.5 text-sm"
						aria-label={m.matching_creator({ name: group.name })}
						disabled={busy || picked !== null}
						value={chosen.key}
						onchange={(event) => (chosenKey = event.currentTarget.value)}
					>
						{#each group.options as option (option.key)}
							<option value={option.key}>
								{option.favourite ? '★ ' : ''}{look(option)} · {providerLabel(option.provider)} · {option.covers}/{group.total}
							</option>
						{/each}
					</select>
				{:else}
					<span class="text-sm text-text-secondary">
						{chosen.favourite ? '★ ' : ''}{look(chosen)} · {providerLabel(chosen.provider)} · {chosen.covers}/{group.total}
					</span>
				{/if}
				<button
					type="button"
					class="btn btn-accent px-3 py-1.5 text-sm"
					disabled={busy || jobId !== null}
					aria-label={m.matching_use_label({ creator: look(chosen), name: group.name })}
					onclick={use}>{m.matching_use()}</button
				>
			</div>
		{/if}
	</div>
	{#if chosen}
		<ul class="mt-3 flex gap-3 overflow-x-auto pb-2">
			{#each chosen.posters as poster, index (poster.key)}
				<li class="w-24 flex-none">
					<div class="aspect-[2/3] overflow-hidden rounded-control bg-surface-raised">
						{#if poster.url}
							<img
								src={`/api/thumb?url=${encodeURIComponent(poster.url)}`}
								alt=""
								loading="lazy"
								class="h-full w-full object-cover"
							/>
						{:else}
							<p class="p-2 text-xs text-text-muted">{m.matching_missing()}</p>
						{/if}
					</div>
					<p class="mt-1 line-clamp-2 text-xs text-text-muted" title={label(poster)}>
						{label(poster, index)}
					</p>
				</li>
			{/each}
		</ul>
	{/if}
	{#if group.unsearched.length}
		<div class="mt-3">
			<p class="mb-2 text-xs text-text-muted">
				{m.matching_group_unsearched({ count: group.unsearched.length, total: group.total })}
			</p>
			<FindCoversButton itemIds={group.unsearched} onDone={onChanged} />
		</div>
	{/if}
	{#if error}<p class="mt-2 text-sm text-red-300" role="alert">{error}</p>{/if}
	{#if jobId}<div class="mt-3"><JobProgress {jobId} onDone={() => onChanged()} /></div>{/if}
</section>
