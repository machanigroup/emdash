/**
 * GET  /_emdash/api/multisite/tokens - the signed-in Deployment Admin's API tokens on the admin host
 * POST /_emdash/api/multisite/tokens - create a token with deployment scopes, such as one for the IT dashboard
 *
 * Tokens made here are stored with the control plane's accounts, where the
 * multi-site routes look them up. Only a Deployment Admin, signed in with a
 * session, may create one, and it must expire within 90 days.
 */

import { Role } from "@emdash-cms/auth";
import type { APIRoute } from "astro";
import { z } from "zod";

import { apiError, handleError, unwrapResult } from "#api/error.js";
import { handleApiTokenCreate, handleApiTokenList } from "#api/handlers/api-tokens.js";
import { multiSiteRequest } from "#api/multisite-route.js";
import { isParseError, parseBody } from "#api/parse.js";
import { DEPLOYMENT_SCOPES } from "#auth/api-tokens.js";
import { deploymentTokenExpiryError } from "#auth/deployment-tokens.js";

import { findControlPlaneUser } from "../../../../../multisite/identity.js";

export const prerender = false;

const createDeploymentTokenSchema = z.object({
	name: z.string().trim().min(1).max(100),
	scopes: z.array(z.enum(DEPLOYMENT_SCOPES)).min(1),
	expiresAt: z.iso.datetime().or(z.iso.datetime({ precision: -1 })),
});

async function deploymentAdmin(locals: App.Locals) {
	if (locals.tokenScopes) {
		return apiError("FORBIDDEN", "API tokens can't be managed with an API token", 403);
	}
	const multiSite = multiSiteRequest(locals, "admin");
	if (multiSite instanceof Response) return multiSite;
	if (!locals.emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const account = await findControlPlaneUser(multiSite.ctx.accounts, multiSite.actor.id);
	if (!account || account.disabled || account.role < Role.ADMIN) {
		return apiError("FORBIDDEN", "Only Deployment Admins can manage these tokens", 403);
	}
	return { userId: multiSite.actor.id, db: locals.emdash.db };
}

export const GET: APIRoute = async ({ locals }) => {
	const admin = await deploymentAdmin(locals);
	if (admin instanceof Response) return admin;
	return unwrapResult(await handleApiTokenList(admin.db, admin.userId));
};

export const POST: APIRoute = async ({ locals, request }) => {
	const admin = await deploymentAdmin(locals);
	if (admin instanceof Response) return admin;
	try {
		const body = await parseBody(request, createDeploymentTokenSchema);
		if (isParseError(body)) return body;
		const expiryError = deploymentTokenExpiryError(body.scopes, body.expiresAt);
		if (expiryError) return apiError("VALIDATION_ERROR", expiryError, 400);
		return unwrapResult(await handleApiTokenCreate(admin.db, admin.userId, body), 201);
	} catch (error) {
		return handleError(error, "Failed to create API token", "TOKEN_CREATE_ERROR");
	}
};
