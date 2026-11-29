/**
 * Shown instead of the admin when an Admin signed in without a passkey and
 * the site requires one. The Admin confirms with a passkey, or adds their
 * first one and then confirms with it.
 */

import { Banner, Button, Loader } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import { ShieldCheck } from "@phosphor-icons/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { apiFetch, fetchPasskeys } from "../../lib/api";
import { PasskeyLogin } from "./PasskeyLogin.js";
import { PasskeyRegistration } from "./PasskeyRegistration.js";

function confirmed() {
	window.location.reload();
}

async function signOut() {
	await apiFetch("/_emdash/api/auth/logout", { method: "POST" });
	window.location.assign("/_emdash/admin/login");
}

export function SecondFactorGate() {
	const { t } = useLingui();
	const queryClient = useQueryClient();
	const [error, setError] = React.useState<string | null>(null);
	const { data: passkeys, isLoading } = useQuery({
		queryKey: ["passkeys"],
		queryFn: fetchPasskeys,
	});

	const hasPasskey = (passkeys?.length ?? 0) > 0;

	return (
		<main className="flex min-h-svh items-center justify-center bg-kumo-elevated p-6">
			<div className="grid w-full max-w-md gap-5 rounded-xl border border-kumo-line bg-kumo-base p-6">
				<div className="flex items-center gap-3">
					<ShieldCheck size={28} aria-hidden="true" className="text-kumo-brand" />
					<h1 className="text-lg font-semibold">
						{hasPasskey ? t`Confirm it's you` : t`Add a passkey to continue`}
					</h1>
				</div>
				<p className="text-sm text-kumo-subtle">
					{hasPasskey
						? t`Admins on this site sign in with a passkey as a second step. Use your passkey to continue.`
						: t`Admins on this site sign in with a passkey as a second step. Add a passkey on this device, then use it to continue.`}
				</p>
				{error && <Banner variant="error" title={error} role="alert" />}
				{isLoading ? (
					<div role="status" className="flex items-center gap-2 text-sm text-kumo-subtle">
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
						onSuccess={() => {
							setError(null);
							void queryClient.invalidateQueries({ queryKey: ["passkeys"] });
						}}
						onError={(registrationError) => setError(registrationError.message)}
						showNameInput
						buttonText={t`Add passkey`}
					/>
				)}
				<div className="flex justify-end">
					<Button variant="ghost" size="sm" onClick={() => void signOut()}>
						{t`Sign out`}
					</Button>
				</div>
			</div>
		</main>
	);
}
