/** How long a page waits for the server before it stops its spinner and shows an error. */
export const QUERY_TIMEOUT_MS = 15_000;

/** The query's own abort signal, aborted as well once QUERY_TIMEOUT_MS has passed. */
export function timeoutSignal(signal?: AbortSignal, ms = QUERY_TIMEOUT_MS): AbortSignal {
	const timeout = AbortSignal.timeout(ms);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

/**
 * Settles with `work`, or rejects once the query's signal or the timeout aborts, for clients
 * that take no abort signal of their own.
 */
export function raceTimeout<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
	const abort = timeoutSignal(signal);
	return new Promise<T>((resolve, reject) => {
		if (abort.aborted) {
			reject(abort.reason);
			return;
		}
		abort.addEventListener("abort", () => reject(abort.reason), { once: true });
		work.then(resolve, reject);
	});
}

export function isTimeout(error: unknown): boolean {
	return error instanceof DOMException && error.name === "TimeoutError";
}

/** Retries a failed load twice, but not one that timed out: it would only keep the spinner going. */
export function retryUnlessTimeout(failures: number, error: unknown): boolean {
	return !isTimeout(error) && failures < 2;
}
