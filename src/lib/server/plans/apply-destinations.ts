import { hashCanonicalJson } from './canonical-json';
import {
	applySlotKey,
	type CurrentArtworkIdentity,
	type DestinationSlotSnapshot
} from './apply-plan';
import type { ResolveApplyDestinationsInput } from './apply-planner';
import type { ApplyServerRegistry } from './apply-server-registry';
import { sha256Bytes } from '$lib/server/revisions/verification';

export interface ApplyDestinationResolverOptions {
	serverRegistry: ApplyServerRegistry;
}

function currentSlot(
	input: ResolveApplyDestinationsInput,
	slot: ResolveApplyDestinationsInput['selections'][number]['slot']
): CurrentArtworkIdentity {
	const state = input.target.item.currentSlots.find(
		(candidate) => applySlotKey(candidate.slot) === applySlotKey(slot)
	);
	return {
		url: state?.url ?? null,
		fingerprint: state?.fingerprint ?? null,
		artworkVersion: state?.artworkVersion ?? null,
		observedAt: state?.observedAt ?? null,
		destinationFingerprint: null
	};
}

/**
 * Resolve exact provider-native target ids and destination identities for planning.
 * The same resolver is reused by stale validation, so a child mapping, connection,
 * or current slot change invalidates confirmation.
 */
export function createApplyDestinationResolver(options: ApplyDestinationResolverOptions) {
	return async function resolveApplyDestinationSlots(
		input: ResolveApplyDestinationsInput
	): Promise<DestinationSlotSnapshot[]> {
		const snapshots: DestinationSlotSnapshot[] = [];
		const serverBinding = await options.serverRegistry.resolve(
			input.target.item.identity.serverInstanceId
		);

		let seasons: Awaited<ReturnType<(typeof serverBinding)['server']['listSeasons']>> | null = null;
		const episodes = new Map<
			number,
			Awaited<ReturnType<(typeof serverBinding)['server']['listEpisodes']>>
		>();

		for (const selection of input.selections) {
			let targetId: string | null = input.target.item.identity.sourceId;
			if (selection.slot.season !== null) {
				seasons ??= await serverBinding.server.listSeasons(input.target.item.identity.sourceId);
				const season = seasons.find((row) => row.number === selection.slot.season);
				targetId = season?.id ?? null;
				if (selection.slot.episode !== null && season) {
					let rows = episodes.get(selection.slot.season);
					if (!rows) {
						rows = await serverBinding.server.listEpisodes(season.id);
						episodes.set(selection.slot.season, rows);
					}
					targetId = rows.find((row) => row.number === selection.slot.episode)?.id ?? null;
				}
			}

			const current = currentSlot(input, selection.slot);
			let liveIdentity: string | null = null;
			if (targetId !== null && serverBinding.server.readArtwork) {
				const live = await serverBinding.server.readArtwork(
					targetId,
					selection.slot.kind === 'background' ? 'background' : 'poster'
				);
				current.url = live?.url ?? null;
				current.fingerprint = live ? sha256Bytes(live.data) : null;
				// A fresh provider read supersedes the database observation timestamp.
				current.observedAt = null;
				liveIdentity = live?.identity ?? null;
			}
			current.destinationFingerprint = hashCanonicalJson({
				server: serverBinding.fingerprint,
				targetId,
				slot: selection.slot,
				liveIdentity,
				current: {
					url: current.url,
					fingerprint: current.fingerprint,
					artworkVersion: current.artworkVersion,
					observedAt: current.observedAt
				}
			});
			const backgroundUnsupported =
				selection.slot.kind === 'background' && !serverBinding.server.applyBackgroundUrl;
			snapshots.push({
				destination: 'server',
				slot: selection.slot,
				targetId,
				capability: backgroundUnsupported ? 'unsupported' : 'supported',
				current,
				skipCode: targetId === null ? 'target_unresolved' : null,
				parameters:
					targetId === null
						? { season: selection.slot.season, episode: selection.slot.episode }
						: {}
			});
		}

		return snapshots;
	};
}
