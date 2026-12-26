<script lang="ts">
	import type { CollectionSource } from '$lib/collections/arrange';
	import { m } from '$lib/paraglide/messages';

	let { data } = $props();

	let search = $state('');
	const wanted = $derived(search.trim().toLowerCase());
	/** A franchise also matches by what is inside it. */
	const sections = $derived(
		[
			{ big: true, title: m.collections_big_title() },
			{ big: false, title: m.collections_series_title() }
		]
			.map(({ big, title }) => ({
				big,
				title,
				collections: data.collections.filter(
					(collection) =>
						collection.big === big &&
						[collection, ...collection.parts].some(({ name }) =>
							name.toLowerCase().includes(wanted)
						)
				)
			}))
			.filter((section) => section.collections.length > 0)
	);

	function providerName(provider: string | null): string {
		switch (provider) {
			case 'plex':
				return 'Plex';
			case 'jellyfin':
				return 'Jellyfin';
			case 'emby':
				return 'Emby';
			default:
				return provider ?? m.collections_source_server_unknown();
		}
	}

	function sourceLabel(source: CollectionSource, nativeProvider: string | null): string {
		if (source === 'franchise') return m.collections_source_franchise();
		return source === 'tmdb'
			? m.collections_source_tmdb()
			: m.collections_source_native({ provider: providerName(nativeProvider) });
	}

	function percentage(covered: number, total: number): number {
		return total === 0 ? 0 : Math.round((covered / total) * 100);
	}
</script>

<svelte:head>
	<title>{m.collections_title()} · {m.app_name()}</title>
</svelte:head>

