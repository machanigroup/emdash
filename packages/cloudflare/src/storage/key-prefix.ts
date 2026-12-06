const LEADING_SLASHES = /^\/+/;
const TRAILING_SLASHES = /\/+$/;
const ENCODED_DOT = /%2e/gi;

/** A path segment that a URL resolver treats as the current or parent folder */
function isDotSegment(segment: string): boolean {
	const decoded = segment.replace(ENCODED_DOT, ".");
	return decoded === "." || decoded === "..";
}

/**
 * Turns an R2 `keyPrefix` option into the string stored keys start with: no
 * leading slash and exactly one trailing slash, or "" when there is no prefix.
 * Returns undefined for a prefix that is not a plain folder path.
 */
export function normalizeKeyPrefix(prefix: string | undefined): string | undefined {
	const trimmed = (prefix ?? "").trim().replace(LEADING_SLASHES, "").replace(TRAILING_SLASHES, "");
	if (!trimmed) return "";
	if (trimmed.includes("\\") || trimmed.split("/").some((s) => !s || isDotSegment(s))) {
		return undefined;
	}
	return `${trimmed}/`;
}

export function invalidKeyPrefixMessage(prefix: string): string {
	return `Invalid R2 keyPrefix "${prefix}". Use folder names separated by "/", such as "my-site/".`;
}

/**
 * Whether a key stays inside its prefix once it is part of a URL. Browsers and
 * the edge resolve "." and ".." segments and read "\\" as "/", so a key like
 * "../other-site/logo.png" would be served from another site's folder.
 */
export function isContainedKey(key: string): boolean {
	if (!key || key.startsWith("/") || key.includes("\\")) return false;
	return !key.split("/").some(isDotSegment);
}
