/** An HTTP error response, kept typed so callers can branch on the status. */
export class HttpStatusError extends Error {
	constructor(
		message: string,
		readonly status: number,
		/** Server-requested delay before another attempt, when it sent one. */
		readonly retryAfterMs: number | null = null
	) {
		super(message);
		this.name = 'HttpStatusError';
	}
}
