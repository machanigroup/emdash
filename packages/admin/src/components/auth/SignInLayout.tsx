/**
 * The frame of the sign-in screens: a side panel saying what this admin is,
 * who it is for and what happens when you sign in, and the sign-in itself on
 * the right. On phones the panel folds into a short header above the form.
 * Every screen ends with the help contact, the copyright and the build.
 */

import { Select } from "@cloudflare/kumo";
import { Trans, useLingui } from "@lingui/react/macro";
import * as React from "react";

import { useAdminBranding } from "../../lib/admin-branding-context";
import { ADMIN_BUILD } from "../../lib/admin-build.js";
import { isSafeHelpHref, signInBuildText } from "../../lib/sign-in-footer.js";
import { cn } from "../../lib/utils";
import { SUPPORTED_LOCALES } from "../../locales/index.js";
import { useLocale } from "../../locales/useLocale.js";
import { SignInLogo } from "../Logo.js";

/** What the side panel can say about this admin. */
export interface SignInStory {
	/** Names of the websites edited here, on a shared admin. */
	sites?: string[];
	/** The sign-in provider people use first, such as "Google". */
	provider?: string;
	/** Whether this is the shared admin of several websites, even before any is listed. */
	shared?: boolean;
}

/** From this width the side panel shows; narrower screens get a short header instead (Tailwind's `lg`). */
const WIDE_QUERY = "(min-width: 1024px)";

function useIsWide(): boolean {
	const subscribe = React.useCallback((callback: () => void) => {
		const mql = window.matchMedia(WIDE_QUERY);
		mql.addEventListener("change", callback);
		return () => mql.removeEventListener("change", callback);
	}, []);
	return React.useSyncExternalStore(
		subscribe,
		() => window.matchMedia(WIDE_QUERY).matches,
		() => false,
	);
}

const LINK_CLASS =
	"rounded-sm font-medium text-kumo-link underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-kumo-brand";

