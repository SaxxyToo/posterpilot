<script lang="ts">
	import type { CollectionSource } from '$lib/collections/arrange';
	import { SvelteSet } from 'svelte/reactivity';
	import { invalidateAll } from '$app/navigation';
	import CollectionApplyPanel from '$lib/components/CollectionApplyPanel.svelte';
	import CollectionHistoryPanel from '$lib/components/CollectionHistoryPanel.svelte';
	import FindCoversButton from '$lib/components/FindCoversButton.svelte';
	import LookPicker from '$lib/components/LookPicker.svelte';
	import NativeCollectionArtworkPanel from '$lib/components/NativeCollectionArtworkPanel.svelte';
	import PosterShortlist from '$lib/components/PosterShortlist.svelte';
	import TitledBackdropsSwitch from '$lib/components/TitledBackdropsSwitch.svelte';
	import { m } from '$lib/paraglide/messages';
	import type { CollectionLocalMember } from '$lib/server/collections/queries';

	let { data } = $props();

	type Kind = 'poster' | 'background';
	const members = $derived(data.collection.localMembers);
	const memberIds = $derived(members.map((member) => member.id));
	const heroMember = $derived(
		members.find((member) => member.background.current.available) ?? members[0]
	);
	const selectionRevision = $derived(
		members
			.map(
				(member) =>
					`${member.id}:${member.poster.staged.version}:${member.background.staged.version}`
			)
			.join('|')
	);
	/** Titles here with picks that are not applied yet. */
	const waiting = $derived(memberIds.filter((id) => data.stagedIds.includes(id)));
	const pickedFor = (kind: Kind) =>
		new Set(memberIds.filter((id) => data.picker.titles[id]?.[kind].pickedUrl));
	const pickedPosters = $derived(pickedFor('poster'));
	const pickedBackdrops = $derived(pickedFor('background'));

	/** What could fill a gap: everything suggested for the title, then everyone else's. */
	function choicesFor(id: number, kind: Kind) {
		const suggested = (data.picker.titles[id]?.[kind].options ?? []).flatMap((option) => [
			option,
			...option.others.map((other) => ({ ...other, author: option.author }))
		]);
		const known = new Set(suggested.map(({ candidateId }) => candidateId));
		const rest = kind === 'poster' ? (data.picker.fillers[id] ?? []) : [];
		return [...suggested, ...rest.filter(({ candidateId }) => !known.has(candidateId))];
	}

	/** Titles whose choices are showing. Closed ones do not load any. */
	const openTitles = new SvelteSet<number>();
	function toggleTitle(id: number) {
		if (!openTitles.delete(id)) openTitles.add(id);
	}

	let busy = $state(false);
	let discoverBusy = $state(false);
	let actionMessage = $state('');
	let actionFailed = $state(false);

	function sourceLabel(source: CollectionSource): string {
		if (source === 'franchise') return m.collections_source_franchise();
		return source === 'tmdb'
			? m.collections_source_tmdb()
			: m.collections_source_native({ provider: 'Jellyfin' });
	}

	const thumb = (url: string) => `/api/thumb?url=${encodeURIComponent(url)}`;
	const currentArtworkUrl = (member: CollectionLocalMember, kind: Kind) =>
		`/api/artwork/${member.id}/${kind}?v=${member.artworkVersion}`;

	function say(message: string, failed = false) {
		actionMessage = message;
		actionFailed = failed;
	}

	async function change(method: 'POST' | 'DELETE', body: unknown, done: string): Promise<void> {
		if (busy) return;
		busy = true;
		say('');
		try {
			const response = await fetch(
				`/api/collections/${encodeURIComponent(data.collection.id)}/picks`,
				{
					method,
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify(body)
				}
			);
			// 409: a search replaced the artwork on screen. Show what there is now.
			if (!response.ok && response.status !== 409) throw new Error('failed');
			await invalidateAll();
			if (response.ok) say(done);
			else say(m.collection_picks_changed(), true);
		} catch {
			say(m.collection_picks_failed(), true);
		} finally {
			busy = false;
		}
	}

	function useLook(kind: Kind, images: { mediaItemId: number; candidateId: number }[]) {
		void change(
			'POST',
			{ picks: images.map(({ mediaItemId, candidateId }) => ({ mediaItemId, candidateId, kind })) },
			m.collection_picked({ count: images.length })
		);
	}

	function pickForTitle(member: CollectionLocalMember, kind: Kind, candidateId: number) {
		const option = data.picker.titles[member.id][kind].options
			.flatMap((entry) => [entry, ...entry.others])
			.find((entry) => entry.candidateId === candidateId);
		// Clicking a pick again takes it back, as on the title's own page.
		if (option?.picked) return clearForTitle(member, kind);
		void change(
			'POST',
			{ picks: [{ mediaItemId: member.id, kind, candidateId }] },
			m.collection_picked_title({ title: member.title })
		);
	}

	function clearForTitle(member: CollectionLocalMember, kind: Kind) {
		void change(
			'DELETE',
			{ mediaItemId: member.id, kind },
			m.collection_unpicked_title({ title: member.title })
		);
	}

	async function searchAgain() {
		if (busy || discoverBusy) return;
		discoverBusy = true;
		say(m.collection_discover_running());
		try {
			const response = await fetch(
				`/api/collections/${encodeURIComponent(data.collection.id)}/discover`,
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					// No provider scope: every enabled provider is searched.
					body: JSON.stringify({ forceRefresh: true })
				}
			);
			if (!response.ok) throw new Error('failed');
			const result = (await response.json()) as { total: number; succeeded: number };
			await invalidateAll();
			say(
				m.collection_discover_done({ succeeded: result.succeeded, total: result.total }),
				result.total > 0 && result.succeeded === 0
			);
		} catch {
			say(m.collection_discover_failed(), true);
		} finally {
			discoverBusy = false;
		}
	}
