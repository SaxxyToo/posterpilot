<script lang="ts">
	import VoteCount from '$lib/components/VoteCount.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { ShortlistReason } from '$lib/posters/shortlist';
	import { providerLabel } from '$lib/provider-label';
	import { shortlistReasonText } from '$lib/shortlist-reason';

	interface Entry {
		id: number;
		/** Address of the picture to show, already proxied. */
		src: string;
		author: string | null;
		provider: string;
		reason: ShortlistReason;
		picked: boolean;
		votes?: number | null;
		rating?: number | null;
		/** The same creator's other posters. */
		others?: readonly {
			id: number;
			src: string;
			picked: boolean;
			votes?: number | null;
			rating?: number | null;
		}[];
	}

	let {
		entries,
		kind = 'poster',
		small = false,
		disabled = false,
		onPick
	}: {
		entries: readonly Entry[];
		kind?: 'poster' | 'background';
		/** For pages that show many titles. */
		small?: boolean;
		disabled?: boolean;
		onPick: (id: number) => void;
	} = $props();

	// Unset until toggled, so a creator whose other poster is picked starts open.
	let opened = $state<Record<number, boolean>>({});
	const isOpen = (entry: Entry) =>
		opened[entry.id] ?? (entry.others?.some((other) => other.picked) || false);
	const width = $derived(
		kind === 'poster'
			? small
				? 'w-24 sm:w-28'
				: 'w-28 sm:w-36'
			: small
				? 'w-40 sm:w-48'
				: 'w-52 sm:w-60'
	);
</script>

<ul class="flex gap-3 overflow-x-auto p-1">
	{#each entries as entry (entry.id)}
		{@const reason = shortlistReasonText(entry.reason)}
		{@const author = entry.author ?? providerLabel(entry.provider)}
		<li class="flex-none {width}">
			<button
				type="button"
				{disabled}
				aria-pressed={entry.picked}
				aria-label={kind === 'poster'
					? m.shortlist_pick({ author, reason })
					: m.shortlist_pick_background({ author, reason })}
				onclick={() => onPick(entry.id)}
				class="block w-full overflow-hidden rounded-surface border-2 transition-colors disabled:opacity-60 {entry.picked
					? 'border-accent-500'
					: 'border-transparent hover:border-border-hover'}"
			>
				<img
					src={entry.src}
					alt=""
					loading="lazy"
					class="block w-full object-cover {kind === 'poster' ? 'aspect-[2/3]' : 'aspect-video'}"
				/>
			</button>
			<p class="mt-1 truncate text-xs font-medium text-text-strong" title={author}>
				{#if entry.picked}<span aria-hidden="true">✓</span>{/if}
				{author}
			</p>
			{#if entry.author || entry.votes}
				<p class="flex flex-wrap gap-x-2 text-[11px] text-text-muted">
					{#if entry.author}<span>{providerLabel(entry.provider)}</span>{/if}
					<VoteCount artwork={entry} />
				</p>
			{/if}
			<p class="mt-0.5 text-[11px] text-text-secondary">{reason}</p>
			{#if entry.others?.length}
				<button
					type="button"
					class="btn btn-ghost mt-1 w-full justify-center px-1 py-1 text-[11px]"
					aria-expanded={isOpen(entry)}
					aria-label={isOpen(entry)
						? m.shortlist_less_label({ author })
						: m.shortlist_more_label({ count: entry.others.length, author })}
					onclick={() => (opened[entry.id] = !isOpen(entry))}
				>
					{isOpen(entry) ? m.shortlist_less() : m.shortlist_more({ count: entry.others.length })}
				</button>
			{/if}
		</li>
		{#if entry.others && isOpen(entry)}
			{#each entry.others as other, index (other.id)}
				<li class="flex-none {width}">
					<button
						type="button"
						{disabled}
						aria-pressed={other.picked}
						aria-label={m.shortlist_pick_other({
							author,
							number: index + 1,
							count: entry.others.length
						})}
						onclick={() => onPick(other.id)}
						class="block w-full overflow-hidden rounded-surface border-2 transition-colors disabled:opacity-60 {other.picked
							? 'border-accent-500'
							: 'border-transparent hover:border-border-hover'}"
					>
						<img
							src={other.src}
							alt=""
							loading="lazy"
							class="block aspect-[2/3] w-full object-cover"
						/>
					</button>
					<p class="mt-1 truncate text-xs text-text-muted" title={author}>
						{#if other.picked}<span aria-hidden="true">✓</span>{/if}
						{author}
					</p>
				</li>
			{/each}
		{/if}
	{/each}
</ul>
