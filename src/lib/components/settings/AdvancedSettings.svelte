<script lang="ts">
	import { LIBRARY_SORTS, type LibrarySort } from '$lib/library-sort';
	import { m } from '$lib/paraglide/messages';
	import { RANKING_PROVIDER_LABELS, type RankingProvider } from '$lib/settings/provider-order';
	import { sortLabels } from '$lib/sort-labels';

	let {
		env,
		rankingSource,
		mediuxDelayMs = $bindable(),
		mediuxConcurrency = $bindable(),
		httpCacheTtlDays = $bindable(),
		providerPriority,
		scoreWeightInputs = $bindable(),
		scoreResolution = $bindable(),
		scoreAspect = $bindable(),
		applyConcurrency = $bindable(),
		thumbCacheTtlDays = $bindable(),
		thumbCacheMaxMb = $bindable(),
		suggestPreselect = $bindable(),
		discoverNewTitles = $bindable(),
		restoreLostArtwork = $bindable(),
		jellyfinItemLock = $bindable(),
		incrementalSync = $bindable(),
		funEnabled = $bindable(),
		libraryDefaultSort = $bindable()
	}: {
		env: Record<string, boolean>;
		rankingSource: { providerPriority: string; weights: string };
		mediuxDelayMs: string | number;
		mediuxConcurrency: string | number;
		httpCacheTtlDays: string | number;
		/** Read-only here: the canonical order control lives in Settings → Providers. */
		providerPriority: RankingProvider[];
		scoreWeightInputs: Record<RankingProvider, string>;
		scoreResolution: string | number;
		scoreAspect: string | number;
		applyConcurrency: string | number;
		thumbCacheTtlDays: string | number;
		thumbCacheMaxMb: string | number;
		suggestPreselect: boolean;
		discoverNewTitles: boolean;
		restoreLostArtwork: boolean;
		jellyfinItemLock: boolean;
		incrementalSync: boolean;
		funEnabled: boolean;
		libraryDefaultSort: LibrarySort;
	} = $props();
</script>

<div class="grid grid-cols-3 gap-3">
	<div>
		<label for="delay" class="mb-1 block text-sm font-medium">{m.settings_delay()}</label>
		<input
			id="delay"
			type="number"
			inputmode="numeric"
			min="0"
			step="1"
			bind:value={mediuxDelayMs}
			class="input w-full"
		/>
	</div>
	<div>
		<label for="conc" class="mb-1 block text-sm font-medium">{m.settings_concurrency()}</label>
		<input
			id="conc"
			type="number"
			inputmode="numeric"
			min="1"
			step="1"
			bind:value={mediuxConcurrency}
			class="input w-full"
		/>
	</div>
	<div>
		<label for="ttl" class="mb-1 block text-sm font-medium">{m.settings_cache_days()}</label>
		<input
			id="ttl"
			type="number"
			inputmode="numeric"
			min="0"
			step="1"
			bind:value={httpCacheTtlDays}
			class="input w-full"
		/>
	</div>
</div>

