/**
 * Sign-in card for the shared admin of a multi-site deployment, where people
 * sign in only through the configured providers, such as Google.
 */

import { useLingui } from "@lingui/react/macro";
import type * as React from "react";

import { useAuthProviderList } from "../../lib/auth-provider-context";
import { SignInLayout } from "../auth/SignInLayout.js";

export function ProviderSignIn({
	title,
	description,
	error,
}: {
	title: string;
	description?: React.ReactNode;
	error?: string | null;
}) {
	const { t } = useLingui();
	const providers = useAuthProviderList().filter((provider) => provider.LoginButton);

	return (
		<SignInLayout title={title} description={description} error={error}>
			{providers.length > 0 ? (
				<div className="grid gap-3">
					{providers.map((provider) => {
						const Button = provider.LoginButton!;
						const name = provider.label;
						return <Button key={provider.id} label={t`Continue with ${name}`} />;
					})}
				</div>
			) : (
				<p className="text-sm text-kumo-subtle">
					{t`No sign-in provider is configured. Add one to authProviders in the EmDash config.`}
				</p>
			)}
		</SignInLayout>
	);
}
