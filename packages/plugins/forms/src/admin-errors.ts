/**
 * Error messages for the Forms admin pages.
 *
 * Kept free of React and Kumo imports so the status handling can be unit tested.
 * A 403 is a permission problem: it must never be shown as an empty list or a
 * generic failure, and it must never be swallowed silently.
 *
 * Messages are Lingui descriptors (with Lingui's generated ids); the admin pages
 * translate them with the host's catalog when they render.
 */

import type { MessageDescriptor } from "@lingui/core";

export const FORMS_LOAD_FAILED: MessageDescriptor = /*i18n*/ {
	id: "GVwd6E",
	message: "Failed to load forms",
};
export const SUBMISSIONS_LOAD_FAILED: MessageDescriptor = /*i18n*/ {
	id: "j7jSRd",
	message: "Failed to load submissions",
};

const FORMS_FORBIDDEN: MessageDescriptor = /*i18n*/ {
	id: "cqX2tz",
	message: "You don't have permission to view forms.",
};
const SUBMISSIONS_FORBIDDEN: MessageDescriptor = /*i18n*/ {
	id: "8y3p4b",
	message: "You don't have permission to view submissions.",
};
const WRITE_FORBIDDEN: MessageDescriptor = /*i18n*/ {
	id: "6LpjKb",
	message: "You don't have permission to do this.",
};

const FORBIDDEN = 403;

/** Message for a failed forms/list request. */
export function formsLoadError(res: { status: number }): MessageDescriptor {
	return res.status === FORBIDDEN ? FORMS_FORBIDDEN : FORMS_LOAD_FAILED;
}

/** Message for a failed submissions/list request. */
export function submissionsLoadError(res: { status: number }): MessageDescriptor {
	return res.status === FORBIDDEN ? SUBMISSIONS_FORBIDDEN : SUBMISSIONS_LOAD_FAILED;
}

/**
 * Message for a failed write (update, duplicate, delete, export).
 * Editors can read forms but the write routes require plugins:manage.
 */
export function writeError(
	res: { status: number },
	fallback: MessageDescriptor,
): MessageDescriptor {
	return res.status === FORBIDDEN ? WRITE_FORBIDDEN : fallback;
}
