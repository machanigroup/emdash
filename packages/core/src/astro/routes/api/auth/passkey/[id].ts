/**
 * PATCH/DELETE /_emdash/api/auth/passkey/[id]
 *
 * Rename or delete a passkey
 */

import type { APIRoute } from "astro";

export const prerender = false;

import { createKyselyAdapter } from "@emdash-cms/auth/adapters/kysely";

import { apiError, apiSuccess, handleError } from "#api/error.js";
import { isParseError, parseBody } from "#api/parse.js";
import { passkeyRenameBody } from "#api/schemas.js";
import { signedInRecently } from "#auth/deployment-token-guard.js";
import { auditPasskey, refusePasskeyChange } from "#auth/passkey-audit.js";
import { withTransaction } from "#db/transaction.js";

interface PasskeyResponse {
	id: string;
	name: string | null;
	deviceType: "singleDevice" | "multiDevice";
	backedUp: boolean;
	createdAt: string;
	lastUsedAt: string;
}

/**
 * PATCH - Rename a passkey
 */
export const PATCH: APIRoute = async ({ params, request, locals }) => {
	const { emdash, user } = locals;
	const { id } = params;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	// Require authentication
	if (!user) {
		return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	}

	if (!id) {
		return apiError("MISSING_PARAM", "Passkey ID is required", 400);
	}

	try {
		const adapter = createKyselyAdapter(emdash.db);

		// Get the credential and verify ownership
		const credential = await adapter.getCredentialById(id);

		if (!credential || credential.userId !== user.id) {
			return apiError("NOT_FOUND", "Passkey not found", 404);
		}

		// Parse request body
		const body = await parseBody(request, passkeyRenameBody);
		if (isParseError(body)) return body;

		// Update the name
		const trimmedName = body.name.trim() || null;
		await adapter.updateCredentialName(id, trimmedName);

		// Return updated passkey info
		const passkey: PasskeyResponse = {
			id: credential.id,
			name: trimmedName,
			deviceType: credential.deviceType,
			backedUp: credential.backedUp,
			createdAt: credential.createdAt.toISOString(),
			lastUsedAt: credential.lastUsedAt.toISOString(),
		};

		return apiSuccess({ passkey });
	} catch (error) {
		return handleError(error, "Failed to rename passkey", "PASSKEY_RENAME_ERROR");
	}
};

/**
 * DELETE - Remove a passkey
 */
export const DELETE: APIRoute = async ({ params, request, locals, session }) => {
	const { emdash, user } = locals;
	const { id } = params;

	if (!emdash?.db) {
		return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	}

	// Require authentication
	if (!user) {
		return apiError("NOT_AUTHENTICATED", "Not authenticated", 401);
	}

	if (!id) {
		return apiError("MISSING_PARAM", "Passkey ID is required", 400);
	}

	try {
		const adapter = createKyselyAdapter(emdash.db);

		// Get the credential and verify ownership
		const credential = await adapter.getCredentialById(id);

		if (!credential || credential.userId !== user.id) {
			return apiError("NOT_FOUND", "Passkey not found", 404);
		}

		// Check that this isn't the last passkey
		const count = await adapter.countCredentialsByUserId(user.id);

		if (count <= 1) {
			return apiError("LAST_PASSKEY", "Cannot remove your last passkey", 400);
		}

		// A stolen session must not be able to remove the owner's passkeys and lock them out.
		if (!(await signedInRecently(emdash.db, session, user.id))) {
			return refusePasskeyChange(emdash.db, {
				action: "passkey_remove",
				actorId: user.id,
				request,
				config: emdash.config,
				passkeyId: credential.id,
			});
		}

		// Remove the passkey and save its audit entry together: a failed audit write keeps the passkey.
		await withTransaction(emdash.db, async (trx) => {
			await createKyselyAdapter(trx).deleteCredential(id);
			await auditPasskey(trx, {
				action: "passkey_remove",
				actorId: user.id,
				request,
				config: emdash.config,
				passkey: { id: credential.id, name: credential.name },
			});
		});

		return apiSuccess({ success: true });
	} catch (error) {
		return handleError(error, "Failed to delete passkey", "PASSKEY_DELETE_ERROR");
	}
};
