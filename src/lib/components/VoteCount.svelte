<script lang="ts">
	import { m } from '$lib/paraglide/messages';
	import { providerLabel } from '$lib/provider-label';
	import type { Voted } from '$lib/posters/votes';

	let { artwork }: { artwork: Voted } = $props();
	const rated = $derived(artwork.rating !== null && artwork.rating !== undefined);
	const label = $derived(
		rated
			? m.votes_rating({
					rating: artwork.rating!.toFixed(1),
					count: artwork.votes ?? 0,
					provider: providerLabel(artwork.provider)
				})
			: m.votes_likes({ count: artwork.votes ?? 0, provider: providerLabel(artwork.provider) })
	);
</script>

{#if artwork.votes}
	<span
		class="relative inline-flex items-center gap-1 whitespace-nowrap tabular-nums"
		title={label}
	>
		<span aria-hidden="true"
			>{rated ? `★ ${artwork.rating!.toFixed(1)} (${artwork.votes})` : `♥ ${artwork.votes}`}</span
		>
		<span class="sr-only">{label}</span>
	</span>
{/if}