/** Lets someone who isn't signed in yet pick the admin's language. Hidden when only one is available. */
export function SignInLanguageSelect() {
	const { t } = useLingui();
	const { locale, setLocale } = useLocale();
	if (SUPPORTED_LOCALES.length < 2) return null;
	return (
		<div className="mt-8 flex justify-center">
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

function useStoryText(story: SignInStory | undefined) {
	const { t } = useLingui();
	const { copyright } = useAdminBranding();
	const shared = !!story?.shared || !!story?.sites?.length;
	const provider = story?.provider;

	const statement = shared
		? t`Every company's website, written and published in one place.`
		: t`This website's pages, posts and media, written and published in one place.`;
	const lead = shared
		? copyright
			? t`For staff of ${copyright} companies who look after their website's pages, news, projects and photos. Invitation only.`
			: t`For the people who look after these websites' pages, news, projects and photos. Invitation only.`
		: t`For the people who look after this website. Invitation only.`;
	const steps = [
		provider
			? {
					title: t`Continue with ${provider}`,
					body: t`Choose the account your invitation was sent to on ${provider}'s page.`,
				}
			: {
					title: t`Choose how to sign in`,
					body: t`Use the email address or passkey your invitation was sent to.`,
				},
		provider
			? {
					title: t`Come back signed in`,
					body: t`${provider} confirms it's you and returns you here. No new password.`,
				}
			: {
					title: t`Come back signed in`,
					body: t`Your sign-in is confirmed and you return here. No new password.`,
				},
		shared
			? {
					title: t`Edit your sites`,
					body: t`You see the websites you have been given, and nothing else.`,
				}
			: {
					title: t`Edit the site`,
					body: t`You see what your role lets you edit, and nothing else.`,
				},
	];
	return { statement, lead, steps };
}

function SidePanel({ story }: { story?: SignInStory }) {
	const { t } = useLingui();
	const { logo, siteName, loginLogos } = useAdminBranding();
	const { statement, lead, steps } = useStoryText(story);
	const sites = story?.sites ?? [];

	return (
		<aside
			aria-label={t`About this admin`}
			data-testid="sign-in-story"
			className="m-3 flex min-h-0 w-[min(44%,40rem)] shrink-0 flex-col justify-between gap-10 overflow-y-auto rounded-2xl bg-kumo-tint p-10 xl:p-14"
		>
			<div>
				<SignInLogo
					logoUrl={logo}
					siteName={siteName}
					logos={loginLogos}
					className="h-10"
					tileClassName="size-16 shadow-sm"
				/>
				<p className="mt-10 text-sm font-medium text-kumo-link">{siteName ?? "EmDash"}</p>
				<p className="mt-3 max-w-[22ch] text-4xl font-semibold leading-tight tracking-tight text-balance text-kumo-default xl:text-5xl">
					{statement}
				</p>
				<p className="mt-5 max-w-prose text-base text-pretty text-kumo-subtle">{lead}</p>
				<p className="mt-10 text-sm font-medium text-kumo-default">{t`What happens when you sign in`}</p>
				<ol className="mt-4 space-y-4">
					{steps.map((step, index) => (
						<li key={step.title} className="flex gap-3">
							<span
								aria-hidden="true"
								className="flex size-6 shrink-0 items-center justify-center rounded-full border border-kumo-line bg-kumo-base text-xs font-medium text-kumo-default"
							>
								{index + 1}
							</span>
							<div>
								<p className="text-sm font-medium text-kumo-default">{step.title}</p>
								<p className="text-sm text-kumo-subtle">{step.body}</p>
							</div>
						</li>
					))}
				</ol>
			</div>
			{sites.length > 0 && (
				<div>
					<p className="text-sm font-medium text-kumo-default">{t`Websites edited here`}</p>
					<ul className="mt-2 flex flex-wrap gap-2" data-testid="sign-in-sites">
						{sites.map((name) => (
							<li
								key={name}
								className="rounded-full border border-kumo-line bg-kumo-base px-3 py-1 text-xs text-kumo-default"
							>
								{name}
							</li>
						))}
					</ul>
				</div>
			)}
		</aside>
	);
}

/** The short header phones show in place of the side panel. */
function PhoneHeader({ story }: { story?: SignInStory }) {
	const { logo, siteName, loginLogos } = useAdminBranding();
	const { lead } = useStoryText(story);
	return (
		<div className="mb-8" data-testid="sign-in-phone-header">
			<SignInLogo
				logoUrl={logo}
				siteName={siteName}
				logos={loginLogos}
				className="h-9"
				tileClassName="size-12 shadow-sm"
			/>
			<p className="mt-4 text-sm font-medium text-kumo-link">{siteName ?? "EmDash"}</p>
			<p className="mt-1 text-sm text-pretty text-kumo-subtle">{lead}</p>
		</div>
	);
}

/** "Can't sign in?" with the configured contact. */
export function SignInHelp() {
	const { helpContact } = useAdminBranding();
	const label = helpContact?.label?.trim();
	if (!label) return null;
	const contact = isSafeHelpHref(helpContact?.href) ? (
		<a href={helpContact.href} className={LINK_CLASS}>
			{label}
		</a>
	) : (
		<span className="font-medium text-kumo-default">{label}</span>
	);
	return (
		<p className="flex gap-2 text-sm text-pretty text-kumo-subtle" data-testid="sign-in-help">
			<svg
				aria-hidden="true"
				viewBox="0 0 24 24"
				className="mt-0.5 size-4 shrink-0 fill-none stroke-current stroke-[1.75]"
			>
				<circle cx="12" cy="12" r="9" />
				<path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5V14M12 17.5v.01" />
			</svg>
			<span>
				<Trans>
					Can't sign in? {contact} with your name, your company and the email address you tried.
				</Trans>
			</span>
		</p>
	);
}

/** The copyright and the build, at the foot of every sign-in screen; the build sits bottom-right. */
export function SignInFooter() {
	const { t } = useLingui();
	const { copyright } = useAdminBranding();
	const year = new Date().getFullYear();
	const build = signInBuildText(ADMIN_BUILD);
	return (
		<footer className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1 text-xs text-kumo-subtle">
			{copyright ? (
				<p data-testid="sign-in-copyright">{t`© ${year} ${copyright}. All rights reserved.`}</p>
			) : (
				<span />
			)}
			<p className="ms-auto tabular-nums" dir="ltr" data-testid="sign-in-version">
				{t`Version ${build}`}
			</p>
		</footer>
	);
}

/** A sign-in alert: a short title and what to do next. */
export function SignInAlert({ title, children }: { title?: string; children: React.ReactNode }) {
	return (
		<div
			role="alert"
			className="mb-6 flex gap-3 rounded-xl border border-kumo-danger/30 bg-kumo-danger/10 p-4 text-sm text-kumo-default"
		>
			<svg
				aria-hidden="true"
				viewBox="0 0 24 24"
				className="mt-0.5 size-4 shrink-0 fill-none stroke-kumo-danger stroke-2"
			>
				<circle cx="12" cy="12" r="9" />
				<path d="M12 7.5v5.5M12 16.5v.01" />
			</svg>
			<div className="min-w-0">
				{title && <p className="font-semibold">{title}</p>}
				<div className={cn(title && "mt-1", "text-pretty break-words")}>{children}</div>
			</div>
		</div>
	);
}

export function SignInLayout({
	title,
	description,
	error,
	errorTitle,
	children,
	footer,
	story,
}: {
	title: string;
	description?: React.ReactNode;
	error?: React.ReactNode;
	/** A short heading for `error`. */
	errorTitle?: string;
	children: React.ReactNode;
	/** Shown under the sign-in controls, above the language selector. */
	footer?: React.ReactNode;
	story?: SignInStory;
}) {
	const wide = useIsWide();
	return (
		<div className="flex min-h-dvh bg-kumo-base text-kumo-default lg:h-dvh">
			{wide && <SidePanel story={story} />}
			<div className="flex min-h-0 min-w-0 flex-1 flex-col lg:overflow-y-auto">
				<main className="flex flex-1 items-center justify-center px-6 pt-10 pb-8 sm:px-10">
					<div className="w-full max-w-sm">
						{!wide && <PhoneHeader story={story} />}
						<h1 className="text-3xl font-semibold tracking-tight text-balance text-kumo-default">
							{title}
						</h1>
						{description && (
							<div className="mt-3 text-base text-pretty text-kumo-subtle">{description}</div>
						)}
						<div className="mt-8">
							{error && <SignInAlert title={errorTitle}>{error}</SignInAlert>}
							{children}
						</div>
						{footer}
						<SignInLanguageSelect />
					</div>
				</main>
				<div className="mx-auto flex w-full max-w-3xl flex-col gap-6 px-6 pb-5 sm:px-10">
					<div className="mx-auto w-full max-w-sm">
						<SignInHelp />
					</div>
					<SignInFooter />
				</div>
			</div>
		</div>
	);
}

/** The "or" between the main way to sign in and the others. */
export function SignInDivider() {
	const { t } = useLingui();
	return (
		<div className="flex items-center gap-3 text-xs text-kumo-subtle" role="separator">
			<span className="h-px flex-1 bg-kumo-line" />
			<span>{t`or`}</span>
			<span className="h-px flex-1 bg-kumo-line" />
		</div>
	);
}
