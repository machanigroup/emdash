/**
 * Sign-in card for the shared admin of a multi-site deployment, where people
 * sign in only through the configured providers, such as Google.
 */

import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { useAdminBranding } from "../../lib/admin-branding-context";
import { useAuthProviderList } from "../../lib/auth-provider-context";
import { cn } from "../../lib/utils";
import { SignInLogo } from "../Logo.js";

export function ProviderSignIn({
	title,
	titleHidden = false,
	description,
	error,
}: {
	title: string;
	/** Keeps the title as the page heading for screen readers without showing it. */
	titleHidden?: boolean;
	description?: React.ReactNode;
	error?: string | null;
}) {
	const { t } = useLingui();
	const { logo, siteName, loginLogos } = useAdminBranding();
	const providers = useAuthProviderList().filter((provider) => provider.LoginButton);

	return (
		<div className="flex min-h-screen items-center justify-center bg-kumo-base p-4">
			<div className="w-full max-w-sm">
				<div className="mb-8 text-center">
					<SignInLogo
						logoUrl={logo}
						siteName={siteName}
						logos={loginLogos}
						className="mx-auto mb-2 h-10"
					/>
					<h1 className={cn("text-2xl font-semibold text-kumo-default", titleHidden && "sr-only")}>
						{title}
					</h1>
					{description && <p className="mt-2 text-sm text-kumo-subtle">{description}</p>}
				</div>
				{error && (
					<div
						role="alert"
						className="mb-6 rounded-lg border border-kumo-danger/20 bg-kumo-danger/10 p-4 text-sm text-kumo-danger"
					>
						{error}
					</div>
				)}
				<div className="rounded-xl border bg-kumo-base p-6 shadow-sm">
					{providers.length > 0 ? (
						<div className="grid gap-3">
							{providers.map((provider) => {
								const Button = provider.LoginButton!;
								return <Button key={provider.id} />;
							})}
						</div>
					) : (
						<p className="text-sm text-kumo-subtle">
							{t`No sign-in provider is configured. Add one to authProviders in the EmDash config.`}
						</p>
					)}
				</div>
			</div>
		</div>
	);
}
