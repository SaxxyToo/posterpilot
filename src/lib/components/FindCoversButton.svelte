<script lang="ts">
	import { postJson } from '$lib/apply-stored';
	import JobProgress from '$lib/components/JobProgress.svelte';
	import { m } from '$lib/paraglide/messages';

	let { itemIds, onDone }: { itemIds: number[]; onDone: () => unknown } = $props();
	let busy = $state(false);
	let jobId = $state<number | null>(null);
	let failed = $state(false);

	async function search(): Promise<void> {
		if (busy) return;
		busy = true;
		failed = false;
		try {
			jobId = ((await postJson('/api/discover', { itemIds })) as { jobId: number }).jobId;
		} catch {
			failed = true;
			busy = false;
		}
	}
</script>

<button
	type="button"
	class="btn btn-ghost px-3 py-1.5 text-sm"
	disabled={busy || itemIds.length === 0}
	onclick={search}>{m.matching_find({ count: itemIds.length })}</button
>
{#if failed}<p class="mt-2 text-sm text-red-300" role="alert">{m.matching_find_failed()}</p>{/if}
{#if jobId}
	<div class="mt-3">
		<JobProgress
			{jobId}
			onDone={() => {
				busy = false;
				void onDone();
			}}
		/>
	</div>
{/if}
