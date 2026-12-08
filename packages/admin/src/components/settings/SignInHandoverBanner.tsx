import { Banner, Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ArrowSquareOut } from "@phosphor-icons/react";

import { cn } from "../../lib/utils.js";

/**
 * Offers to continue signed in at the site's own address. The button sits under the
 * banner rather than in its action slot, which never shrinks and pushed a long host name
 * past the edge of a phone screen.
 */
export function SignInHandoverBanner({
	handoverHost,
	pending,
	onContinue,
	className,
}: {
	handoverHost: string;
	pending: boolean;
	onContinue: () => void;
	className?: string;
}) {
	const { t } = useLingui();
	return (
		<div className={cn("grid grid-cols-[minmax(0,1fr)] justify-items-start gap-3", className)}>
			<Banner
				className="w-full"
				title={t`You're signed in at ${window.location.host}`}
				description={t`Passkeys only work at the address where they were created. Continue on ${handoverHost} to sign in there without a passkey, then add one for that address.`}
			/>
			<Button
				type="button"
				size="sm"
				icon={<ArrowSquareOut />}
				loading={pending}
				onClick={onContinue}
				className="max-w-full"
			>
				<span className="truncate" title={handoverHost}>
					{t`Continue on ${handoverHost}`}
				</span>
			</Button>
		</div>
	);
}
