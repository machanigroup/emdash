/** Control characters and line or paragraph separators. */
const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}]/u;

/**
 * Names people give their tokens and passkeys are shown in lists and kept in the audit log,
 * so they hold no control characters or line breaks that could fake a line there.
 */
export function isPrintableTokenName(name: string): boolean {
	return !UNPRINTABLE.test(name);
}
