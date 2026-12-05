export type MultiSiteErrorCode =
	| "INVALID_SLUG"
	| "INVALID_HOSTNAME"
	| "INVALID_LOCALES"
	| "INVALID_ROLE"
	| "NOT_FOUND"
	| "NOT_A_MEMBER"
	| "ACCOUNT_CONFLICT"
	| "INVALID_DATABASE"
	| "SLUG_TAKEN"
	| "UNKNOWN_TEAM"
	| "INVALID_TUPLE";

export class MultiSiteError extends Error {
	constructor(
		public readonly code: MultiSiteErrorCode,
		message: string,
	) {
		super(message);
		this.name = "MultiSiteError";
	}
}