<div class="border-t border-border pt-4">
	<div class="flex flex-wrap items-start justify-between gap-2">
		<div>
			<h2 class="text-sm font-semibold">{m.settings_artwork_ranking()}</h2>
			<p class="mt-1 max-w-2xl text-xs text-text-muted">
				{m.settings_artwork_ranking_hint()}
			</p>
		</div>
		<span class="badge badge-info">
			{rankingSource.providerPriority === 'stored' || rankingSource.weights === 'stored'
				? m.settings_ranking_saved()
				: m.settings_ranking_defaults()}
		</span>
	</div>

	<p class="mt-3 max-w-2xl text-xs text-text-muted">{m.settings_score_weights_order_note()}</p>

	<div class="mt-4 space-y-2">
		{#each providerPriority as provider (provider)}
			<div
				class="grid items-center gap-3 rounded-surface border border-border bg-background/40 p-3 sm:grid-cols-[1fr_8rem]"
			>
				<label class="text-sm text-text-strong" for={`score-${provider}`}>
					{RANKING_PROVIDER_LABELS[provider]}
				</label>
				<input
					id={`score-${provider}`}
					type="number"
					min="0"
					max="10"
					step="0.1"
					value={scoreWeightInputs[provider]}
					oninput={(event) => (scoreWeightInputs[provider] = event.currentTarget.value)}
					class="input w-full"
				/>
			</div>
		{/each}
	</div>

	<div class="mt-3 grid gap-3 sm:grid-cols-2">
		<label class="text-sm text-text-secondary" for="score-resolution">
			{m.settings_score_resolution()}
			<input
				id="score-resolution"
				type="number"
				min="0"
				max="10"
				step="0.1"
				bind:value={scoreResolution}
				class="input mt-1 w-full"
			/>
		</label>
		<label class="text-sm text-text-secondary" for="score-aspect">
			{m.settings_score_aspect()}
			<input
				id="score-aspect"
				type="number"
				min="0"
				max="10"
				step="0.1"
				bind:value={scoreAspect}
				class="input mt-1 w-full"
			/>
		</label>
	</div>
	<p class="mt-2 text-xs text-text-faint">{m.settings_score_range()}</p>
</div>

<div class="border-t border-border pt-4">
	<h2 class="text-sm font-semibold">{m.settings_performance()}</h2>
	<p class="mt-1 text-xs text-text-muted">{m.settings_performance_hint()}</p>

	<div class="mt-3 grid grid-cols-3 gap-3">
		<div>
			<label for="applyConc" class="mb-1 block text-sm font-medium">
				{m.settings_apply_concurrency()}
			</label>
			<input
				id="applyConc"
				type="number"
				inputmode="numeric"
				min="1"
				max="16"
				step="1"
				bind:value={applyConcurrency}
				disabled={env.applyConcurrency}
				class="input w-full disabled:opacity-50"
			/>
			{#if env.applyConcurrency}<p class="mt-1 text-xs text-amber-400">
					{m.settings_set_from_env()}
				</p>{/if}
		</div>
		<div>
			<label for="thumbTtl" class="mb-1 block text-sm font-medium">
				{m.settings_thumb_cache_ttl()}
			</label>
			<input
				id="thumbTtl"
				type="number"
				inputmode="numeric"
				min="0"
				step="1"
				bind:value={thumbCacheTtlDays}
				disabled={env.thumbCacheTtlDays}
				class="input w-full disabled:opacity-50"
			/>
			{#if env.thumbCacheTtlDays}<p class="mt-1 text-xs text-amber-400">
					{m.settings_set_from_env()}
				</p>{/if}
		</div>
		<div>
			<label for="thumbMax" class="mb-1 block text-sm font-medium">
				{m.settings_thumb_cache_max()}
			</label>
			<input
				id="thumbMax"
				type="number"
				inputmode="numeric"
				min="0"
				step="1"
				bind:value={thumbCacheMaxMb}
				disabled={env.thumbCacheMaxMb}
				class="input w-full disabled:opacity-50"
			/>
			{#if env.thumbCacheMaxMb}<p class="mt-1 text-xs text-amber-400">
					{m.settings_set_from_env()}
				</p>{/if}
		</div>
	</div>

	<div class="mt-3 space-y-1">
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input type="checkbox" bind:checked={suggestPreselect} disabled={env.suggestPreselect} />
			{m.settings_suggest_preselect()}
		</label>
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input type="checkbox" bind:checked={discoverNewTitles} disabled={env.discoverNewTitles} />
			{m.settings_discover_new_titles()}
		</label>
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input type="checkbox" bind:checked={restoreLostArtwork} disabled={env.restoreLostArtwork} />
			{m.settings_restore_lost_artwork()}
		</label>
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input type="checkbox" bind:checked={incrementalSync} disabled={env.incrementalSync} />
			{m.settings_incremental_sync()}
		</label>
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input type="checkbox" bind:checked={funEnabled} disabled={env.funEnabled} />
			{m.settings_fun_enabled()}
		</label>
		{#if env.funEnabled}<p class="text-xs text-amber-400">{m.settings_set_from_env()}</p>{/if}
		<label class="flex items-center gap-2 text-sm text-text-secondary">
			<input
				type="checkbox"
				bind:checked={jellyfinItemLock}
				disabled={env.jellyfinItemLock}
				aria-describedby="jellyfinItemLockHint"
			/>
			{m.settings_jellyfin_item_lock()}
		</label>
		<p id="jellyfinItemLockHint" class="pl-6 text-xs text-text-muted">
			{m.settings_jellyfin_item_lock_hint()}
		</p>
		{#if env.jellyfinItemLock}<p class="text-xs text-amber-400">
				{m.settings_set_from_env()}
			</p>{/if}
	</div>

	<div class="mt-4 max-w-xs">
		<label for="libraryDefaultSort" class="mb-1 block text-sm font-medium">
			{m.settings_library_default_sort()}
		</label>
		<select
			id="libraryDefaultSort"
			bind:value={libraryDefaultSort}
			disabled={env.libraryDefaultSort}
			class="input w-full disabled:opacity-50"
		>
			{#each LIBRARY_SORTS as sort (sort)}
				<option value={sort}>{sortLabels[sort]()}</option>
			{/each}
		</select>
		{#if env.libraryDefaultSort}<p class="mt-1 text-xs text-amber-400">
				{m.settings_set_from_env()}
			</p>{/if}
	</div>
</div>
