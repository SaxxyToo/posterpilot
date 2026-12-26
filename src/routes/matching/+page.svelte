<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import FindCoversButton from '$lib/components/FindCoversButton.svelte';
	import MatchingGroupCard from '$lib/components/MatchingGroupCard.svelte';
	import { m } from '$lib/paraglide/messages';

	let { data } = $props();
	type Tab = 'big' | 'series' | 'show';
	const tabOf = (group: (typeof data.groups)[number]): Tab =>
		group.kind === 'show' ? 'show' : group.big ? 'big' : 'series';
	const inTab = (tab: Tab) => data.groups.filter((group) => tabOf(group) === tab);
	const tabs = $derived([
		{ tab: 'big' as const, label: m.matching_big({ count: inTab('big').length }) },
		{ tab: 'series' as const, label: m.matching_series({ count: inTab('series').length }) },
		{ tab: 'show' as const, label: m.matching_shows({ count: inTab('show').length }) }
	]);
	let kind = $state<Tab>('big');
	const shown = $derived(inTab(kind));
</script>

<svelte:head><title>{m.matching_title()} · {m.app_name()}</title></svelte:head>

<h1 class="text-2xl font-semibold">{m.matching_title()}</h1>
<p class="mt-2 max-w-2xl text-sm text-text-muted">{m.matching_intro()}</p>
<p class="mt-2 text-sm text-text-secondary">
	{m.matching_complete({ count: data.complete })} · {m.matching_waiting({ count: data.waiting })}
</p>

{#if data.unsearched.length}
	<div class="surface mt-4 p-4">
		<p class="mb-3 max-w-2xl text-sm text-text-secondary">
			{m.matching_unsearched({ count: data.unsearched.length })}
		</p>
		<FindCoversButton itemIds={data.unsearched} onDone={invalidateAll} />
	</div>
{/if}

<div class="mt-6 flex flex-wrap gap-2" role="group" aria-label={m.matching_title()}>
	{#each tabs as { tab, label } (tab)}
		<button
			type="button"
			class="btn {kind === tab ? 'btn-accent' : 'btn-ghost'} px-3 py-1.5 text-sm"
			aria-pressed={kind === tab}
			onclick={() => (kind = tab)}>{label}</button
		>
	{/each}
</div>

{#if shown.length}
	<p class="mt-3 text-xs text-text-muted">{m.matching_scope()}</p>
	<div class="mt-4 space-y-4">
		{#each shown as group (`${group.kind}:${group.id}`)}<MatchingGroupCard
				{group}
				onSearched={invalidateAll}
			/>{/each}
	</div>
{:else}
	<p class="surface mt-6 p-6 text-sm text-text-muted">{m.matching_empty()}</p>
{/if}
