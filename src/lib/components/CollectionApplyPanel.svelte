<script lang="ts">
	import JobProgress from '$lib/components/JobProgress.svelte';
	import { m } from '$lib/paraglide/messages';

	type Preview = {
		planId: string | null;
		digest: string | null;
		expiresAt: string | null;
		summary: {
			itemCount: number;
			actionableItemCount: number;
			operationCount: number;
			skipCount: number;
			destinations: { server: number };
		};
		items: Array<{
			target: { mediaItemId: number };
			operations: Array<{
				id: string;
				destination: 'server';
				slot: { kind: 'poster' | 'background' | 'title_card'; season: number | null };
			}>;
			skips: Array<{ code: string }>;
		}>;
	};

	let {
		collectionId,
		members,
		stagedCount,
		selectionRevision,
		onChanged
	}: {
		collectionId: string;
		members: Array<{ id: number; title: string }>;
		stagedCount: number;
		selectionRevision: string;
		onChanged?: () => void | Promise<void>;
	} = $props();

	let preview = $state<Preview | null>(null);
	let previewing = $state(false);
	let confirming = $state(false);
	let jobId = $state<number | null>(null);
	let errorCode = $state<string | null>(null);
	let trackedRevision = $state('');

	const titleById = $derived(new Map(members.map((member) => [member.id, member.title])));

	$effect(() => {
		const currentRevision = selectionRevision;
		if (trackedRevision && trackedRevision !== currentRevision) preview = null;
		trackedRevision = currentRevision;
	});

	function errorMessage(code: string): string {
		if (code === 'plan_stale' || code === 'result_set_changed') {
			return m.collection_apply_stale();
		}
		if (code === 'collection_has_no_local_members') return m.collection_apply_no_members();
		if (code === 'job_conflict') return m.collection_apply_conflict();
		return m.collection_apply_error();
	}

	function slotLabel(kind: 'poster' | 'background' | 'title_card'): string {
		if (kind === 'poster') return m.collection_poster();
		if (kind === 'background') return m.collection_background();
		return m.collection_title_card();
	}

	async function previewApply(): Promise<void> {
		if (previewing || confirming || stagedCount === 0) return;
		previewing = true;
		preview = null;
		jobId = null;
		errorCode = null;
		try {
			const response = await fetch(
				`/api/collections/${encodeURIComponent(collectionId)}/apply/preview`,
				{
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ method: 'server' })
				}
			);
			const result = await response.json().catch(() => ({}));
			if (!response.ok) {
				errorCode = result?.error?.code ?? result?.error ?? 'collection_apply_failed';
				return;
			}
			preview = result as Preview;
		} catch {
			errorCode = 'collection_apply_failed';
		} finally {
			previewing = false;
		}
	}

	async function confirmApply(): Promise<void> {
		if (confirming || !preview?.planId || !preview.digest || preview.summary.operationCount === 0) {
			return;
		}
		confirming = true;
		errorCode = null;
		const frozen = preview;
		try {
			const response = await fetch(`/api/collections/${encodeURIComponent(collectionId)}/apply`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ planId: frozen.planId, digest: frozen.digest })
			});
			const result = await response.json().catch(() => ({}));
			if (!response.ok) {
				errorCode = result?.error?.code ?? result?.error ?? 'collection_apply_failed';
				preview = null;
				return;
			}
			jobId = result.jobId;
			preview = null;
		} catch {
			errorCode = 'collection_apply_failed';
		} finally {
			confirming = false;
		}
	}

	async function jobDone(): Promise<void> {
		await onChanged?.();
	}
</script>

<!-- Always in reach: a collection can be dozens of titles long. -->
{#if stagedCount || jobId || errorCode}
	<div
		class="fixed inset-x-0 bottom-0 z-30 border-t border-accent-900/40 bg-background/95 backdrop-blur"
	>
		<section
			class="mx-auto max-w-7xl px-4 py-3"
			aria-label={m.collection_apply_title()}
			aria-busy={previewing || confirming}
		>
			{#if errorCode}
				<p class="mb-2 text-sm text-red-300" role="alert">{errorMessage(errorCode)}</p>
			{/if}

			{#if jobId}
				<!-- Capped, so a job with many failures cannot cover the page it belongs to. -->
				<div class="mb-2 max-h-[50vh] overflow-y-auto">
					<JobProgress {jobId} onDone={jobDone} />
				</div>
			{/if}

			{#if preview}
				<h2 class="text-sm font-semibold">{m.collection_apply_preview_title()}</h2>
				<p class="mt-1 text-xs text-text-muted">
					{m.collection_apply_preview_summary({
						items: preview.summary.actionableItemCount,
						writes: preview.summary.operationCount,
						skips: preview.summary.skipCount
					})}
				</p>
				<ul class="mt-2 max-h-[40vh] divide-y divide-border overflow-y-auto pr-1 text-xs">
					{#each preview.items as item (item.target.mediaItemId)}
						<li class="flex flex-wrap items-center justify-between gap-2 py-1.5">
							<span class="font-medium text-text-strong">
								{titleById.get(item.target.mediaItemId) ?? m.collection_unknown_member()}
							</span>
							<span class="flex flex-wrap gap-1.5">
								{#each item.operations as operation (operation.id)}
									<span class="badge badge-muted">{slotLabel(operation.slot.kind)}</span>
								{/each}
								{#if item.skips.length}
									<span class="badge badge-warn">
										{m.collection_apply_member_skips({ count: item.skips.length })}
									</span>
								{/if}
							</span>
						</li>
					{/each}
				</ul>
				<p class="mt-2 text-xs text-text-muted">{m.collection_apply_confirm_hint()}</p>
				<div class="mt-2 flex flex-wrap justify-end gap-2">
					<button type="button" class="btn btn-ghost" onclick={() => (preview = null)}>
						{m.review_cancel()}
					</button>
					<button
						type="button"
						class="btn btn-accent"
						disabled={confirming || !preview.planId || preview.summary.operationCount === 0}
						onclick={confirmApply}
					>
						{confirming ? m.collection_apply_confirming() : m.collection_apply_confirm()}
					</button>
				</div>
			{:else}
				<div class="flex flex-wrap items-center justify-between gap-3">
					<p class="text-sm">
						{#if stagedCount}{m.collection_waiting({ count: stagedCount })}{/if}
					</p>
					<div class="flex gap-2">
						{#if stagedCount}
							<a class="btn btn-ghost" href="/staged">{m.item_stage_open()}</a>
							<button
								type="button"
								class="btn btn-accent"
								disabled={previewing || confirming}
								onclick={previewApply}
							>
								{previewing ? m.collection_apply_previewing() : m.collection_apply_preview()}
							</button>
						{/if}
						{#if jobId || errorCode}
							<button
								type="button"
								class="btn btn-ghost"
								onclick={() => {
									jobId = null;
									errorCode = null;
								}}>{m.collection_apply_close()}</button
							>
						{/if}
					</div>
				</div>
			{/if}
		</section>
	</div>
{/if}
