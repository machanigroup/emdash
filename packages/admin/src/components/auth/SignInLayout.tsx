/**
 * The frame of the sign-in screens: the logo tile, a heading, a card holding
 * the sign-in controls, and the language selector.
 */

import { Select } from "@cloudflare/kumo";
import { useLingui } from "@lingui/react/macro";
import * as React from "react";

import { useAdminBranding } from "../../lib/admin-branding-context";
import { SUPPORTED_LOCALES } from "../../locales/index.js";
import { useLocale } from "../../locales/useLocale.js";
import { SignInLogo } from "../Logo.js";

/** Lets someone who isn't signed in yet pick the admin's language. Hidden when only one is available. */
export function SignInLanguageSelect() {
	const { t } = useLingui();
	const { locale, setLocale } = useLocale();
	if (SUPPORTED_LOCALES.length < 2) return null;
	return (
		<div className="mt-6 flex justify-center">
			<Select
				aria-label={t`Language`}
				className="w-48"
				value={locale}
				onValueChange={(v) => v && setLocale(v)}
				items={Object.fromEntries(SUPPORTED_LOCALES.map((l) => [l.code, l.label]))}
			/>
		</div>
	);
}

export function SignInLayout({
	title,
	description,
	error,
	children,
	footer,
}: {
	title: string;
	description?: React.ReactNode;
	error?: React.ReactNode;
	children: React.ReactNode;
	/** Shown under the card, above the language selector. */
	footer?: React.ReactNode;
}) {
	const { logo, siteName, loginLogos } = useAdminBranding();

	return (
		<main className="flex min-h-screen items-center justify-center bg-kumo-base p-4">
			<div className="w-full max-w-md">
				<div className="mb-8 text-center">
					<SignInLogo logoUrl={logo} siteName={siteName} logos={loginLogos} tile />
					<h1 className="text-2xl font-semibold text-kumo-default">{title}</h1>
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
				<div className="rounded-lg border bg-kumo-base p-6 shadow-sm">{children}</div>
				{footer}
				<SignInLanguageSelect />
			</div>
		</main>
	);
}
