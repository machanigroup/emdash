/**
 * The branded invitation email: one message per person, with an HTML part built from tables and inline styles so it
 * renders in Gmail, Outlook and Apple Mail, in light and dark mode, and a plain-text part. Every value written into the
 * HTML is escaped. The email loads nothing but the logos it shows.
 */

import { getLocaleDir } from "@emdash-cms/admin/locales/config";
import {
	getOrgInviteEmailStrings,
	type OrgInviteEmailStrings,
	type OrgInviteEmailValues,
} from "@emdash-cms/admin/locales/emails";
import type { EmailMessage } from "@emdash-cms/auth";

import type { EmDashConfig } from "../astro/integration/runtime.js";

/** The admin's branding, as the email shows it. */
export interface InviteEmailBrand {
	name: string;
	/** Absolute URL of a PNG, JPEG or GIF logo; null shows the name instead. */
	logoUrl: string | null;
	/** Hex colour of the button and links; null uses a neutral blue. */
	accentColor: string | null;
	/** The admin's address, named in the footer. */
	homeUrl: string;
}

/** A company (site) the invitation gives access to. */
export interface InviteEmailCompany {
	name: string;
	/** Absolute URL of a PNG, JPEG or GIF logo, or null. */
	logoUrl: string | null;
}

export interface InviteEmailInput {
	to: string;
	/** Where the button goes: the invitation link, or the admin for someone who was added. */
	url: string;
	locale: string;
	brand: InviteEmailBrand;
	companies: InviteEmailCompany[];
	strings: OrgInviteEmailStrings;
}

const DEFAULT_ACCENT = "#2563eb";
const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const RASTER_IMAGE = /\.(png|jpe?g|gif)$/i;

const ESCAPES: Record<string, string> = {
	"&": "&#38;",
	"<": "&#60;",
	">": "&#62;",
	'"': "&#34;",
	"'": "&#39;",
};