</script>

<svelte:head>
	<title>{data.collection.name} · {m.collections_title()} · {m.app_name()}</title>
</svelte:head>

<div class="pb-24">
	<a class="btn btn-ghost mb-4" href="/collections">← {m.collections_back()}</a>

	<header class="surface relative overflow-hidden px-5 py-5 sm:px-8 sm:py-7">
		{#if heroMember?.background.current.available}
			<img
				src={currentArtworkUrl(heroMember, 'background')}
				alt=""
				class="absolute inset-0 h-full w-full object-cover opacity-35"
			/>
		{/if}
		<div
			class="absolute inset-0 bg-gradient-to-r from-background via-background/85 to-background/30"
		></div>
		<div
			class="absolute inset-0 bg-gradient-to-t from-background via-transparent to-transparent"
		></div>
		<div class="relative max-w-3xl">
			<span class="badge badge-muted">◎ {sourceLabel(data.collection.source)}</span>
			<h1 class="mt-2 text-2xl font-bold tracking-tight sm:text-4xl">{data.collection.name}</h1>
			<p class="mt-2 text-sm text-text-secondary">
				{m.collections_members_summary({
					local: members.length,
					unavailable: data.collection.unavailableMembers.length
				})}
			</p>
			<p class="mt-2 max-w-2xl text-sm text-text-secondary">{m.collection_intro()}</p>
		</div>
	</header>

	<div class="mt-4">
		{#if data.picker.unsearched.length}
			<p class="mb-2 text-sm text-text-secondary">
				{m.matching_group_unsearched({
					count: data.picker.unsearched.length,
					total: members.length
				})}
			</p>
			<FindCoversButton itemIds={data.picker.unsearched} onDone={invalidateAll} />
		{:else if data.collection.source === 'franchise'}
			<!-- As a job: a whole studio takes far longer than one request should. -->
			<FindCoversButton itemIds={memberIds} onDone={invalidateAll} />
		{:else}
			<button
				type="button"
				class="btn btn-ghost"
				disabled={discoverBusy || busy}
				onclick={searchAgain}
			>
				<span aria-hidden="true" class="inline-block {discoverBusy ? 'animate-spin' : ''}">⟳</span>
				{m.collection_discover_refresh()}
			</button>
		{/if}
	</div>

	<p
		class="mt-3 min-h-5 text-sm {actionFailed ? 'text-red-300' : 'text-emerald-300'}"
		role="status"
		aria-live="polite"
	>
		{actionMessage}
	</p>

	<section class="surface mt-3 p-4 sm:p-5" aria-labelledby="poster-looks-title">
		<h2 id="poster-looks-title" class="section-title mb-1">{m.look_posters_title()}</h2>
		<p class="mb-4 max-w-2xl text-xs text-text-muted">
			{m.matching_now({ matching: data.picker.matching, total: members.length })}
			· {m.look_posters_hint()}
		</p>
		{#if data.picker.posterLooks.length}
			<LookPicker
				kind="poster"
				label={m.look_posters_title()}
				looks={data.picker.posterLooks}
				titles={members}
				picked={pickedPosters}
				choices={(id) => choicesFor(id, 'poster')}
				{busy}
				onUse={(images) => useLook('poster', images)}
			/>
		{:else}
			<p class="text-sm text-text-muted">{m.look_posters_none()}</p>
		{/if}
	</section>

	<section class="surface mt-4 p-4 sm:p-5" aria-labelledby="backdrop-looks-title">
		<div class="mb-1 flex flex-wrap items-center gap-3">
			<h2 id="backdrop-looks-title" class="section-title mb-0">{m.look_backdrops_title()}</h2>
			<TitledBackdropsSwitch
				checked={data.preferTitledBackdrops}
				locked={data.titledBackdropsLocked}
				disabled={busy}
				onSaved={invalidateAll}
				onError={() => say(m.settings_save_failed(), true)}
			/>
		</div>
		<p class="mb-4 max-w-2xl text-xs text-text-muted">{m.look_backdrops_hint()}</p>
		{#if data.picker.backdropLooks.length}
			<!-- Starts over on the first look when the switch changes which one that is. -->
			{#key data.preferTitledBackdrops}
				<LookPicker
					kind="background"
					label={m.look_backdrops_title()}
					looks={data.picker.backdropLooks}
					titles={members}
					picked={pickedBackdrops}
					choices={(id) => choicesFor(id, 'background')}
					{busy}
					onUse={(images) => useLook('background', images)}
				/>
			{/key}
		{:else}
			<p class="text-sm text-text-muted">{m.look_backdrops_none()}</p>
		{/if}
	</section>

	<section class="mt-8" aria-labelledby="titles-title">
		<h2 id="titles-title" class="section-title mb-1">{m.collection_titles()}</h2>
		<p class="mb-4 max-w-2xl text-xs text-text-muted">{m.collection_titles_hint()}</p>
		{#if members.length === 0}
			<p class="surface p-8 text-center text-sm text-text-muted">
				{m.collection_no_local_members()}
			</p>
		{/if}
		<div class="space-y-2">
			{#each members as member (member.id)}
				{@const choices = data.picker.titles[member.id]}
				{@const isWaiting = waiting.includes(member.id)}
				{@const isOpen = openTitles.has(member.id)}
				<article class="surface" aria-labelledby={`title-${member.id}`}>
					<div class="flex items-center gap-3 p-2 pr-3">
						<h3 class="min-w-0 flex-1">
							<button
								type="button"
								class="flex w-full items-center gap-3 rounded-control text-left"
								aria-expanded={isOpen}
								aria-label={m.collection_choose_title({ title: member.title })}
								onclick={() => toggleTitle(member.id)}
							>
								{#each [{ kind: 'poster' as const, artwork: member.poster, shape: 'h-15 w-10' }, { kind: 'background' as const, artwork: member.background, shape: 'hidden h-15 w-27 sm:block' }] as slot (slot.kind)}
									{@const picked = isWaiting ? choices?.[slot.kind].pickedUrl : null}
									{@const src = picked
										? thumb(picked)
										: slot.artwork.current.available
											? currentArtworkUrl(member, slot.kind)
											: null}
									<span
										class="{slot.shape} flex-none overflow-hidden rounded-control border bg-background {picked
											? 'border-accent-500'
											: 'border-border'}"
									>
										{#if src}
											<img {src} alt="" loading="lazy" class="h-full w-full object-cover" />
										{/if}
									</span>
								{/each}
								<span class="min-w-0 flex-1">
									<span id={`title-${member.id}`} class="block font-semibold">
										{member.title}
										{#if member.year}<span class="font-normal text-text-muted">({member.year})</span
											>{/if}
									</span>
									{#if isWaiting}
										<span class="badge badge-info mt-1">{m.collection_waiting_badge()}</span>
									{/if}
								</span>
								<span
									aria-hidden="true"
									class="text-text-muted transition-transform motion-reduce:transition-none {isOpen
										? 'rotate-180'
										: ''}">▾</span
								>
							</button>
						</h3>
						<a
							class="btn btn-ghost px-2 py-1 text-xs"
							href={`/item/${member.id}`}
							aria-label={m.collection_open_title_label({ title: member.title })}
							>{m.collection_open_title()}</a
						>
					</div>
					{#if isOpen}
						<div class="border-t border-border p-4">
							<div class="grid gap-5 xl:grid-cols-2">
								{#each [{ kind: 'poster' as const, label: m.collection_poster(), artwork: member.poster }, { kind: 'background' as const, label: m.collection_background(), artwork: member.background }] as slot (slot.kind)}
									{@const choice = choices?.[slot.kind]}
									{@const listed = choice?.options.some(
										(option) => option.picked || option.others.some((other) => other.picked)
									)}
									<section
										class="min-w-0"
										aria-label={m.collection_member_slot({ title: member.title, slot: slot.label })}
									>
										<div class="flex gap-3">
											{#each [{ label: m.collection_current(), src: slot.artwork.current.available ? currentArtworkUrl(member, slot.kind) : null }, ...(choice?.pickedUrl && !listed ? [{ label: m.collection_picked_label(), src: thumb(choice.pickedUrl) }] : [])] as image (image.label)}
												<figure
													class="flex-none p-1 {slot.kind === 'poster'
														? 'w-20 sm:w-28'
														: 'w-28 sm:w-48'}"
												>
													<div
														class="overflow-hidden rounded-control border border-border bg-background {slot.kind ===
														'poster'
															? 'aspect-[2/3]'
															: 'aspect-video'}"
													>
														{#if image.src}
															<img
																src={image.src}
																alt={`${slot.label}: ${image.label}`}
																loading="lazy"
																class="h-full w-full object-cover"
															/>
														{:else}
															<span
																class="flex h-full items-center justify-center p-2 text-center text-[11px] text-text-muted"
																>{m.collection_no_artwork()}</span
															>
														{/if}
													</div>
													<figcaption class="mt-1 text-xs text-text-secondary">
														{slot.label} · {image.label}
													</figcaption>
												</figure>
											{/each}
											<div class="min-w-0 flex-1 border-l border-border pl-3">
												{#if choice?.options.length}
													<PosterShortlist
														small
														kind={slot.kind}
														entries={choice.options.map((option) => ({
															id: option.candidateId,
															src: thumb(option.url),
															author: option.author,
															provider: option.provider,
															reason: option.reason,
															picked: option.picked,
															votes: option.votes,
															rating: option.rating,
															others: option.others.map((other) => ({
																id: other.candidateId,
																src: thumb(other.url),
																picked: other.picked,
																votes: other.votes,
																rating: other.rating
															}))
														}))}
														disabled={busy}
														onPick={(id) => pickForTitle(member, slot.kind, id)}
													/>
												{:else}
													<p class="p-2 text-xs text-text-muted">{m.collection_no_options()}</p>
												{/if}
											</div>
										</div>
										{#if choice?.pickedUrl}
											<button
												type="button"
												class="btn btn-ghost mt-2 px-2 py-1 text-xs"
												disabled={busy}
												aria-label={m.collection_unpick_label({
													title: member.title,
													slot: slot.label
												})}
												onclick={() => clearForTitle(member, slot.kind)}
												>{m.collection_unpick()}</button
											>
										{/if}
									</section>
								{/each}
							</div>
						</div>
					{/if}
				</article>
			{/each}
		</div>
	</section>

	<div class="mt-8 space-y-6">
		<NativeCollectionArtworkPanel
			collectionId={data.collection.id}
			locale={data.locale}
			titleLanguage={data.preferTitledBackdrops ? data.titleLanguage : null}
		/>
		<CollectionHistoryPanel
			collectionId={data.collection.id}
			groups={data.history}
			locale={data.locale}
			onChanged={() => invalidateAll()}
		/>
	</div>

	{#if data.collection.unavailableMembers.length > 0}
		<section class="mt-10" aria-labelledby="unavailable-members-title">
			<h2 id="unavailable-members-title" class="text-xl font-semibold">
				{m.collection_unavailable_members()}
			</h2>
			<p class="mt-2 max-w-3xl text-sm leading-6 text-text-muted">
				{m.collection_unavailable_hint()}
			</p>
			<ul class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
				{#each data.collection.unavailableMembers as member (member.id)}
					<li class="surface flex items-start justify-between gap-3 p-4">
						<div class="min-w-0">
							<p class="truncate text-sm font-medium">
								{member.title ?? m.collection_unknown_member()}
							</p>
							<p class="mt-1 text-xs text-text-muted">{member.year ?? '—'}</p>
						</div>
						<span class="badge badge-warn">! {m.collection_member_unavailable()}</span>
					</li>
				{/each}
			</ul>
		</section>
	{/if}
</div>

{#key data.collection.id}
	<CollectionApplyPanel
		collectionId={data.collection.id}
		members={members.map((member) => ({ id: member.id, title: member.title }))}
		stagedCount={waiting.length}
		{selectionRevision}
		onChanged={() => invalidateAll()}
	/>
{/key}
