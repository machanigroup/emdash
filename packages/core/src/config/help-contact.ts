/**
 * Whether a sign-in help address is one the sign-in page may link to: an email
 * address (`mailto:`) or an HTTPS page. Anything else, such as `javascript:`
 * or a plain-HTTP page, is rejected.
 */
export function isHelpContactHref(href: string): boolean {
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return false;
	}
	if (url.protocol === "mailto:") return url.pathname.includes("@");
	return url.protocol === "https:" && url.hostname !== "";
}
