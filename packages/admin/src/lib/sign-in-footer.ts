/** The build line at the foot of the sign-in screens, such as "1.7.0 (a8ba3caa)". */
export function signInBuildText(build: { version: string; commit: string }): string {
	const version = build.version.trim() || "dev";
	const commit = build.commit.trim();
	return commit && commit !== "dev" && commit !== "unknown" ? `${version} (${commit})` : version;
}

/** Whether a configured help address may be linked: a `mailto:` address or an HTTPS page. */
export function isSafeHelpHref(href: string | undefined): href is string {
	if (!href) return false;
	let url: URL;
	try {
		url = new URL(href);
	} catch {
		return false;
	}
	if (url.protocol === "mailto:") return url.pathname.includes("@");
	return url.protocol === "https:" && url.hostname !== "";
}
