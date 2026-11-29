/**
 * Backup restore preview
 *
 * POST /_emdash/api/settings/backups/restore/preview — the request body is a
 * backup file. Returns what restoring it would change, without storing the
 * file or changing the site.
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { previewBackupRestore, readBackupUpload } from "#api/handlers/backup-restore.js";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	const denied = requirePerm(user, "backups:restore");
	if (denied) return denied;

	const parsed = await readBackupUpload(request);
	if (!parsed.success) return unwrapResult(parsed);

	return unwrapResult(await previewBackupRestore(emdash.db, parsed.data));
};
