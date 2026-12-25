import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { disableManagedServer } from '$lib/server/server-instances';
import { serverInstanceErrorResponse } from '$lib/server/server-instances/http';
import { ServerInstanceError } from '$lib/server/server-instances/validation';

export const POST: RequestHandler = async ({ params }) => {
	try {
		if (!params.id) throw new ServerInstanceError('invalid_request');
		const serverInstanceId = params.id;
		return json({ server: await disableManagedServer(serverInstanceId) });
	} catch (error) {
		return serverInstanceErrorResponse(error);
	}
};
