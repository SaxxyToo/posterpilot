<script lang="ts">
	import { postJson } from '$lib/apply-stored';
	import { m } from '$lib/paraglide/messages';

	let {
		checked,
		locked = false,
		disabled = false,
		onChange,
		onSaved,
		onError
	}: {
		checked: boolean;
		/** Set by the environment, so it cannot be changed here. */
		locked?: boolean;
		disabled?: boolean;
		/** Called right away, and again with the old value when saving fails. */
		onChange?: (next: boolean) => void;
		onSaved?: () => unknown;
		onError?: () => void;
	} = $props();
	let saving = $state(false);

	async function save(next: boolean): Promise<void> {
		saving = true;
		onChange?.(next);
		try {
			await postJson('/api/settings', { preferTitledBackdrops: String(next) });
			await onSaved?.();
		} catch {
			onChange?.(!next);
			onError?.();
		} finally {
			saving = false;
		}
	}
</script>

<label class="flex items-center gap-2 text-xs text-text-secondary">
	<input
		type="checkbox"
		{checked}
		disabled={saving || locked || disabled}
		onchange={(event) => void save(event.currentTarget.checked)}
	/>
	{m.shortlist_background_titled()}
</label>
