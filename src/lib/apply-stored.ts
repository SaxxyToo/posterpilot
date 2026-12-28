async function post(url: string, body: unknown) {
	const response = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (!response.ok) throw new Error(String(response.status));
	return response.json();
}

/**
 * Apply the picks saved for these titles: only the waiting ones, or `all` to write applied
 * ones again. Null when there was nothing to apply.
 */
export async function applyStoredPicks(
	itemIds: number[],
	which: 'waiting' | 'all'
): Promise<number | null> {
	const plan = await post('/api/apply/preview', {
		itemIds,
		method: 'server',
		selection: 'stored',
		onlyWaiting: which === 'waiting'
	});
	if (!plan.planId) return null;
	return (await post('/api/apply', { planId: plan.planId, digest: plan.digest })).jobId;
}

export { post as postJson };
