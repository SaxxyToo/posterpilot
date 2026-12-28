<script lang="ts">
	import { goto, invalidateAll, replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { tick } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import { m } from '$lib/paraglide/messages';
	import FindCoversButton from '$lib/components/FindCoversButton.svelte';
	import PosterShortlist from '$lib/components/PosterShortlist.svelte';
	import ManualTmdbMatch from '$lib/components/ManualTmdbMatch.svelte';
	import {
		COVERAGE_FILTER_VALUES,
		serializeCoverageFilter,
		type CoverageFilterValue
	} from '$lib/coverage-filter';

	import { libraryName } from '$lib/library-name';
	import { REVIEW_QUEUE_STATES } from '$lib/review-filter';
	import { isEditableReviewTarget, queueShortcutForKey } from '$lib/review-shortcuts';

	let { data } = $props();
	type Entry = (typeof data.items)[number];

	/** The decision just made in the queue, which has already moved on from that title. */
	let lastPick = $state<{
		itemId: number;
		title: string;
		href: string;
		/** What to put back, or null when nothing was picked. */
		previous: Record<string, string | number | null> | null;
	} | null>(null);
	const queueCount = $derived(
		REVIEW_QUEUE_STATES.reduce((sum, state) => sum + data.counts[state], 0)
	);
	const libraryLabel = (key: string) => libraryName(data.libraryNames, key, m.review_library());
	// svelte-ignore state_referenced_locally
	let query = $state(data.filter.q ?? '');
	// svelte-ignore state_referenced_locally
	let syncedQuery = $state(data.filter.q ?? '');
	let savingView = $state(false);
	let viewName = $state('');
	let viewError = $state(false);
	const actionBusy = new SvelteSet<number>();
	let liveMessage = $state('');
	let actionFailed = $state(false);

	const stateOrder = [
		'new',
		'unresolved',
		'no_candidates',
		'suggestion_ready',
		'staged',
		'partial_failure',
		'externally_changed',
		'ignored',
		'completed'
	] as const;

	function stateLabel(state: string): string {
		switch (state) {
			case 'new':
				return m.review_state_new();
			case 'unresolved':
				return m.review_state_unresolved();
			case 'no_candidates':
				return m.review_state_no_candidates();
			case 'suggestion_ready':
				return m.review_state_suggestion_ready();
			case 'staged':
				return m.review_state_staged();
			case 'partial_failure':
				return m.review_state_partial_failure();
			case 'externally_changed':
				return m.review_state_externally_changed();
			case 'ignored':
				return m.review_state_ignored();
			default:
				return m.review_state_completed();
		}
	}

	// Each coverage option says what it means on its own; nothing about the control
	// is carried by colour or by the order of the options. The wording is the
	// catalog's: no option claims a title has no artwork, because a poster someone
	// set by hand on the server is artwork PosterPilot simply did not put there.
	const coverageFilterLabels: Record<CoverageFilterValue, () => string> = {
		applied_on_this_server: m.coverage_status_applied_server,
		needs_artwork: m.coverage_filter_needs_artwork,
		unknown: m.coverage_status_unknown
	};

	function stateClass(state: string): string {
		if (state === 'partial_failure') return 'badge badge-error';
		if (state === 'externally_changed' || state === 'unresolved') return 'badge badge-warn';
		if (state === 'completed') return 'badge badge-changed';
		return 'badge badge-info';
	}

	function failedDestinationLabel(destination: string | null): string {
		if (destination === 'server') return m.item_history_server();
		if (destination === 'kometa') return 'Kometa';
		return m.review_unknown_target();
	}

	function failedSlotLabel(kind: string | null): string {
		if (kind === 'poster') return m.item_poster();
		if (kind === 'background') return m.item_backdrop();
		if (kind === 'title_card') return m.item_title_card();
		return m.review_unknown_slot();
	}

	function failedSlotSummary(slot: (typeof data.items)[number]['failedSlots'][number]): string {
		const destination = failedDestinationLabel(slot.destination);
		const kind = failedSlotLabel(slot.kind);
		if (slot.season == null) return m.review_failed_slot_root({ destination, kind });
		if (slot.episode == null) {
			return m.review_failed_slot_season({ destination, kind, season: slot.season });
		}
		return m.review_failed_slot_episode({
			destination,
			kind,
			season: slot.season,
			episode: slot.episode
		});
	}

	function urlWith(key: string, value: string | undefined) {
		const url = new URL(page.url);
		if (value) url.searchParams.set(key, value);
		else url.searchParams.delete(key);
		if (key === 'state') url.searchParams.delete('attention');
		// Without a state the queue opens; clearing "needs attention" means everything.
		if (key === 'attention' && !value) url.searchParams.set('state', 'all');
		if (key !== 'offset') url.searchParams.delete('offset');
		if (key !== 'focus') url.searchParams.delete('focus');
		if (key !== 'view') url.searchParams.delete('view');
		return `${url.pathname}${url.search}`;
	}

	async function setFilter(key: string, value: string | undefined = undefined) {
		await goto(urlWith(key, value), { keepFocus: true });
	}

	async function changeServer(id: string) {
		const params = new URLSearchParams({ server: id });
		await goto(`/review?${params}`);
	}

	async function openView(id: string) {
		if (!id) {
			await goto(`/review?server=${encodeURIComponent(data.filter.serverInstanceId)}`);
			return;
		}
		await goto(
			`/review?server=${encodeURIComponent(data.filter.serverInstanceId)}&view=${encodeURIComponent(id)}`
		);
	}

	function savedDefinition() {
		return {
			serverId: data.filter.serverInstanceId,
			name: viewName,
			librarySectionKey: data.filter.librarySectionKey ?? null,
			filters: {
				state: data.filter.state,
				type: data.filter.type,
				availability: data.filter.availability,
				q: data.filter.q,
				changedSince: data.filter.changedSince
					? new Date(data.filter.changedSince).toISOString()
					: undefined,
				// Saved with the rest: a view that dropped it would reopen showing a
				// different set of titles than the one the user chose to save.
				coverage: data.coverage
			},
			sort: { by: data.filter.sort }
		};
	}

	async function createView() {
		if (!viewName.trim()) return;
		viewError = false;
		const response = await fetch('/api/review/views', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(savedDefinition())
		});
		if (!response.ok) {
			viewError = true;
			return;
		}
		const body = (await response.json()) as { view: { id: string } };
		savingView = false;
		viewName = '';
		await invalidateAll();
		await openView(body.view.id);
	}

	async function updateView() {
		if (!data.activeView) return;
		viewError = false;
		const definition = savedDefinition();
		definition.name = data.activeView.name;
		const response = await fetch(`/api/review/views/${encodeURIComponent(data.activeView.id)}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(definition)
		});
		if (!response.ok) viewError = true;
		else {
			liveMessage = m.review_view_updated();
			await invalidateAll();
		}
	}

	async function deleteView() {
		if (!data.activeView) return;
		const response = await fetch(
			`/api/review/views/${encodeURIComponent(data.activeView.id)}?serverId=${encodeURIComponent(data.filter.serverInstanceId)}`,
			{ method: 'DELETE' }
		);
		if (!response.ok) {
			viewError = true;
			return;
		}
		await invalidateAll();
		await openView('');
	}

	async function performAction(itemId: number, action: string) {
		if (actionBusy.has(itemId)) return false;
		lastPick = null;
		actionBusy.add(itemId);
		actionFailed = false;
		try {
			const response = await fetch(`/api/review/items/${itemId}`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ serverId: data.filter.serverInstanceId, action })
			});
			if (!response.ok) throw new Error('review_action_failed');
			liveMessage = m.review_action_done();
			await invalidateAll();
			return true;
		} catch {
			liveMessage = m.review_action_failed();
			actionFailed = true;
			return false;
		} finally {
			actionBusy.delete(itemId);
		}
	}

	async function stageSuggestion(entry: Entry) {
		const poster = entry.suggestion.poster;
		const background = entry.suggestion.background;
		if (!poster && !background) return;
		await stageArtwork(entry, {
			...(poster ? { posterUrl: poster.url, posterCandidateId: poster.id } : {}),
			...(background ? { backgroundUrl: background.url, backgroundCandidateId: background.id } : {})
		});
	}

	const canKeep = (state: string) => state === 'suggestion_ready' || state === 'externally_changed';

	/** The queue swaps the title in place, so take the keyboard and the screen along. */
	async function showCard() {
		await tick();
		const card = document.getElementById(`review-item-${data.items[0]?.item.id}`);
		if (!card) return;
		card.focus({ preventScroll: true });
		if (card.getBoundingClientRect().top < 0) card.scrollIntoView({ block: 'start' });
	}

	/** Go to the next title when a decision did not take this one out of the queue. */
	async function advanceQueue(itemId: number) {
		if (data.items[0]?.item.id === itemId && data.filter.offset + 1 < data.total) {
			await setFilter('offset', String(data.filter.offset + 1));
		}
		await showCard();
	}

	async function saveSelection(itemId: number, selection: Record<string, unknown>) {
		const response = await fetch(`/api/items/${itemId}/select`, {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(selection)
		});
		if (!response.ok) throw new Error('stage_failed');
	}

	async function stageArtwork(entry: Entry, selection: Record<string, string | number>) {
		const { item } = entry;
		const itemId = item.id;
		if (actionBusy.has(itemId)) return;
		const href = itemHref(itemId);
		const previous = {
			...('posterUrl' in selection
				? { posterUrl: item.selectedPosterUrl, posterCandidateId: item.selectedPosterCandidateId }
				: {}),
			...('backgroundUrl' in selection
				? {
						backgroundUrl: item.selectedBackgroundUrl,
						backgroundCandidateId: item.selectedBackgroundCandidateId
					}
				: {})
		};
		actionBusy.add(itemId);
		try {
			await saveSelection(itemId, selection);
			actionBusy.delete(itemId);
			if ((await performAction(itemId, 'staged')) && data.queue) {
				lastPick = { itemId, title: item.title, href, previous };
				liveMessage = m.review_picked({ title: item.title });
				await advanceQueue(itemId);
			}
		} catch {
			liveMessage = m.review_action_failed();
			actionFailed = true;
		} finally {
			actionBusy.delete(itemId);
		}
	}

	async function takeBack() {
		const pick = lastPick;
		if (!pick?.previous || actionBusy.has(pick.itemId)) return;
		actionBusy.add(pick.itemId);
		actionFailed = false;
		try {
			await saveSelection(pick.itemId, pick.previous);
			lastPick = null;
			liveMessage = m.review_undone({ title: pick.title });
			// Both: the server shows the focused title while it is in the queue, and the
			// position takes over once it is picked again.
			const url = new URL(urlWith('offset', String(data.filter.offset)), page.url);
			url.searchParams.set('focus', String(pick.itemId));
			await invalidateAll();
			await goto(url);
			await showCard();
		} catch {
			liveMessage = m.review_action_failed();
			actionFailed = true;
		} finally {
			actionBusy.delete(pick.itemId);
		}
	}

	/** Done with this title as it is: no pick, and it stops being asked about. */
	async function keepCurrent({ item }: Entry) {
		const href = itemHref(item.id);
		const action = item.state === 'externally_changed' ? 'accepted_current' : 'reviewed';
		if (!(await performAction(item.id, action))) return;
		lastPick = { itemId: item.id, title: item.title, href, previous: null };
		liveMessage = m.review_kept({ title: item.title });
		await advanceQueue(item.id);
	}

	async function move(step: 1 | -1) {
		const offset = data.filter.offset + step;
		if (offset < 0 || offset >= data.total) return;
		lastPick = null;
		liveMessage = '';
		await setFilter('offset', String(offset));
		await showCard();
	}

	function onQueueKey(event: KeyboardEvent) {
		const entry = data.items[0];
		if (!data.queue || !entry || actionBusy.size || event.defaultPrevented) return;
		if (isEditableReviewTarget(event.target as HTMLElement | null)) return;
		const shortcut = queueShortcutForKey(event);
		if (!shortcut) return;
		if (shortcut === 'next') void move(1);
		else if (shortcut === 'previous') void move(-1);
		else if (shortcut === 'keep') {
			if (canKeep(entry.item.state)) void keepCurrent(entry);
		} else if (data.showSuggestions && entry.shortlist[shortcut.pick]) {
			void pickShortlisted(entry, entry.shortlist[shortcut.pick].id);
		}
	}

	async function pickShortlisted(entry: Entry, id: number) {
		const poster = entry.shortlist
			.flatMap((candidate) => [candidate, ...candidate.others])
			.find((candidate) => candidate.id === id);
		if (!poster || actionBusy.has(entry.item.id)) return;
		await stageArtwork(entry, { posterUrl: poster.url, posterCandidateId: poster.id });
	}

	function proxied(url: string | null): string | null {
		return url ? `/api/thumb?url=${encodeURIComponent(url)}` : null;
	}

	/** Pictures worth comparing for a title; slots with nothing in them are left out. */
	function picturesOf({ item, suggestion, shortlist }: Entry) {
		const suggested = (pick: Entry['suggestion']['background']) =>
			data.showSuggestions && pick ? proxied(pick.previewUrl ?? pick.url) : null;
		const title = item.title;
		return [
			{
				kind: 'poster',
				label: m.review_current(),
				alt: m.review_current_poster_alt({ title }),
				src: item.hasCurrentPoster
					? `/api/artwork/${item.id}/poster?v=${item.currentPosterFingerprint ?? item.artworkVersion}`
					: null
			},
			{
				kind: 'poster',
				label: m.review_suggested(),
				alt: m.review_suggested_poster_alt({ title }),
				// The suggestions below already lead with it.
				src: shortlist.length ? null : suggested(suggestion.poster)
			},
			{
				kind: 'poster',
				label: m.review_staged(),
				alt: m.review_staged_poster_alt({ title }),
				src: item.posterWaiting ? proxied(item.selectedPosterPreviewUrl) : null
			},
			{
				kind: 'background',
				label: m.review_current(),
				alt: '',
				src: item.hasCurrentBackground
					? `/api/artwork/${item.id}/background?v=${item.currentBackgroundFingerprint ?? item.artworkVersion}`
					: null
			},
			{
				kind: 'background',
				label: m.review_suggested(),
				alt: '',
				src: suggested(suggestion.background)
			},
			{
				kind: 'background',
				label: m.review_staged(),
				alt: '',
				src: item.backgroundWaiting ? proxied(item.selectedBackgroundPreviewUrl) : null
			}
		].filter((picture) => picture.src);
	}

	function itemHref(id: number): string {
		const returnUrl = new URL(page.url);
		returnUrl.searchParams.set('focus', String(id));
		const params = new URLSearchParams({
			returnTo: `${returnUrl.pathname}${returnUrl.search}`
		});
		if (data.reviewContextId) params.set('reviewContext', data.reviewContextId);
		return `/item/${id}?${params.toString()}`;
	}

	$effect(() => {
		const next = data.filter.q ?? '';
		if (next === syncedQuery) return;
		syncedQuery = next;
		query = next;
	});

	// Returning from item detail restores both the server-side page offset and the
	// exact card that opened it. The card is focusable only for this restoration.
	// The `focus` param is consumed on first use (removed via replaceState) so the
	// invalidateAll() every action triggers doesn't yank focus back to this card.
	$effect(() => {
		const focusedId = Number(page.url.searchParams.get('focus'));
		void data.items;
		if (data.queue || !Number.isSafeInteger(focusedId) || focusedId <= 0) return;
		requestAnimationFrame(() => {
			const url = new URL(window.location.href);
			url.searchParams.delete('focus');
			replaceState(url, page.state);
			const card = document.getElementById(`review-item-${focusedId}`);
			if (!card) return;
			card.focus({ preventScroll: true });
			card.scrollIntoView({ block: 'center', behavior: 'auto' });
		});
	});
</script>

<svelte:window onkeydown={onQueueKey} />
<svelte:head><title>{m.review_title()} · PosterPilot</title></svelte:head>

<div class="flex flex-wrap items-end justify-between gap-3">
	<div>
		<h1 class="text-2xl font-semibold tracking-tight">{m.review_title()}</h1>
		<p class="mt-1 text-sm text-text-muted">
			{#if data.queue && data.total}
				{m.review_queue_position({ position: data.filter.offset + 1, total: data.total })}
			{:else}
				{m.review_summary({ count: data.total })}
			{/if}
		</p>
	</div>
	<div class="flex-wrap gap-2 {data.queue ? 'hidden sm:flex' : 'flex'}">
		<select
			aria-label={m.review_saved_views()}
			class="input"
			value={data.activeView?.id ?? ''}
			onchange={(event) => openView(event.currentTarget.value)}
		>
			<option value="">{m.review_view_custom()}</option>
			{#each data.views as view (view.id)}
				<option value={view.id}>{view.name}</option>
			{/each}
		</select>
		{#if data.activeView}
			<button class="btn btn-ghost" type="button" onclick={updateView}
				>{m.review_view_update()}</button
			>
			<button class="btn btn-ghost" type="button" onclick={deleteView}
				>{m.review_view_delete()}</button
			>
		{:else}
			<button
				class="btn btn-ghost"
				type="button"
				aria-expanded={savingView}
				aria-controls="review-save-view"
				onclick={() => (savingView = !savingView)}
			>
				{m.review_view_save()}
			</button>
		{/if}
	</div>
</div>

<div class="flex flex-wrap items-center gap-3 text-sm {lastPick || actionFailed ? 'mt-3' : ''}">
	<p
		class={actionFailed ? 'text-red-300' : lastPick ? 'text-emerald-300' : 'sr-only'}
		aria-live="polite"
		aria-atomic="true"
	>
		{liveMessage}
	</p>
	{#if lastPick}
		{#if lastPick.previous}
			<button type="button" class="btn btn-ghost px-2 py-1 text-xs" onclick={takeBack}
				>{m.review_undo_pick()}</button
			>
		{/if}
		<a class="btn btn-ghost px-2 py-1 text-xs" href={lastPick.href}>{m.review_open_item()}</a>
	{/if}
</div>

{#if savingView}
	<div id="review-save-view" class="surface mt-4 flex flex-wrap items-end gap-2 p-3">
		<label class="min-w-56 flex-1 text-xs text-text-muted">
			{m.review_view_name()}
			<input class="input mt-1 w-full" maxlength="60" bind:value={viewName} />
		</label>
		<button class="btn btn-accent" type="button" disabled={!viewName.trim()} onclick={createView}>
			{m.review_view_save_action()}
		</button>
		<button class="btn btn-ghost" type="button" onclick={() => (savingView = false)}>
			{m.review_cancel()}
		</button>
	</div>
{/if}
{#if viewError}<p class="mt-3 text-sm text-red-300" role="alert">{m.review_view_error()}</p>{/if}

<section class="surface mt-2 space-y-3 p-3" aria-label={m.review_filters()}>
	<div class="flex gap-2 overflow-x-auto whitespace-nowrap *:shrink-0 sm:flex-wrap">
		<button
			type="button"
			class="chip {data.queue ? 'chip-active' : ''}"
			aria-pressed={data.queue}
			onclick={() =>
				goto(`/review?server=${encodeURIComponent(data.filter.serverInstanceId)}`, {
					keepFocus: true
				})}
		>
			{m.review_queue()} · {queueCount}
		</button>
		{#if data.filter.attention}
			<button
				type="button"
				class="chip chip-active"
				aria-pressed="true"
				onclick={() => setFilter('attention')}
			>
				{m.review_attention()} · {data.total}
			</button>
		{/if}
		{#each stateOrder as state (state)}
			<button
				type="button"
				class="chip {data.filter.state === state ? 'chip-active' : ''}"
				aria-pressed={data.filter.state === state}
				onclick={() => setFilter('state', state)}
			>
				{stateLabel(state)} · {data.counts[state]}
			</button>
		{/each}
		<button
			type="button"
			class="chip {data.queue || data.filter.state || data.filter.attention ? '' : 'chip-active'}"
			aria-pressed={!data.queue && !data.filter.state && !data.filter.attention}
			onclick={() => setFilter('state', 'all')}
		>
			{m.review_state_all()} · {Object.values(data.counts).reduce((sum, count) => sum + count, 0)}
		</button>
	</div>

	<details open={!data.queue || Boolean(data.filter.q || data.filter.librarySectionKey)}>
		<summary class="w-fit cursor-pointer text-xs text-text-muted hover:text-text-strong"
			>{m.review_filters()}</summary
		>

		<div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
			<label class="text-xs text-text-muted">
				{m.review_server()}
				<select
					class="input mt-1 w-full"
					value={data.filter.serverInstanceId}
					onchange={(event) => changeServer(event.currentTarget.value)}
				>
					{#each data.scopes.servers as server (server.id)}
						<option value={server.id}>{server.name}</option>
					{/each}
				</select>
			</label>
			<label class="text-xs text-text-muted">
				{m.review_library()}
				<select
					class="input mt-1 w-full"
					value={data.filter.librarySectionKey ?? ''}
					onchange={(event) => setFilter('library', event.currentTarget.value)}
				>
					<option value="">{m.review_all_libraries()}</option>
					{#each data.scopes.libraries.filter((library) => library.serverInstanceId === data.filter.serverInstanceId) as library (`${library.sectionKey}:${library.type}`)}
						<option value={library.sectionKey}
							>{libraryLabel(library.sectionKey)} · {library.type === 'movie'
								? m.manual_match_type_movie()
								: m.manual_match_type_show()}</option
						>
					{/each}
				</select>
			</label>
			<label class="text-xs text-text-muted">
				{m.review_media_type()}
				<select
					class="input mt-1 w-full"
					value={data.filter.type ?? ''}
					onchange={(event) => setFilter('type', event.currentTarget.value)}
				>
					<option value="">{m.review_type_all()}</option>
					<option value="movie">{m.manual_match_type_movie()}</option>
					<option value="show">{m.manual_match_type_show()}</option>
				</select>
			</label>
			<label class="text-xs text-text-muted">
				{m.review_availability()}
				<select
					class="input mt-1 w-full"
					value={data.filter.availability ?? ''}
					onchange={(event) => setFilter('availability', event.currentTarget.value)}
				>
					<option value="">{m.review_availability_all()}</option>
					<option value="candidates">{m.review_availability_candidates()}</option>
					<option value="mediux">{m.review_availability_mediux()}</option>
					<option value="none">{m.review_availability_none()}</option>
				</select>
			</label>
			<label class="text-xs text-text-muted">
				{m.coverage_filter_label()}
				<!--
				Coverage sits with the availability filters, not with the state chips
				above: state is where the user is in their workflow, coverage is what
				actually reached a server, and filtering by one must
				never quietly filter by the other.
			-->
				<select
					class="input mt-1 w-full"
					value={data.coverage ?? ''}
					onchange={(event) =>
						setFilter('coverage', serializeCoverageFilter(event.currentTarget.value))}
				>
					<option value="">{m.coverage_filter_all()}</option>
					{#each COVERAGE_FILTER_VALUES as value (value)}
						<option {value}>{coverageFilterLabels[value]()}</option>
					{/each}
				</select>
			</label>
			<label class="text-xs text-text-muted">
				{m.review_sort()}
				<select
					class="input mt-1 w-full"
					value={data.filter.sort}
					onchange={(event) => setFilter('sort', event.currentTarget.value)}
				>
					<option value="priority">{m.review_sort_priority()}</option>
					<option value="updated">{m.review_sort_updated()}</option>
					<option value="title">{m.review_sort_title()}</option>
					<option value="year">{m.review_sort_year()}</option>
				</select>
			</label>
			<!-- Seven controls in a six-column grid: search takes the second row's slack
		     rather than leaving a lone narrow field beside five empty cells. -->
			<form
				class="text-xs text-text-muted lg:col-span-2"
				onsubmit={(event) => {
					event.preventDefault();
					void setFilter('q', query.trim());
				}}
			>
				<label for="review-search">{m.review_search()}</label>
				<div class="mt-1 flex gap-1">
					<input id="review-search" class="input min-w-0 flex-1" bind:value={query} />
					<button class="btn btn-subtle" type="submit">{m.review_search_action()}</button>
				</div>
			</form>
		</div>
	</details>
</section>

{#if data.items.length === 0}
	<!--
		Announced as a status because every filter here navigates client-side: the
		list is simply replaced by this panel, with no page load a screen reader
		would otherwise report.
	-->
	<div role="status" class="surface mt-5 p-8 text-center">
		{#if data.coverage}
			<!-- The generic hint sends people to sync or discovery, which is the wrong
			     advice when the inbox is full and only this filter is empty. -->
			<p class="text-sm text-text-secondary">{m.coverage_empty_filtered()}</p>
			<div class="mt-4 flex flex-wrap items-center justify-center gap-2">
				<button
					type="button"
					class="btn btn-ghost min-h-11 px-3"
					onclick={() => setFilter('coverage')}
				>
					{m.coverage_filter_all()}
				</button>
				{#if data.filter.q}
					<!-- The search may be the real reason nothing matched; clearing only
					     the coverage param would blame the wrong filter. -->
					<button type="button" class="btn btn-ghost min-h-11 px-3" onclick={() => setFilter('q')}>
						{m.review_clear_search()}
					</button>
				{/if}
			</div>
		{:else if data.queue}
			<p class="text-sm text-text-secondary">{m.review_queue_done()}</p>
			<p class="mt-1 text-xs text-text-muted">{m.review_queue_done_hint()}</p>
			{#if data.counts.staged}
				<a class="btn btn-accent mt-4" href="/staged">{m.item_stage_open()}</a>
			{/if}
		{:else}
			<p class="text-sm text-text-secondary">{m.review_empty()}</p>
			<p class="mt-1 text-xs text-text-faint">{m.review_empty_hint()}</p>
		{/if}
	</div>
{:else}
	<div class="mt-3 space-y-4">
		{#each data.items as entry (entry.item.id)}
			<article
				id={`review-item-${entry.item.id}`}
				tabindex="-1"
				aria-labelledby={`review-item-title-${entry.item.id}`}
				aria-busy={actionBusy.has(entry.item.id)}
				class="surface scroll-mt-20 overflow-hidden p-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-400"
			>
				<div class="flex items-start justify-between gap-3">
					<div class="min-w-0">
						<div class="flex flex-wrap items-center gap-2">
							<h2 id={`review-item-title-${entry.item.id}`} class="text-lg font-semibold">
								{entry.item.title}
							</h2>
							<span class={stateClass(entry.item.state)}>{stateLabel(entry.item.state)}</span>
						</div>
						<p class="mt-1 text-xs text-text-muted">
							{entry.item.year ?? m.manual_match_year_unknown()} · {entry.item.type === 'movie'
								? m.manual_match_type_movie()
								: m.manual_match_type_show()} · {libraryLabel(entry.item.sectionKey)}
						</p>
					</div>
					<a class="btn btn-ghost px-2 py-1 flex-none text-xs" href={itemHref(entry.item.id)}
						>{m.review_open_item()}</a
					>
				</div>

				<div class="mt-3 flex items-end gap-3 overflow-x-auto *:shrink-0">
					{#each picturesOf(entry) as picture (`${picture.kind}:${picture.label}`)}
						<figure>
							<img
								src={picture.src}
								alt={picture.alt}
								class="h-20 rounded-control sm:h-28 border border-border bg-background object-cover {picture.kind ===
								'poster'
									? 'aspect-[2/3]'
									: 'aspect-video'}"
							/>
							<figcaption class="mt-1 text-xs text-text-muted">
								{picture.kind === 'poster' ? m.item_poster() : m.item_backdrop()} · {picture.label}
							</figcaption>
						</figure>
					{/each}
				</div>

				{#if data.showSuggestions && entry.shortlist.length}
					<div class="mt-4">
						<h3 class="mb-2 text-xs font-semibold tracking-wide text-text-muted uppercase">
							{m.shortlist_title()}
						</h3>
						<PosterShortlist
							entries={entry.shortlist.map((candidate) => ({
								id: candidate.id,
								src: `/api/thumb?url=${encodeURIComponent(candidate.previewUrl ?? candidate.url)}`,
								author: candidate.setAuthor,
								provider: candidate.provider,
								reason: candidate.reason,
								picked: candidate.id === entry.item.selectedPosterCandidateId,
								votes: candidate.votes,
								rating: candidate.rating,
								others: candidate.others.map((other) => ({
									id: other.id,
									src: `/api/thumb?url=${encodeURIComponent(other.previewUrl ?? other.url)}`,
									picked: other.id === entry.item.selectedPosterCandidateId,
									votes: other.votes,
									rating: other.rating
								}))
							}))}
							disabled={actionBusy.has(entry.item.id)}
							onPick={(id) => void pickShortlisted(entry, id)}
						/>
					</div>
				{/if}

				{#if entry.failedSlots.length}
					<div class="mt-4 rounded-control border border-red-900/50 bg-red-950/20 p-3">
						<p class="text-xs font-semibold text-red-200">{m.review_failed_slots()}</p>
						<ul class="mt-1 text-xs text-red-300">
							{#each entry.failedSlots as slot, index (`${slot.destination}:${slot.kind}:${slot.season}:${slot.episode}:${index}`)}
								<li>
									{failedSlotSummary(slot)}
								</li>
							{/each}
						</ul>
					</div>
				{/if}

				<div class="mt-4 flex flex-wrap gap-2 border-t border-border pt-3">
					{#if data.showSuggestions && (entry.suggestion.poster || entry.suggestion.background)}
						<button
							type="button"
							class="btn btn-accent"
							disabled={actionBusy.has(entry.item.id)}
							onclick={() => stageSuggestion(entry)}>{m.review_stage_suggestion()}</button
						>
					{/if}
					{#if data.queue}
						{#if canKeep(entry.item.state)}
							<button
								type="button"
								class="btn btn-subtle"
								disabled={actionBusy.has(entry.item.id)}
								onclick={() => keepCurrent(entry)}>{m.review_keep_current()}</button
							>
						{/if}
					{:else if entry.item.state === 'externally_changed'}
						<button
							type="button"
							class="btn btn-subtle"
							disabled={actionBusy.has(entry.item.id)}
							onclick={() => performAction(entry.item.id, 'accepted_current')}
							>{m.review_accept_current()}</button
						>
					{/if}
					{#if entry.item.state === 'ignored'}
						<button
							type="button"
							class="btn btn-ghost"
							disabled={actionBusy.has(entry.item.id)}
							onclick={() => performAction(entry.item.id, 'unignored')}>{m.review_restore()}</button
						>
					{:else}
						<button
							type="button"
							class="btn btn-ghost"
							disabled={actionBusy.has(entry.item.id)}
							onclick={() => performAction(entry.item.id, 'ignored')}>{m.review_ignore()}</button
						>
					{/if}
					{#if entry.item.state === 'new' || entry.item.state === 'no_candidates'}
						<button
							type="button"
							class="btn btn-ghost"
							disabled={actionBusy.has(entry.item.id)}
							onclick={() => performAction(entry.item.id, 'reviewed')}
							>{m.review_mark_reviewed()}</button
						>
					{/if}
					{#if data.queue}
						<div class="ml-auto flex gap-2">
							<button
								type="button"
								class="btn btn-ghost"
								disabled={data.filter.offset === 0 || actionBusy.size > 0}
								onclick={() => move(-1)}>{m.review_back()}</button
							>
							<button
								type="button"
								class="btn btn-ghost"
								disabled={data.filter.offset + 1 >= data.total || actionBusy.size > 0}
								onclick={() => move(1)}>{m.review_skip()}</button
							>
						</div>
					{/if}
				</div>

				{#if entry.item.state === 'unresolved'}
					<ManualTmdbMatch item={entry.item} locale={data.locale} />
				{/if}
			</article>
		{/each}
	</div>
{/if}

{#if data.queue && data.unsearchedIds.length}
	<div class="mt-3 flex flex-wrap items-center gap-3 text-sm text-text-secondary">
		<p>{m.review_unsearched({ count: data.unsearchedIds.length })}</p>
		<FindCoversButton itemIds={data.unsearchedIds} onDone={() => invalidateAll()} />
	</div>
{/if}

{#if data.queue && data.items.length}
	<p class="mt-3 hidden text-xs text-text-muted sm:block">{m.review_queue_shortcuts()}</p>
{/if}

{#if !data.queue && data.total > data.pageSize}
	<nav class="mt-6 flex items-center justify-center gap-3" aria-label={m.review_pagination()}>
		<button
			class="btn btn-ghost"
			disabled={data.filter.offset === 0}
			onclick={() => setFilter('offset', String(Math.max(0, data.filter.offset - data.pageSize)))}
			>{m.review_previous()}</button
		>
		<span class="text-xs text-text-muted"
			>{m.review_range({
				start: data.filter.offset + 1,
				end: Math.min(data.total, data.filter.offset + data.items.length),
				total: data.total
			})}</span
		>
		<button
			class="btn btn-ghost"
			disabled={data.filter.offset + data.pageSize >= data.total}
			onclick={() => setFilter('offset', String(data.filter.offset + data.pageSize))}
			>{m.review_next()}</button
		>
	</nav>
{/if}
