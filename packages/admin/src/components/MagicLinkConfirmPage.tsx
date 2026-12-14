/**
 * Standalone magic link confirmation page (not wrapped in admin Shell).
 * The token is only used when the recipient presses Continue.
 */

import { Button } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { apiFetch } from "../lib/api.js";
import { ArrowPrev } from "./ArrowIcons.js";
import { SignInLayout } from "./auth/SignInLayout.js";
import { RouterLinkButton } from "./RouterLinkButton.js";

interface MagicLinkConfirmPageProps {
	token: string | null;
	redirectUrl: string;
}

export function MagicLinkConfirmPage({ token, redirectUrl }: MagicLinkConfirmPageProps) {
	const { t } = useLingui();
	const [isLoading, setIsLoading] = React.useState(false);
	const [errorCode, setErrorCode] = React.useState<string | null>(token ? null : "INVALID_TOKEN");

	const handleContinue = async () => {
		if (!token) return;
		setIsLoading(true);
		setErrorCode(null);
		try {
			const response = await apiFetch("/_emdash/api/auth/magic-link/verify", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ token }),
			});
			if (response.ok) {
				window.history.replaceState({}, "", window.location.pathname);
				window.location.href = redirectUrl;
				return;
			}
			const body: { error?: { code?: string } } = await response.json().catch(() => ({}));
			setErrorCode(body.error?.code ?? "UNKNOWN_ERROR");
		} catch {
			setErrorCode("UNKNOWN_ERROR");
		}
		setIsLoading(false);
	};

	const errorMessage =
		errorCode === "TOKEN_EXPIRED"
			? t`This sign-in link has expired. Request a new one from the login page.`
			: errorCode === "INVALID_TOKEN" || errorCode === "USER_NOT_FOUND"
				? t`This sign-in link is invalid or has already been used. Request a new one from the login page.`
				: errorCode === "SESSION_UNAVAILABLE"
					? t`This site has no session storage configured, so sign-in cannot complete. Ask the site administrator to set session.driver in astro.config.mjs.`
					: t`Signing in failed. Please try again.`;

	return (
		<SignInLayout
			title={t`Finish signing in`}
			description={
				errorCode ? undefined : t`Continue to finish signing in. The link works only once.`
			}
			error={errorCode ? errorMessage : undefined}
			errorTitle={errorCode ? t`This link can't sign you in` : undefined}
		>
			<div className="space-y-4">
				{token && (errorCode === null || errorCode === "UNKNOWN_ERROR") && (
					<Button
						className="w-full justify-center"
						variant="primary"
						onClick={handleContinue}
						loading={isLoading}
					>
						{t`Continue`}
					</Button>
				)}
				{!errorCode && (
					<p className="text-xs text-pretty text-kumo-subtle">
						{t`If you didn't ask for this link, close this page. Nobody can sign in without your email.`}
					</p>
				)}
				<RouterLinkButton
					to="/login"
					activeOptions={{ exact: true }}
					variant="ghost"
					className="w-full justify-center"
					icon={<ArrowPrev aria-hidden="true" />}
				>
					{t`Back to login`}
				</RouterLinkButton>
			</div>
		</SignInLayout>
	);
}
