/**
 * Backup restore
 *
 * POST /_emdash/api/settings/backups/restore?digest=…&confirm=… — the request
 * body is the backup file that was previewed. `digest` is the preview's
 * digest and `confirm` the confirmation text typed by the person restoring.
 * A backup of the site is stored before anything is written.
 */

import type { APIRoute } from "astro";
import { z } from "zod";

import { requirePerm } from "#api/authorize.js";
import { apiError, unwrapResult } from "#api/error.js";
import { readBackupUpload, restoreBackup } from "#api/handlers/backup-restore.js";
import { getBackupSettings } from "#api/handlers/backup.js";
import { isParseError, parseQuery } from "#api/parse.js";
import { getClientIp } from "#auth/rate-limit.js";
import { getTrustedProxyHeaders } from "#auth/trusted-proxy.js";

export const prerender = false;

const restoreQuery = z.object({
	digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
	confirm: z.string().min(1).max(1024),
});

export const POST: APIRoute = async ({ request, url, locals }) => {
	const { emdash, user } = locals;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	const denied = requirePerm(user, "backups:restore");
	if (denied) return denied;
	if (!user) return apiError("NOT_AUTHENTICATED", "Authentication required", 401);

	if (!emdash.storage) {
		return apiError("STORAGE_NOT_CONFIGURED", "No storage backend is configured", 503);
	}

	const query = parseQuery(url, restoreQuery);
	if (isParseError(query)) return query;

	const parsed = await readBackupUpload(request);
	if (!parsed.success) return unwrapResult(parsed);

	const settings = await getBackupSettings(emdash.db);
	return unwrapResult(
		await restoreBackup(emdash.db, emdash.storage, parsed.data, {
			digest: query.digest,
			confirm: query.confirm,
			actorId: user.id,
			actorIp: getClientIp(request, getTrustedProxyHeaders(emdash.config)) ?? undefined,
			retention: settings.retention,
		}),
	);
};
