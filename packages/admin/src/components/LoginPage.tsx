/**
 * Login Page - Standalone login page for the admin
 *
 * This component is NOT wrapped in the admin Shell.
 * It's a standalone page for authentication.
 *
 * Supports:
 * - Passkey authentication (always available)
 * - Pluggable auth providers (AT Protocol, GitHub, Google, etc.) when configured
 * - Magic link (email) when configured
 *
 * When external auth (e.g., Cloudflare Access) is configured, this page
 * redirects to the admin dashboard since authentication is handled externally.
 */

import { Button, Input, Loader } from "@cloudflare/kumo";
import { Trans, useLingui } from "@lingui/react/macro";
import { EnvelopeSimpleIcon, KeyIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import * as React from "react";

import { useAdminBranding } from "../lib/admin-branding-context";
import { apiFetch, fetchAuthMode } from "../lib/api";
import { useAuthProviderList } from "../lib/auth-provider-context";
import { sanitizeRedirectUrl } from "../lib/url";
import { ArrowPrev } from "./ArrowIcons.js";
import { PasskeyLogin } from "./auth/PasskeyLogin";
import { SignInDivider, SignInLayout, type SignInStory } from "./auth/SignInLayout.js";
import { BrandLogo } from "./Logo.js";
import { ProviderSignIn } from "./multisite/ProviderSignIn.js";

// ============================================================================
// Types
// ============================================================================

interface LoginPageProps {
	/** URL to redirect to after successful login */
	redirectUrl?: string;
}

type LoginView = "start" | "email" | "sent";

// ============================================================================
// Components
// ============================================================================

/** Asks the server to email a sign-in link. Resolves to an error message, or null once sent. */
async function requestMagicLink(email: string, fallback: string): Promise<string | null> {
	try {
		const response = await apiFetch("/_emdash/api/auth/magic-link/send", {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: email.trim().toLowerCase() }),
		});
		if (!response.ok) {
			const body: { error?: { message?: string } } = await response.json().catch(() => ({}));
			return body?.error?.message || fallback;
		}
		return null;
	} catch (err) {
		return err instanceof Error ? err.message : fallback;
	}
}

function BackButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
	return (
		<Button
			type="button"
			variant="ghost"
			className="w-full justify-center"
			icon={<ArrowPrev aria-hidden="true" />}
			onClick={onClick}
		>
			{children}
		</Button>
	);
}

interface MagicLinkFormProps {
	email: string;
	onEmailChange: (email: string) => void;
	onSent: () => void;
	onBack: () => void;
}

function MagicLinkForm({ email, onEmailChange, onSent, onBack }: MagicLinkFormProps) {
	const { t } = useLingui();
	const [isLoading, setIsLoading] = React.useState(false);
	const [error, setError] = React.useState<string | null>(null);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setError(null);
		setIsLoading(true);
		const failure = await requestMagicLink(email, t`Failed to send magic link`);
		setIsLoading(false);
		if (failure) setError(failure);
		else onSent();
	};

	return (
		<form onSubmit={handleSubmit} className="space-y-4">
			<Input
				dir="ltr"
				label={t`Email address`}
				type="email"
				value={email}
				onChange={(e) => onEmailChange(e.target.value)}
				placeholder="you@example.com"
				className={error ? "border-kumo-danger" : ""}
				disabled={isLoading}
				autoComplete="email"
				autoFocus
				required
			/>

			{error && (
				<div role="alert" className="rounded-lg bg-kumo-danger/10 p-3 text-sm text-kumo-danger">
					{error}
				</div>
			)}

			<Button
				type="submit"
				className="w-full justify-center"
				variant="primary"
				loading={isLoading}
				disabled={!email}
				icon={<EnvelopeSimpleIcon aria-hidden="true" />}
			>
				{isLoading ? t`Sending...` : t`Send sign-in link`}
			</Button>

			<BackButton onClick={onBack}>{t`Other ways to sign in`}</BackButton>
		</form>
	);
}