<div class="py-2">
	<header class="mb-8 max-w-3xl">
		<p class="mb-2 text-xs font-semibold tracking-[0.18em] text-accent-300 uppercase">
			{m.collections_eyebrow()}
		</p>
		<h1 class="text-3xl font-bold tracking-tight sm:text-4xl">{m.collections_title()}</h1>
		<p class="mt-3 text-sm leading-6 text-text-secondary">{m.collections_intro()}</p>
		<a class="btn btn-ghost mt-4" href="/matching">{m.matching_title()}</a>
		{#if data.serverName}
			<p class="mt-3 text-xs text-text-muted">
				{m.collections_server_scope({ server: data.serverName })}
			</p>
		{/if}
	</header>

	{#if data.collections.length === 0}
		<section class="surface flex min-h-72 items-center justify-center px-6 py-12 text-center">
			<div class="max-w-md">
				<div
					class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-border-strong bg-background text-xl text-text-secondary"
					aria-hidden="true"
				>
					◫
				</div>
				<h2 class="text-lg font-semibold">{m.collections_empty_title()}</h2>
				<p class="mt-2 text-sm leading-6 text-text-muted">{m.collections_empty_hint()}</p>
				<a class="btn btn-ghost mt-5" href="/library">{m.collections_open_library()}</a>
			</div>
		</section>
	{:else}
		<p class="mb-4 text-sm text-text-muted" aria-live="polite">
			{m.collections_count({ count: data.collections.length })}
		</p>
		<input
			type="search"
			class="input mb-6 w-full max-w-sm"
			placeholder={m.collections_search()}
			aria-label={m.collections_search()}
			bind:value={search}
		/>
		{#each sections as section (section.big)}
			<h2 class="section-title mt-8 mb-3">{section.title}</h2>
			<div class="grid gap-5 lg:grid-cols-2">
				{#each section.collections as collection (collection.id)}
					<div class="min-w-0">
						<a
							href={`/collections/${encodeURIComponent(collection.id)}`}
							class="group surface relative block overflow-hidden transition-colors hover:border-border-hover"
							aria-label={m.collections_open_named({ name: collection.name })}
						>
							{#if collection.heroBackgroundItemId}
								<img
									src={`/api/artwork/${collection.heroBackgroundItemId}/background`}
									alt=""
									class="absolute inset-0 h-48 w-full object-cover opacity-25"
									loading="lazy"
								/>
							{/if}
							<div
								class="absolute inset-x-0 top-0 h-48 bg-gradient-to-b from-black/15 via-background/75 to-background"
							></div>

							<div
								class="relative grid grid-cols-4 gap-1.5 p-4 grid-cols-4 pb-0 sm:gap-2 sm:p-5 sm:pb-0"
							>
								{#each collection.previewMembers as member (member.id)}
									<div
										class="aspect-[2/3] overflow-hidden rounded-control border border-border-strong bg-background shadow-lg"
									>
										{#if member.hasCurrentPoster}
											<img
												src={`/api/artwork/${member.id}/poster?v=${member.artworkVersion}`}
												alt={m.collections_preview_alt({ title: member.title })}
												class="h-full w-full object-cover"
												loading="lazy"
												decoding="async"
											/>
										{:else if member.hasStagedPoster}
											<img
												src={`/api/collections/items/${member.id}/staged/poster?v=${member.selectionVersion}`}
												alt={m.collections_preview_staged_alt({ title: member.title })}
												class="h-full w-full object-cover"
												loading="lazy"
												decoding="async"
											/>
										{:else}
											<div
												class="flex h-full items-center justify-center px-2 text-center text-[10px] text-text-muted"
											>
												{m.collection_no_artwork()}
											</div>
										{/if}
									</div>
								{/each}
							</div>

							<div class="relative p-5 pt-4">
								<div class="flex flex-wrap items-start justify-between gap-3">
									<div class="min-w-0">
										<span class="badge badge-muted mb-2">
											◎ {sourceLabel(collection.source, collection.nativeProvider)}
										</span>
										<h3 class="truncate text-xl font-semibold text-text group-hover:text-white">
											{collection.name}
										</h3>
										<p class="mt-1 text-xs text-text-muted">
											{m.collections_members_summary({
												local: collection.localMemberCount,
												unavailable: collection.unavailableMemberCount
											})}
										</p>
									</div>
									<span class="text-sm font-medium text-accent-300" aria-hidden="true">→</span>
								</div>

								<div class="mt-5 grid gap-3 sm:grid-cols-2">
									<div>
										<div class="mb-1.5 flex justify-between gap-3 text-xs text-text-secondary">
											<span>{m.collection_poster()}</span>
											<span
												>{m.collections_artwork_coverage({
													covered: collection.posterArtworkCount,
													total: collection.localMemberCount
												})}</span
											>
										</div>
										<progress
											class="h-1.5 w-full accent-accent-500"
											max="100"
											value={percentage(collection.posterArtworkCount, collection.localMemberCount)}
											aria-label={m.collections_poster_coverage()}
										></progress>
									</div>
									<div>
										<div class="mb-1.5 flex justify-between gap-3 text-xs text-text-secondary">
											<span>{m.collection_background()}</span>
											<span
												>{m.collections_artwork_coverage({
													covered: collection.backgroundArtworkCount,
													total: collection.localMemberCount
												})}</span
											>
										</div>
										<progress
											class="h-1.5 w-full accent-accent-500"
											max="100"
											value={percentage(
												collection.backgroundArtworkCount,
												collection.localMemberCount
											)}
											aria-label={m.collections_background_coverage()}
										></progress>
									</div>
								</div>
								{#if collection.stagedMemberCount > 0}
									<p class="mt-4 text-xs text-emerald-300">
										✓ {m.collections_staged_summary({ count: collection.stagedMemberCount })}
									</p>
								{/if}
							</div>
						</a>
						{#if collection.parts.length}
							<ul
								class="mt-2 flex flex-wrap gap-2"
								aria-label={m.collections_parts({ name: collection.name })}
							>
								{#each collection.parts as part (part.id)}
									<li>
										<a
											class="btn btn-ghost px-2.5 py-1 text-xs"
											href={`/collections/${encodeURIComponent(part.id)}`}
										>
											{part.name} · {part.localMemberCount}
										</a>
									</li>
								{/each}
							</ul>
						{/if}
					</div>
				{/each}
			</div>
		{:else}
			<p class="surface p-6 text-sm text-text-muted">{m.collections_search_empty()}</p>
		{/each}
	{/if}
</div>
