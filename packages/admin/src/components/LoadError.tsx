import { Banner } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";

import { isTimeout, QUERY_TIMEOUT_MS } from "../lib/api/query-timeout.js";
import { getMutationError } from "./DialogError.js";

/**
 * A page's or a region's failed load: what failed in the title, why in the description (left out
 * when the server only repeats the title), and a way to try again.
 */
export function LoadError({
	title,
	error,
	onRetry,
	retrying = false,
	className,
}: {
	title: string;
	error: unknown;
	onRetry?: () => void;
	retrying?: boolean;
	className?: string;
}) {
	const { t } = useLingui();
	const seconds = Math.round(QUERY_TIMEOUT_MS / 1000);
	const reason = isTimeout(error)
		? t`The server did not answer within ${seconds} seconds.`
		: getMutationError(error);
	return (
		<Banner
			variant="error"
			role="alert"
			className={className}
			title={title}
			description={reason && reason !== title ? reason : undefined}
			action={
				onRetry ? (
					<Banner.Action variant="secondary" onClick={onRetry} disabled={retrying}>
						{retrying ? t`Trying again...` : t`Try again`}
					</Banner.Action>
				) : undefined
			}
		/>
	);
}