function MagicLinkSent({ email, onBack }: { email: string; onBack: () => void }) {
	const { t } = useLingui();
	const [isLoading, setIsLoading] = React.useState(false);
	const [notice, setNotice] = React.useState<{ ok: boolean; text: string } | null>(null);

	const resend = async () => {
		setIsLoading(true);
		setNotice(null);
		const failure = await requestMagicLink(email, t`Failed to send magic link`);
		setIsLoading(false);
		setNotice(failure ? { ok: false, text: failure } : { ok: true, text: t`Sent again.` });
	};

	return (
		<div className="space-y-6">
			<ol className="list-decimal space-y-2 ps-5 text-sm text-kumo-default marker:font-medium">
				<li>{t`Open the email we sent you.`}</li>
				<li>{t`Select the sign-in link. It works once, for 15 minutes.`}</li>
				<li>{t`The admin opens, signed in.`}</li>
			</ol>
			<p className="text-sm text-kumo-subtle">
				{t`Nothing after a few minutes? Check your spam folder, then send it again.`}
			</p>
			{notice && (
				<p
					role={notice.ok ? "status" : "alert"}
					className={notice.ok ? "text-sm text-kumo-success" : "text-sm text-kumo-danger"}
				>
					{notice.text}
				</p>
			)}
			<div className="space-y-3">
				<Button
					type="button"
					variant="outline"
					className="w-full justify-center"
					loading={isLoading}
					onClick={() => void resend()}
				>
					{t`Send it again`}
				</Button>
				<BackButton onClick={onBack}>{t`Use a different email`}</BackButton>
			</div>
		</div>
	);
}

// ============================================================================
// Main Component
// ============================================================================

