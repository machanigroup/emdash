/**
 * Asks the signed-in admin to sign in again before an action that needs a
 * fresh sign-in, such as creating an IT dashboard token. It offers the ways
 * this deployment signs people in: a passkey, which confirms in place as the
 * second-factor gate does, and each sign-in provider, which leaves the page
 * and comes back signed in again.
 */

import { Banner, LayerDialog } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { fetchAuthMode } from "../../lib/api";
import { useAuthProviderList } from "../../lib/auth-provider-context";
import { PasskeyLogin } from "../auth/PasskeyLogin.js";

export interface ReauthenticateDialogProps {
	open: boolean;
	onClose: () => void;
	/** Called once a passkey confirmed the sign-in; retry the action here. */
	onConfirmed: () => void;
	/** Why a fresh sign-in is needed. Defaults to creating an IT dashboard token. */
	reason?: string;
	/** What to do after signing in with a provider, which leaves the page. */
	providerHint?: string;
	/** What to do when neither a passkey nor a provider is available. */
	fallbackHint?: string;
}

export function ReauthenticateDialog({
	open,
	onClose,
	onConfirmed,
	reason,
	providerHint,
	fallbackHint,
}: ReauthenticateDialogProps) {
	const { t } = useLingui();
	const [error, setError] = React.useState<string | null>(null);
	const { data: authInfo } = useQuery({ queryKey: ["authMode"], queryFn: fetchAuthMode });
	const providers = useAuthProviderList().filter((provider) => provider.LoginButton);
	const passkeys = authInfo?.authMode === "passkey" && !authInfo.providersOnly;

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
						{reason ?? t`Creating an IT dashboard token needs a sign-in from the last 5 minutes.`}
					</span>
				</LayerDialog.Description>
				<LayerDialog.Body>
					<div className="grid gap-3">
						{error && <Banner variant="error" title={error} role="alert" />}
						{passkeys && (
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
						)}
						{providers.length > 0 && (
							<div className="grid gap-2">
								{providers.map((provider) => {
									const LoginButton = provider.LoginButton!;
									const name = provider.label;
									return <LoginButton key={provider.id} label={t`Continue with ${name}`} />;
								})}
								<p className="text-sm text-kumo-subtle">
									{providerHint ??
										t`Signing in with a provider takes you back to the dashboard. Return to Settings, API tokens and create the token within 5 minutes.`}
								</p>
							</div>
						)}
						{!passkeys && providers.length === 0 && (
							<p className="text-sm text-kumo-subtle">
								{fallbackHint ??
									t`Sign out and sign in again, then create the token within 5 minutes.`}
							</p>
						)}
					</div>
				</LayerDialog.Body>
			</LayerDialog.Content>
		</LayerDialog.Root>
	);
}
