import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { disconnectManagedServer } from '$lib/server/server-instances';
import {
	optionalBoolean,
	readJsonObject,
	serverInstanceErrorResponse
} from '$lib/server/server-instances/http';
import { ServerInstanceError } from '$lib/server/server-instances/validation';

export const POST: RequestHandler = async ({ params, request }) => {
	try {
		if (!params.id) throw new ServerInstanceError('invalid_request');
		const serverInstanceId = params.id;
		const body = await readJsonObject(request);
		const confirmed = optionalBoolean(body, 'confirm') ?? false;
		if (!confirmed) throw new ServerInstanceError('disconnect_confirmation_required');
		return json({ server: await disconnectManagedServer(serverInstanceId, true) });
	} catch (error) {
		return serverInstanceErrorResponse(error);
	}
};