export function LoginPage({ redirectUrl = "/_emdash/admin" }: LoginPageProps) {
	// Defense-in-depth: sanitize even if the caller already validated
	const safeRedirectUrl = sanitizeRedirectUrl(redirectUrl);
	const { t } = useLingui();
	const { logo: brandLogo, siteName: brandSiteName } = useAdminBranding();
	const [view, setView] = React.useState<LoginView>("start");
	const [email, setEmail] = React.useState("");
	const [urlError, setUrlError] = React.useState<{ title: string; message: string } | null>(null);
	const [activeProvider, setActiveProvider] = React.useState<string | null>(null);

	// Auth provider components from virtual module (via context)
	const authProviderList = useAuthProviderList();

	// Fetch auth mode from public endpoint (works without authentication)
	const { data: authInfo, isLoading: authModeLoading } = useQuery({
		queryKey: ["authMode"],
		queryFn: fetchAuthMode,
	});

	// Redirect to admin when using external auth (authentication is handled externally)
	React.useEffect(() => {
		if (authInfo?.authMode && authInfo.authMode !== "passkey") {
			window.location.href = safeRedirectUrl;
		}
	}, [authInfo, safeRedirectUrl]);

	/** What a failed sign-in means for the person, by the error code the server sends back. */
	const signInErrorMessage = (code: string): string | undefined => {
		switch (code) {
			case "signup_not_allowed":
				return t`Check that you chose the account your invitation was sent to, or ask your administrator to invite you.`;
			case "invite_email_mismatch":
				return t`This invitation was sent to a different email address. Sign in with the account it was sent to.`;
			case "invite_invalid":
				return t`This invitation link has expired or was already used. If your invitation is still pending, sign in below; otherwise ask for a new one.`;
			case "user_not_found":
				return t`Your account no longer exists. Ask your administrator to invite you again.`;
			case "oauth_denied":
				return t`Sign-in was cancelled. Try again when you're ready.`;
			case "invalid_state":
				return t`Your sign-in took too long. Please try again.`;
			default:
				return undefined;
		}
	};

	const signInErrorTitle = (code: string): string =>
		code === "signup_not_allowed"
			? t`There's no invitation for that account`
			: t`Sign-in didn't finish`;

	// Check for error in URL (from OAuth/provider redirect)
	React.useEffect(() => {
		const params = new URLSearchParams(window.location.search);
		const error = params.get("error");
		const message = params.get("message");

		if (error) {
			setUrlError({
				title: signInErrorTitle(error),
				message: signInErrorMessage(error) ?? (message || t`Authentication error: ${error}`),
			});
			// Clean up URL
			window.history.replaceState({}, "", window.location.pathname);
		}
	}, []);

	const handleSuccess = () => {
		// Redirect after successful login
		window.location.href = safeRedirectUrl;
	};

	// All providers with a LoginButton show as buttons
	const buttonProviders = authProviderList.filter((p) => p.LoginButton);

	const activeProviderEntry = activeProvider
		? authProviderList.find((p) => p.id === activeProvider)
		: undefined;

	const story: SignInStory = {
		shared: !!authInfo?.providersOnly,
		sites: authInfo?.sites,
		provider: buttonProviders.length === 1 ? buttonProviders[0]!.label : undefined,
	};

	// Show loading state while checking auth mode
	if (authModeLoading || (authInfo?.authMode && authInfo.authMode !== "passkey")) {
		return (
			<div className="min-h-screen flex items-center justify-center bg-kumo-base p-4">
				<div className="flex flex-col items-center">
					<BrandLogo logoUrl={brandLogo} siteName={brandSiteName} className="h-10 mb-4" />
					<Loader />
				</div>
			</div>
		);
	}

	if (authInfo?.providersOnly) {
		return (
			<ProviderSignIn
				title={t`Sign in`}
				description={t`Use the account your invitation was sent to.`}
				error={urlError?.message}
				errorTitle={urlError?.title}
				story={story}
			/>
		);
	}

	const signupLink = authInfo?.signupEnabled ? (
		<p className="mt-6 text-center text-sm text-kumo-subtle">
			<Trans>
				Don't have an account?{" "}
				<Link to="/signup" className="text-kumo-link hover:underline font-medium">
					Sign up
				</Link>
			</Trans>
		</p>
	) : undefined;

	if (view === "email") {
		return (
			<SignInLayout
				title={t`Email me a sign-in link`}
				description={t`We'll send a link that signs you in without a password. It works once and expires in 15 minutes.`}
				story={story}
				footer={signupLink}
			>
				<MagicLinkForm
					email={email}
					onEmailChange={setEmail}
					onSent={() => setView("sent")}
					onBack={() => setView("start")}
				/>
			</SignInLayout>
		);
	}

	if (view === "sent") {
		return (
			<SignInLayout
				title={t`Check your email`}
				description={
					<Trans>
						If an account exists for{" "}
						<span dir="ltr" className="font-medium text-kumo-default break-all">
							{email}
						</span>
						, we've sent a sign-in link.
					</Trans>
				}
				story={story}
			>
				<MagicLinkSent email={email} onBack={() => setView("email")} />
			</SignInLayout>
		);
	}

	if (activeProviderEntry?.LoginForm) {
		const Form = activeProviderEntry.LoginForm;
		const LoginHelp = activeProviderEntry.loginHelp;
		return (
			<SignInLayout
				title={t`Sign in with ${activeProviderEntry.label ?? activeProvider}`}
				description={
					LoginHelp ? typeof LoginHelp === "string" ? LoginHelp : <LoginHelp /> : undefined
				}
				story={story}
			>
				<div className="space-y-4">
					<Form />
					<BackButton
						onClick={() => setActiveProvider(null)}
					>{t`Other ways to sign in`}</BackButton>
				</div>
			</SignInLayout>
		);
	}

	return (
		<SignInLayout
			title={t`Sign in`}
			description={
				buttonProviders.length > 0
					? t`Use the account your invitation was sent to.`
					: t`Use your passkey, or get a sign-in link by email.`
			}
			error={urlError?.message}
			errorTitle={urlError?.title}
			story={story}
			footer={signupLink}
		>
			<div className="space-y-4">
				{buttonProviders.length > 0 && (
					<>
						<div className="grid gap-3">
							{buttonProviders.map((provider) => {
								const Btn = provider.LoginButton!;
								const hasForm = !!provider.LoginForm;
								const selectProvider = () => setActiveProvider(provider.id);
								const name = provider.label;
								return (
									<div key={provider.id} onClick={hasForm ? selectProvider : undefined}>
										<Btn label={hasForm ? undefined : t`Continue with ${name}`} />
									</div>
								);
							})}
						</div>
						<SignInDivider />
					</>
				)}

				<div className="grid gap-3">
					<Button
						variant="outline"
						className="w-full justify-center"
						type="button"
						icon={<EnvelopeSimpleIcon aria-hidden="true" />}
						onClick={() => setView("email")}
					>
						{t`Email me a sign-in link`}
					</Button>

					<PasskeyLogin
						optionsEndpoint="/_emdash/api/auth/passkey/options"
						verifyEndpoint="/_emdash/api/auth/passkey/verify"
						onSuccess={handleSuccess}
						buttonText={t`Use a passkey`}
						variant="outline"
						showHelp={false}
						icon={<KeyIcon aria-hidden="true" />}
					/>
				</div>

				<p className="text-xs text-pretty text-kumo-subtle">
					{buttonProviders.length > 0
						? t`Your provider confirms who you are and sends you back here. We never see your password.`
						: t`A passkey uses your device's fingerprint, face, screen lock or security key.`}
				</p>
			</div>
		</SignInLayout>
	);
}
