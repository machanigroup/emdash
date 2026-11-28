const HOST_LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const HOSTNAME_PATTERN = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`);
const IPV4_PATTERN = /^[0-9.]+$/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;
const PATH_START = /[/?#]/;
const MAX_HOSTNAME_LENGTH = 253;

/**
 * The hostname as the server stores it: lower case, without a scheme, path,
 * port, or trailing dot. Null when the server would refuse it, as it does IP
 * addresses. Mirrors `normalizeHostname` in the core package.
 */
export function normalizeHostname(input: string): string | null {
	let value = input.trim().toLowerCase().replace(URL_SCHEME, "");
	const path = value.search(PATH_START);
	if (path !== -1) value = value.slice(0, path);
	if (value.startsWith("[")) return null;
	const colon = value.indexOf(":");
	if (colon !== -1) value = value.slice(0, colon);
	if (value.endsWith(".")) value = value.slice(0, -1);
	if (value.length === 0 || value.length > MAX_HOSTNAME_LENGTH) return null;
	if (!HOSTNAME_PATTERN.test(value)) return null;
	if (IPV4_PATTERN.test(value)) return null;
	return value;
}
