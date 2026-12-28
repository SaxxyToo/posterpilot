import type { PageServerLoad } from './$types';
import { getCachedLibraries, resolveConfig } from '$lib/server/config';
import { getActiveServerInstance } from '$lib/server/server-instances';
import {
	createReviewContext,
	getReviewView,
	listReviewItemIds,
	listReviewScopes,
	listReviewViews,
	queryReviewInbox,
	type ReviewState
} from '$lib/server/review';
import {
	clampQueueOffset,
	isReviewQueue,
	parseReviewFilter,
	REVIEW_STATE_VALUES,
	type ParsedReviewFilter
} from '$lib/review-filter';
import { parseCoverageFilter } from '$lib/coverage-filter';

const REVIEW_PAGE_SIZE = 24;

function withSavedView(params: URLSearchParams, view: Awaited<ReturnType<typeof getReviewView>>) {
	const merged = new URLSearchParams(params);
	const filters = view.filters as Record<string, unknown>;
	const sort = view.sort as Record<string, unknown>;
	const setMissing = (key: string, value: unknown) => {
		if (!merged.has(key) && typeof value === 'string' && value) merged.set(key, value);
	};
	setMissing('library', view.librarySectionKey);
	setMissing('state', filters.state);
	setMissing('type', filters.type);
	setMissing('availability', filters.availability);
	setMissing('changedSince', filters.changedSince);
	setMissing('q', filters.q);
	setMissing('coverage', filters.coverage);
	setMissing('sort', sort.by);
	return merged;
}

export const load: PageServerLoad = async ({ url }) => {
	const [scopes, activeServer] = await Promise.all([listReviewScopes(), getActiveServerInstance()]);
	const fallbackServerId =
		(activeServer && scopes.servers.some((server) => server.id === activeServer.id)
			? activeServer.id
			: scopes.servers[0]?.id) ?? '';
	let serverId = url.searchParams.get('server')?.trim() || fallbackServerId;
	if (!scopes.servers.some((server) => server.id === serverId)) serverId = fallbackServerId;

	let activeView: Awaited<ReturnType<typeof getReviewView>> | null = null;
	const requestedView = url.searchParams.get('view');
	if (serverId && requestedView) {
		try {
			activeView = await getReviewView(serverId, requestedView);
		} catch {
			activeView = null;
		}
	}
	const params = activeView ? withSavedView(url.searchParams, activeView) : url.searchParams;
	const filter: ParsedReviewFilter = parseReviewFilter(params, serverId);
	filter.serverInstanceId = serverId;
	// Coverage is deliberately not part of `ParsedReviewFilter`: the library list
	// parses the same parameter with the same module, and a review state is a
	// statement about the user's queue while coverage is a statement about what
	// reached a destination. Neither implies the other, so a user can ask for
	// completed-but-uncovered titles, or the reverse.
	const coverage = parseCoverageFilter(params);
	const queue = isReviewQueue(params);
	const pageSize = queue ? 1 : REVIEW_PAGE_SIZE;

	if (!serverId) {
		return {
			filter,
			coverage,
			queue,
			unsearchedIds: [] as number[],
			libraryNames: [],
			items: [],
			total: 0,
			showSuggestions: false,
			counts: Object.fromEntries(REVIEW_STATE_VALUES.map((state) => [state, 0])) as Record<
				ReviewState,
				number
			>,
			scopes,
			views: [],
			activeView,
			reviewContextId: null,
			pageSize
		};
	}

	// The coverage predicate joins the *same* query the navigation context is built
	// from, so item detail's next/previous walks exactly the list the user filtered.
	// Both calls are reads: rendering coverage must never advance `reviewedAt`,
	// because a destination being reconciled is not the user finishing a review.
	const query = { ...filter, coverage, queue };
	const [orderedIds, unsearchedIds, views, libraryNames, { suggestPreselect }] = await Promise.all([
		listReviewItemIds(query),
		queue
			? listReviewItemIds({ ...query, queue: false, attention: false, state: 'new' })
			: Promise.resolve([]),
		listReviewViews(serverId),
		getCachedLibraries(serverId),
		resolveConfig()
	]);
	if (queue) {
		// Coming back from a title shows that title, wherever it sits in the queue now.
		const focused = orderedIds.indexOf(Number(params.get('focus')));
		filter.offset = clampQueueOffset(focused < 0 ? filter.offset : focused, orderedIds.length);
	}
	const result = await queryReviewInbox(query, { limit: pageSize, offset: filter.offset });
	return {
		filter,
		coverage,
		queue,
		unsearchedIds,
		libraryNames,
		...result,
		showSuggestions: suggestPreselect,
		scopes,
		views,
		activeView,
		// `query`, not `filter`: item detail recomputes its match count and its
		// next/previous set from this context, so handing it the uncovered filter
		// would report the entire inbox as the match count and let navigation walk
		// into titles the coverage filter excluded.
		reviewContextId: createReviewContext(query, orderedIds),
		pageSize
	};
};