/** Escapes text for HTML element content and quoted attribute values. */
export function escapeEmailHtml(value: string): string {
	return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** The URL when it is absolute http or https, otherwise null. */
function httpUrl(value: string | null | undefined, base?: string): string | null {
	if (!value) return null;
	try {
		const url = new URL(value, base);
		return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
	} catch {
		return null;
	}
}

/** The logo's absolute URL when email apps can show it: Gmail and Outlook don't show SVG. */
export function emailImageUrl(value: string | null | undefined, base?: string): string | null {
	const url = httpUrl(value, base);
	if (!url) return null;
	return RASTER_IMAGE.test(new URL(url).pathname) ? url : null;
}

function expandHex(color: string): string {
	const hex = color.slice(1);
	return hex.length === 3
		? hex
				.split("")
				.map((char) => char + char)
				.join("")
		: hex;
}

function channels(color: string): [number, number, number] {
	const hex = expandHex(color);
	const channel = (offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16);
	return [channel(0), channel(2), channel(4)];
}

function linear(value: number): number {
	const c = value / 255;
	return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(color: string): number {
	const [r, g, b] = channels(color);
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** White text on the accent when that reads well enough, otherwise near-black. */
function textOn(color: string): string {
	const contrastWithWhite = 1.05 / (luminance(color) + 0.05);
	return contrastWithWhite >= 4.5 ? "#ffffff" : "#111827";
}

/** The accent mixed with white, for links on a dark background. */
function lighten(color: string, amount: number): string {
	return `#${channels(color)
		.map((value) =>
			Math.round(value + (255 - value) * amount)
				.toString(16)
				.padStart(2, "0"),
		)
		.join("")}`;
}

/** The admin's branding from the deployment config, with the logo made absolute against `origin`. */
export function inviteEmailBrand(
	config: Pick<EmDashConfig, "admin">,
	origin: string,
	fallbackName: string,
): InviteEmailBrand {
	const admin = config.admin;
	const accent = admin?.accentColor;
	return {
		name: admin?.siteName || fallbackName,
		logoUrl: emailImageUrl(admin?.emailLogo ?? admin?.logo, origin),
		accentColor: accent && HEX_COLOR.test(accent) ? accent : null,
		homeUrl: httpUrl("/_emdash/admin", origin) ?? origin,
	};
}

/** The one sign-in provider the admin offers, such as "Google", or null when it offers none or several. */
export function inviteEmailProvider(config: Pick<EmDashConfig, "authProviders">): string | null {
	const providers = config.authProviders ?? [];
	return providers.length === 1 ? (providers[0]?.label ?? null) : null;
}

/** The expiry date as the email writes it, in UTC. */
export function formatInviteExpiry(expiresAt: Date | string, locale: string): string {
	const date = typeof expiresAt === "string" ? new Date(expiresAt) : expiresAt;
	try {
		return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(date);
	} catch {
		return new Intl.DateTimeFormat("en", { dateStyle: "long", timeZone: "UTC" }).format(date);
	}
}

/** Writes the strings for `values` in `locale` and renders the email. */
export async function composeInviteEmail(input: {
	to: string;
	url: string;
	locale: string;
	brand: InviteEmailBrand;
	companies: InviteEmailCompany[];
	values: Omit<OrgInviteEmailValues, "brandName" | "email" | "expiryDate"> & {
		expiresAt: Date | string | null;
	};
}): Promise<EmailMessage> {
	const { expiresAt, ...values } = input.values;
	const strings = await getOrgInviteEmailStrings(input.locale, {
		...values,
		brandName: input.brand.name,
		email: input.to,
		expiryDate: expiresAt ? formatInviteExpiry(expiresAt, input.locale) : null,
	});
	return renderInviteEmail({ ...input, strings });
}

/** The invitation email for one person. */
export function renderInviteEmail(input: InviteEmailInput): EmailMessage {
	const { strings, brand } = input;
	const url = httpUrl(input.url);
	if (!url) throw new Error("The invitation link must be an http or https URL");
	const dir = getLocaleDir(input.locale);
	const align = dir === "rtl" ? "right" : "left";
	const accent = brand.accentColor ?? DEFAULT_ACCENT;
	const accentText = textOn(accent);
	const darkLink = lighten(accent, 0.55);
	const lightLink = luminance(accent) > 0.4 ? "#1f2937" : accent;
	const e = escapeEmailHtml;
	const font =
		"-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
	const homeHost = (() => {
		try {
			return new URL(brand.homeUrl).host;
		} catch {
			return brand.homeUrl;
		}
	})();
	const signIn = e(strings.signIn).replace(
		e(input.to),
		`<strong class="em-text" style="color:#111827;">${e(input.to)}</strong>`,
	);

	const header = brand.logoUrl
		? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td class="em-logo" style="background-color:#ffffff;border-radius:8px;padding:8px 10px;"><img src="${e(brand.logoUrl)}" alt="${e(brand.name)}" height="40" style="display:block;height:40px;width:auto;max-width:240px;border:0;outline:none;text-decoration:none;"></td></tr></table>`
		: `<span class="em-text" style="font-family:${font};font-size:20px;font-weight:700;color:#111827;">${e(brand.name)}</span>`;

	const companies = input.companies.length
		? `<tr><td class="em-muted" style="padding:16px 0 6px;font-family:${font};font-size:13px;line-height:18px;color:#4b5563;text-transform:uppercase;letter-spacing:0.04em;">${e(strings.companiesLabel)}</td></tr>
${input.companies
	.map((company) => {
		const logo = emailImageUrl(company.logoUrl);
		const image = logo
			? `<td width="40" style="width:40px;padding-${dir === "rtl" ? "left" : "right"}:12px;" valign="middle"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="em-logo" style="background-color:#ffffff;border-radius:6px;padding:4px;"><img src="${e(logo)}" alt="" width="32" height="32" style="display:block;width:32px;height:32px;object-fit:contain;border:0;"></td></tr></table></td>`
			: "";
		return `<tr><td style="padding:4px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${image}<td class="em-text" valign="middle" style="font-family:${font};font-size:16px;line-height:22px;font-weight:600;color:#111827;">${e(company.name)}</td></tr></table></td></tr>`;
	})
	.join("\n")}`
		: "";

	const button = `<!--[if mso]>
<v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${e(url)}" style="height:48px;v-text-anchor:middle;width:260px;" arcsize="17%" stroke="f" fillcolor="${accent}">
<w:anchorlock/>
<center style="color:${accentText};font-family:Arial,sans-serif;font-size:16px;font-weight:bold;">${e(strings.buttonLabel)}</center>
</v:roundrect>
<![endif]-->
<!--[if !mso]><!-->
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate;"><tr><td class="em-button" align="center" bgcolor="${accent}" style="background-color:${accent};border-radius:8px;"><a href="${e(url)}" target="_blank" style="display:inline-block;padding:14px 28px;font-family:${font};font-size:16px;line-height:20px;font-weight:600;color:${accentText};text-decoration:none;border-radius:8px;">${e(strings.buttonLabel)}</a></td></tr></table>
<!--<![endif]-->`;

	const html = `<!DOCTYPE html>
<html lang="${e(input.locale)}" dir="${dir}" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no, url=no">
<title>${e(strings.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
:root { color-scheme: light dark; supported-color-schemes: light dark; }
body { margin: 0; padding: 0; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
table, td { mso-table-lspace: 0pt; mso-table-rspace: 0pt; }
img { -ms-interpolation-mode: bicubic; }
a { color: ${lightLink}; }
@media (max-width: 620px) {
	.em-container { width: 100% !important; }
	.em-pad { padding: 28px 20px !important; }
	.em-outer { padding: 16px 8px !important; }
}
@media (prefers-color-scheme: dark) {
	.em-bg { background-color: #0f1316 !important; }
	.em-card { background-color: #1a2026 !important; border-color: #2d353d !important; border-top-color: ${accent} !important; }
	.em-text { color: #eef1f4 !important; }
	.em-muted { color: #aab3bc !important; }
	.em-rule { border-color: #2d353d !important; }
	.em-link { color: ${darkLink} !important; }
}
[data-ogsc] .em-bg { background-color: #0f1316 !important; }
[data-ogsc] .em-card { background-color: #1a2026 !important; border-color: #2d353d !important; border-top-color: ${accent} !important; }
[data-ogsc] .em-text { color: #eef1f4 !important; }
[data-ogsc] .em-muted { color: #aab3bc !important; }
[data-ogsc] .em-link { color: ${darkLink} !important; }
</style>
</head>
<body class="em-bg" style="margin:0;padding:0;background-color:#f3f4f6;">
<div style="display:none;max-height:0;max-width:0;overflow:hidden;opacity:0;mso-hide:all;font-size:1px;line-height:1px;color:#f3f4f6;">${e(strings.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="em-bg" style="background-color:#f3f4f6;">
<tr><td class="em-outer" align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="em-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;">
<tr><td align="${align}" style="padding:0 4px 20px;">${header}</td></tr>
<tr><td class="em-card" style="background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;border-top:4px solid ${accent};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="em-pad" align="${align}" style="padding:36px 40px;text-align:${align};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="em-text" style="font-family:${font};font-size:24px;line-height:32px;font-weight:700;color:#111827;padding:0 0 12px;"><h1 style="margin:0;font-size:24px;line-height:32px;font-weight:700;">${e(strings.heading)}</h1></td></tr>
<tr><td class="em-text" style="font-family:${font};font-size:16px;line-height:24px;color:#1f2937;padding:0 0 8px;">${e(strings.intro)}</td></tr>
<tr><td style="padding:12px 0 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="em-muted" style="font-family:${font};font-size:13px;line-height:18px;color:#4b5563;text-transform:uppercase;letter-spacing:0.04em;padding:0 0 4px;">${e(strings.roleLabel)}</td></tr><tr><td class="em-text" style="font-family:${font};font-size:16px;line-height:22px;font-weight:600;color:#111827;">${e(strings.role)}</td></tr></table></td></tr>
${companies}
<tr><td style="padding:28px 0 20px;" align="${align}">${button}</td></tr>
<tr><td class="em-text" style="font-family:${font};font-size:15px;line-height:22px;color:#1f2937;padding:0 0 6px;">${signIn}</td></tr>
${strings.expiry ? `<tr><td class="em-muted" style="font-family:${font};font-size:14px;line-height:20px;color:#4b5563;padding:0 0 6px;">${e(strings.expiry)}</td></tr>` : ""}
<tr><td class="em-rule" style="border-top:1px solid #e5e7eb;padding:20px 0 0;margin-top:20px;font-size:0;line-height:0;">&#8203;</td></tr>
<tr><td class="em-muted" style="font-family:${font};font-size:13px;line-height:19px;color:#4b5563;padding:0 0 4px;">${e(strings.linkFallback)}</td></tr>
<tr><td style="font-family:${font};font-size:13px;line-height:19px;word-break:break-all;"><a class="em-link" href="${e(url)}" target="_blank" style="color:${lightLink};text-decoration:underline;">${e(url)}</a></td></tr>
</table>
</td></tr>
</table>
</td></tr>
<tr><td class="em-muted" align="${align}" style="padding:20px 8px 0;font-family:${font};font-size:12px;line-height:18px;color:#6b7280;text-align:${align};">${e(strings.footer)}<br><a class="em-link" href="${e(brand.homeUrl)}" target="_blank" style="color:#6b7280;text-decoration:underline;">${e(brand.name)} &#183; ${e(homeHost)}</a></td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;

	const companyNames = input.companies.map((company) => company.name).join(", ");
	const text = [
		strings.heading,
		"",
		strings.intro,
		"",
		`${strings.roleLabel}: ${strings.role}`,
		...(companyNames ? [`${strings.companiesLabel}: ${companyNames}`] : []),
		"",
		`${strings.buttonLabel}: ${url}`,
		"",
		strings.signIn,
		...(strings.expiry ? [strings.expiry] : []),
		"",
		"--",
		strings.footer,
		`${brand.name} - ${brand.homeUrl}`,
	].join("\n");

	return { to: input.to, subject: strings.subject, text, html };
}
