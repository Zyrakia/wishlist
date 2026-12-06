import { APICallError, RetryError } from 'ai';

/**
 * Unwraps the underlying API call error, looking through the SDK's
 * RetryError wrapper when retries were exhausted.
 *
 * @param err the error thrown by a generation call
 */
export const apiCallErrorOf = (err: unknown): APICallError | undefined => {
	if (APICallError.isInstance(err)) return err;
	if (RetryError.isInstance(err)) {
		for (const e of [...err.errors].reverse()) {
			if (APICallError.isInstance(e)) return e;
		}
	}
	return undefined;
};

/**
 * Whether the error is a rate limit (HTTP 429) from the generation API.
 *
 * @param err the error thrown by a generation call
 */
export const isRateLimitError = (err: unknown): boolean =>
	apiCallErrorOf(err)?.statusCode === 429;
