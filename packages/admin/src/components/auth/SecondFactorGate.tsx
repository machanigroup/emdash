/**
 * Shown instead of the admin when someone signed in without a passkey and the
 * site requires one. They confirm with their passkey, or set up their first
 * one, which confirms the sign-in.
 */

import { Banner, Button, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { apiFetch, fetchPasskeys } from "../../lib/api";
import { needsReauthentication } from "../../lib/api/api-tokens.js";
import { PasskeyLogin } from "./PasskeyLogin.js";
import { PasskeyRegistration } from "./PasskeyRegistration.js";
import { SignInLayout } from "./SignInLayout.js";

function confirmed() {
	window.location.reload();
}

async function signOut() {
	await apiFetch("/_emdash/api/auth/logout", { method: "POST" });
	window.location.assign("/_emdash/admin/login");
}

export function SecondFactorGate() {
	const { t } = useLingui();
	const [error, setError] = React.useState<string | null>(null);
	const { data: passkeys, isLoading } = useQuery({
		queryKey: ["passkeys"],
		queryFn: fetchPasskeys,
	});

	const hasPasskey = (passkeys?.length ?? 0) > 0;

	return (
		<SignInLayout
			title={hasPasskey || isLoading ? t`Confirm it's you` : t`Set up your passkey`}
			description={
				hasPasskey || isLoading
					? t`This site asks for a passkey after you sign in. Use your passkey to continue.`
					: t`This site asks for a passkey after you sign in. Set one up on this device to continue.`
			}
			footer={
				<div className="mt-4 flex justify-center">
					<Button variant="ghost" size="sm" onClick={() => void signOut()}>
						{t`Sign out`}
					</Button>
				</div>
			}
		>
			<div className="grid gap-4">
				{error && <Banner variant="error" title={error} role="alert" />}
				{isLoading ? (
					<div
						role="status"
						className="flex items-center justify-center gap-2 text-sm text-kumo-subtle"
					>
						<Loader size="sm" />
						<span>{t`Loading...`}</span>
					</div>
				) : hasPasskey ? (
					<PasskeyLogin
						optionsEndpoint="/_emdash/api/auth/passkey/options"
						verifyEndpoint="/_emdash/api/auth/passkey/verify"
						onSuccess={confirmed}
						onError={(loginError) => setError(loginError.message)}
						buttonText={t`Continue with passkey`}
					/>
				) : (
					<PasskeyRegistration
						optionsEndpoint="/_emdash/api/auth/passkey/register/options"
						verifyEndpoint="/_emdash/api/auth/passkey/register/verify"
						onSuccess={confirmed}
						onError={(registrationError) =>
							setError(
								needsReauthentication(registrationError)
									? t`Your sign-in is more than 5 minutes old. Sign out and sign in again to set up your passkey.`
									: registrationError.message,
							)
						}
						showNameInput
						buttonText={t`Set up passkey`}
					/>
				)}
			</div>
		</SignInLayout>
	);
}
