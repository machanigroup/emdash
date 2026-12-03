/**
 * Localized copy for system emails (invite, magic link / recovery, domain move).
 *
 * The email builders live in `@emdash-cms/auth`, which has no i18n
 * machinery — they take final display strings and fall back to English.
 * This module resolves those strings from the admin's Lingui catalogs
 * so the emails follow the site locale like the rest of the admin. It
 * is server-side only (called from EmDash core API routes).
 *
 * The return shapes mirror `InviteEmailStrings` / `MagicLinkEmailStrings`
 * in `@emdash-cms/auth` structurally; the types are duplicated here so
 * the admin package doesn't need a dependency on the auth package.
 */

import { setupI18n, type I18n, type MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { compileMessage } from "@lingui/message-utils/compileMessage";

import { ROLE_ENTRIES } from "../components/users/roleDefinitions.js";
import { loadMessages } from "./loadMessages.js";

/** Mirrors `InviteEmailStrings` in `@emdash-cms/auth`. */
export interface InviteEmailStrings {
	subject: string;
	textIntro: string;
	textLinkInstruction: string;
	htmlInstruction: string;
	buttonLabel: string;
	expiryNote: string;
}

/** Mirrors `MagicLinkEmailStrings` in `@emdash-cms/auth`. */
export interface MagicLinkEmailStrings {
	subject: string;
	textLinkInstruction: string;
	htmlInstruction: string;
	buttonLabel: string;
	expiryNote: string;
	ignoreNote: string;
}

/** Copy for the email that tells users the site moved to a new address. */
export interface DomainMoveEmailStrings {
	subject: string;
	intro: string;
	instruction: string;
	buttonLabel: string;
	passkeyNote: string;
}

/** Copy for the branded invitation email: someone invited to an organization or site, or added to one. */
export interface OrgInviteEmailStrings {
	subject: string;
	/** Hidden preview line that email apps show beside the subject. */
	preheader: string;
	heading: string;
	intro: string;
	roleLabel: string;
	/** The role's name. */
	role: string;
	/** Label above the list of companies the invitation gives access to. */
	companiesLabel: string;
	buttonLabel: string;
	signIn: string;
	/** Empty when the invitation doesn't expire. */
	expiry: string;
	linkFallback: string;
	footer: string;
}

/** Values the invitation email copy is written with. */
export interface OrgInviteEmailValues {
	/** The admin's name, such as "Machani Group". */
	brandName: string;
	/** The organization or site the person joins. */
	organizationName: string;
	/** Who sent the invitation; null when unknown. */
	inviterName: string | null;
	/** The role level, such as 30 for Author. */
	role: number;
	/** The address the email goes to, which the person signs in with. */
	email: string;
	/** The sign-in provider the admin uses, such as "Google"; null when there's a choice. */
	provider: string | null;
	/** The expiry date, already formatted; null when the email has no expiry (an existing account was added). */
	expiryDate: string | null;
	/** "invite" when the person accepts an invitation, "added" when their account was added directly. */
	kind: "invite" | "added";
	/** True for a test copy an admin sends themselves. */
	test?: boolean;
}

// Module-scope descriptors (msg) so Lingui extraction picks them up;
// resolved per call with the requested locale's catalog. The {siteName}
// placeholder is ICU MessageFormat, interpolated at resolve time.
const INVITE: Record<keyof InviteEmailStrings, MessageDescriptor> = {
	subject: msg({ message: "You've been invited to {siteName}" }),
	textIntro: msg({ message: "You've been invited to join {siteName}." }),
	textLinkInstruction: msg({ message: "Click this link to create your account:" }),
	htmlInstruction: msg({ message: "Click the button below to create your account:" }),
	buttonLabel: msg({ message: "Accept Invite" }),
	expiryNote: msg({ message: "This link expires in 7 days." }),
};

const MAGIC_LINK: Record<keyof MagicLinkEmailStrings, MessageDescriptor> = {
	subject: msg({ message: "Sign in to {siteName}" }),
	textLinkInstruction: msg({ message: "Click this link to sign in to {siteName}:" }),
	htmlInstruction: msg({ message: "Click the button below to sign in:" }),
	buttonLabel: msg({ message: "Sign in" }),
	expiryNote: msg({ message: "This link expires in 15 minutes." }),
	ignoreNote: msg({ message: "If you didn't request this, you can safely ignore this email." }),
};

const DOMAIN_MOVE: Record<keyof DomainMoveEmailStrings, MessageDescriptor> = {
	subject: msg({ message: "{siteName} has moved to {siteHost}" }),
	intro: msg({ message: "{siteName} is now at {siteHost}. Sign in there from now on." }),
	instruction: msg({ message: "Open the sign-in page at the new address:" }),
	buttonLabel: msg({ message: "Go to sign-in" }),
	passkeyNote: msg({
		message:
			"Passkeys from the old address don't work there. Sign in with an email link, then add a passkey in Security settings.",
	}),
};

const ORG_INVITE = {
	subjectInvite: msg({ message: "{inviterName} invited you to {organizationName}" }),
	subjectInviteNoInviter: msg({ message: "You're invited to {organizationName}" }),
	subjectAdded: msg({ message: "You've been added to {organizationName}" }),
	subjectTest: msg({ message: "Test: {subject}" }),
	preheader: msg({ message: "Join {organizationName} on {brandName} as {role}." }),
	preheaderSameName: msg({ message: "Join {organizationName} as {role}." }),
	headingInvite: msg({ message: "You're invited to {organizationName}" }),
	headingAdded: msg({ message: "You've been added to {organizationName}" }),
	introInvite: msg({
		message: "{inviterName} invited you to help manage {organizationName} on {brandName}.",
	}),
	introInviteNoInviter: msg({
		message: "You've been invited to help manage {organizationName} on {brandName}.",
	}),
	introAdded: msg({
		message: "{inviterName} added you to {organizationName} on {brandName}.",
	}),
	introAddedNoInviter: msg({ message: "You've been added to {organizationName} on {brandName}." }),
	introInviteSameName: msg({
		message: "{inviterName} invited you to help manage {organizationName}.",
	}),
	introInviteSameNameNoInviter: msg({
		message: "You've been invited to help manage {organizationName}.",
	}),
	roleLabel: msg({ message: "Your role" }),
	companiesLabel: msg({ message: "You'll work on" }),
	buttonInvite: msg({ message: "Accept invitation" }),
	buttonAdded: msg({ message: "Open {brandName}" }),
	signInProvider: msg({ message: "Sign in with {provider} using {email}." }),
	signInAny: msg({ message: "Sign in using {email}." }),
	expiry: msg({ message: "This invitation expires on {expiryDate}." }),
	linkFallback: msg({ message: "If the button doesn't work, copy this link into your browser:" }),
	footerInvite: msg({
		message:
			"This email was sent to {email} because of an invitation to {brandName}. If you weren't expecting it, you can ignore it.",
	}),
	footerAdded: msg({
		message:
			"This email was sent to {email} because you were added to {organizationName} on {brandName}.",
	}),
} satisfies Record<string, MessageDescriptor>;

const UNKNOWN_ROLE = msg`Unknown`;

/**
 * Build a standalone i18n instance for one resolution. The shared `i18n`
 * singleton holds the admin SPA's active locale; activating a different
 * locale on it server-side would race with the UI.
 */
async function i18nFor(locale: string): Promise<I18n> {
	// loadMessages falls back to the default (English) catalog for
	// unknown locales, so an unconfigured/garbage locale yields English.
	const messages = await loadMessages(locale);
	const i18n = setupI18n({ locale, messages: { [locale]: messages } });
	i18n.setMessagesCompiler(compileMessage);
	return i18n;
}

function resolver(i18n: I18n, values: Record<string, string>) {
	return (descriptor: MessageDescriptor): string =>
		i18n._(descriptor.id, values, { message: descriptor.message });
}

/** Localized copy for the invite email, in the given locale. */
export async function getInviteEmailStrings(
	locale: string,
	siteName: string,
): Promise<InviteEmailStrings> {
	const resolve = resolver(await i18nFor(locale), { siteName });
	return {
		subject: resolve(INVITE.subject),
		textIntro: resolve(INVITE.textIntro),
		textLinkInstruction: resolve(INVITE.textLinkInstruction),
		htmlInstruction: resolve(INVITE.htmlInstruction),
		buttonLabel: resolve(INVITE.buttonLabel),
		expiryNote: resolve(INVITE.expiryNote),
	};
}

/** Localized copy for the sign-in (magic link / recovery) email. */
export async function getMagicLinkEmailStrings(
	locale: string,
	siteName: string,
): Promise<MagicLinkEmailStrings> {
	const resolve = resolver(await i18nFor(locale), { siteName });
	return {
		subject: resolve(MAGIC_LINK.subject),
		textLinkInstruction: resolve(MAGIC_LINK.textLinkInstruction),
		htmlInstruction: resolve(MAGIC_LINK.htmlInstruction),
		buttonLabel: resolve(MAGIC_LINK.buttonLabel),
		expiryNote: resolve(MAGIC_LINK.expiryNote),
		ignoreNote: resolve(MAGIC_LINK.ignoreNote),
	};
}

/** Localized copy for the email announcing a move to `siteHost`. */
export async function getDomainMoveEmailStrings(
	locale: string,
	siteName: string,
	siteHost: string,
): Promise<DomainMoveEmailStrings> {
	const resolve = resolver(await i18nFor(locale), { siteName, siteHost });
	return {
		subject: resolve(DOMAIN_MOVE.subject),
		intro: resolve(DOMAIN_MOVE.intro),
		instruction: resolve(DOMAIN_MOVE.instruction),
		buttonLabel: resolve(DOMAIN_MOVE.buttonLabel),
		passkeyNote: resolve(DOMAIN_MOVE.passkeyNote),
	};
}

/** Localized copy for the branded invitation email, in the given locale. */
export async function getOrgInviteEmailStrings(
	locale: string,
	values: OrgInviteEmailValues,
): Promise<OrgInviteEmailStrings> {
	const i18n = await i18nFor(locale);
	const roleEntry = ROLE_ENTRIES.find((entry) => entry.value === values.role);
	const roleDescriptor = roleEntry?.label ?? UNKNOWN_ROLE;
	const role = i18n._(roleDescriptor.id, {}, { message: roleDescriptor.message });
	const resolve = resolver(i18n, {
		brandName: values.brandName,
		organizationName: values.organizationName,
		inviterName: values.inviterName ?? "",
		role,
		email: values.email,
		provider: values.provider ?? "",
		expiryDate: values.expiryDate ?? "",
	});
	const invite = values.kind === "invite";
	const sameName = values.organizationName === values.brandName;
	const named = values.inviterName !== null && values.inviterName !== "";
	let subject = invite
		? resolve(named ? ORG_INVITE.subjectInvite : ORG_INVITE.subjectInviteNoInviter)
		: resolve(ORG_INVITE.subjectAdded);
	if (values.test) {
		subject = i18n._(
			ORG_INVITE.subjectTest.id,
			{ subject },
			{ message: ORG_INVITE.subjectTest.message },
		);
	}
	return {
		subject,
		preheader: resolve(sameName ? ORG_INVITE.preheaderSameName : ORG_INVITE.preheader),
		heading: resolve(invite ? ORG_INVITE.headingInvite : ORG_INVITE.headingAdded),
		intro: invite
			? sameName
				? resolve(named ? ORG_INVITE.introInviteSameName : ORG_INVITE.introInviteSameNameNoInviter)
				: resolve(named ? ORG_INVITE.introInvite : ORG_INVITE.introInviteNoInviter)
			: resolve(named ? ORG_INVITE.introAdded : ORG_INVITE.introAddedNoInviter),
		roleLabel: resolve(ORG_INVITE.roleLabel),
		role,
		companiesLabel: resolve(ORG_INVITE.companiesLabel),
		buttonLabel: resolve(invite ? ORG_INVITE.buttonInvite : ORG_INVITE.buttonAdded),
		signIn: resolve(values.provider ? ORG_INVITE.signInProvider : ORG_INVITE.signInAny),
		expiry: values.expiryDate ? resolve(ORG_INVITE.expiry) : "",
		linkFallback: resolve(ORG_INVITE.linkFallback),
		footer: resolve(invite ? ORG_INVITE.footerInvite : ORG_INVITE.footerAdded),
	};
}
