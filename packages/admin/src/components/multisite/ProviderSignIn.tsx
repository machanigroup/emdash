/**
 * Sign-in for the shared admin of a multi-site deployment, where people
 * sign in only through the configured providers, such as Google.
 */

import { useLingui } from "@lingui/react/macro";
import type * as React from "react";

import { useAuthProviderList } from "../../lib/auth-provider-context";
import { SignInLayout, type SignInStory } from "../auth/SignInLayout.js";

export function ProviderSignIn({
	title,
	description,
	error,
	errorTitle,
	story,
}: {
	title: string;
	description?: React.ReactNode;
	error?: string | null;
	errorTitle?: string;
	story?: SignInStory;
}) {
	const { t } = useLingui();
	const providers = useAuthProviderList().filter((provider) => provider.LoginButton);
	const provider = providers.length === 1 ? providers[0]!.label : undefined;

	return (
		<SignInLayout
			title={title}
			description={description}
			error={error}
			errorTitle={errorTitle}
			story={{ provider, ...story }}
		>
			{providers.length > 0 ? (
				<div className="space-y-4">
					<div className="grid gap-3">
						{providers.map((entry) => {
							const Button = entry.LoginButton!;
							const name = entry.label;
							return <Button key={entry.id} label={t`Continue with ${name}`} />;
						})}
					</div>
					<p className="text-xs text-pretty text-kumo-subtle">
						{provider
							? t`${provider} confirms who you are and sends you back here. We never see your ${provider} password.`
							: t`Your provider confirms who you are and sends you back here. We never see your password.`}
					</p>
				</div>
			) : (
				<p className="text-sm text-kumo-subtle">
					{t`No sign-in provider is configured. Add one to authProviders in the EmDash config.`}
				</p>
			)}
		</SignInLayout>
	);
}
