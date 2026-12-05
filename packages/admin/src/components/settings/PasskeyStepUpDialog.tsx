/**
 * Asks the signed-in admin to confirm it's them with their passkey before an
 * action that needs a fresh confirmation, such as creating an IT dashboard
 * token. Confirming signs them in again with the passkey, as the
 * second-factor gate does.
 */

import { Banner, LayerDialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { PasskeyLogin } from "../auth/PasskeyLogin.js";

export interface PasskeyStepUpDialogProps {
	open: boolean;
	onClose: () => void;
	/** Called once the passkey confirmed the sign-in; retry the action here. */
	onConfirmed: () => void;
}

export function PasskeyStepUpDialog({ open, onClose, onConfirmed }: PasskeyStepUpDialogProps) {
	const { t } = useLingui();
	const [error, setError] = React.useState<string | null>(null);

	return (
		<LayerDialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (nextOpen) return;
				setError(null);
				onClose();
			}}
			disablePointerDismissal
		>
			<LayerDialog.Content size="sm">
				<LayerDialog.Title>{t`Confirm it's you`}</LayerDialog.Title>
				<LayerDialog.Description>
					<span className="block pt-1">
						{t`Creating an IT dashboard token needs a passkey confirmation from the last few minutes.`}
					</span>
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-3">
						{error && <Banner variant="error" title={error} role="alert" />}
						<PasskeyLogin
							optionsEndpoint="/_emdash/api/auth/passkey/options"
							verifyEndpoint="/_emdash/api/auth/passkey/verify"
							onSuccess={() => {
								setError(null);
								onConfirmed();
							}}
							onError={(loginError) => setError(loginError.message)}
							buttonText={t`Continue with passkey`}
						/>
					</div>
				</LayerDialog.Body>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
