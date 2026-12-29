import { sql, type SQL } from 'drizzle-orm';
import { mediaItems } from '$lib/server/db/schema';

/**
 * Whether a saved address is neither what was applied last to its slot nor what Jellyfin
 * saved there itself, or was lost since. SQL counterpart of `listStagedTitles`.
 */
function notInPlace(url: SQL, kind: SQL, season: SQL, episode: SQL): SQL {
	const slotPath = sql`'$."' || ${mediaItems.id} || ':' || ${kind} || ':'
		|| coalesce(${season}, '') || ':' || coalesce(${episode}, '') || '"'`;
	const lostAt = sql`coalesce((
		select json_extract(waiting_lost.value, ${slotPath})
		from settings waiting_lost
		where waiting_lost.key = 'lostArtwork' and json_valid(waiting_lost.value)
	), 0)`;
	return sql`(
		${url} <> coalesce((
			select waiting_applied.url from applied_posters waiting_applied
			where waiting_applied.media_item_id = ${mediaItems.id}
				and waiting_applied.server_instance_id = ${mediaItems.serverInstanceId}
				and waiting_applied.status = 'success'
				and coalesce(waiting_applied.kind, 'poster') = ${kind}
				and waiting_applied.season is ${season}
				and waiting_applied.episode is ${episode}
				and waiting_applied.applied_at >= ${lostAt}
			order by waiting_applied.applied_at desc, waiting_applied.id desc
			limit 1
		), '')
		and ${url} <> coalesce((
			select json_extract(waiting_setting.value, ${slotPath} || '.url')
			from settings waiting_setting
			where waiting_setting.key = 'jellyfinPicks' and json_valid(waiting_setting.value)
				and json_extract(waiting_setting.value, ${slotPath} || '.at') >= ${lostAt} * 1000
		), '')
	)`;
}

const rootWaits = (url: SQL, kind: SQL) =>
	sql`(${url} is not null and ${notInPlace(url, kind, sql`null`, sql`null`)})`;

/** The title's own poster is picked but not applied. */
export const posterWaiting = rootWaits(sql`${mediaItems.selectedPosterUrl}`, sql`'poster'`);

/** The title's own backdrop is picked but not applied. */
export const backgroundWaiting = rootWaits(
	sql`${mediaItems.selectedBackgroundUrl}`,
	sql`'background'`
);

/** Any artwork of the title is picked but not applied. */
export const anyPickWaiting = sql`(
	${posterWaiting}
	or ${backgroundWaiting}
	or exists (
		select 1 from child_selections waiting_child
		where waiting_child.media_item_id = ${mediaItems.id}
			and waiting_child.server_instance_id = ${mediaItems.serverInstanceId}
			and ${notInPlace(
				sql`waiting_child.url`,
				sql`waiting_child.kind`,
				sql`waiting_child.season`,
				sql`waiting_child.episode`
			)}
	)
)`;

/** The title has a saved pick, applied or not. */
export const anyPickSaved = sql`(
	${mediaItems.selectedPosterUrl} is not null
	or ${mediaItems.selectedBackgroundUrl} is not null
	or exists (
		select 1 from child_selections saved_child
		where saved_child.media_item_id = ${mediaItems.id}
			and saved_child.server_instance_id = ${mediaItems.serverInstanceId}
	)
)`;
