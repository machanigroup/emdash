/**
 * A signed link that previews a content release on the site
 *
 * POST /_emdash/api/releases/{id}/preview-url
 *
 * Request body: { expiresIn?: "1h" | seconds (at most 7 days), path?: "/" }
 * Response: { url, expiresAt }
 *
 * The link shows the site with the release's entries in place of their
 * published versions. Opening it sets a cookie, so the preview carries on as
 * the visitor moves between pages; `?_preview=exit` ends it. In multi-site
 * mode the URL is on the site's primary hostname.
 */

import type { APIRoute } from "astro";

import { requirePerm } from "#api/authorize.js";
import { apiError, apiSuccess, handleError } from "#api/error.js";
import { isParseError, parseOptionalBody } from "#api/parse.js";
import { withBase } from "#api/public-url.js";
import { releasePreviewUrlBody } from "#api/schemas.js";
import { requireScope } from "#auth/scopes.js";
import { resolveSecretsCached } from "#config/secrets.js";
import { buildPreviewUrl, generateReleasePreviewToken } from "#preview/index.js";

import { ReleaseRepository } from "../../../../../database/repositories/releases.js";

export const prerender = false;

const DURATION_PATTERN = /^(\d+)([smhdw])$/;
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };
const MAX_EXPIRES_IN_SECONDS = 7 * 24 * 60 * 60;

function expiresInSeconds(value: string | number): number | null {
	if (typeof value === "number") return value;
	const match = value.match(DURATION_PATTERN);
	if (!match) return null;
	return Number.parseInt(match[1]!, 10) * UNIT_SECONDS[match[2]!]!;
}

export const POST: APIRoute = async ({ params, request, locals }) => {
	const { emdash, user } = locals;
	if (!emdash?.db) return apiError("NOT_CONFIGURED", "EmDash is not initialized", 500);
	const denied = requirePerm(user, "releases:read");
	if (denied) return denied;
	const scopeDenied = requireScope(locals, "content:read");
	if (scopeDenied) return scopeDenied;

	const body = await parseOptionalBody(request, releasePreviewUrlBody, {});
	if (isParseError(body)) return body;

	const seconds = expiresInSeconds(body.expiresIn ?? "1h");
	if (
		seconds === null ||
		!Number.isInteger(seconds) ||
		seconds <= 0 ||
		seconds > MAX_EXPIRES_IN_SECONDS
	) {
		return apiError(
			"VALIDATION_ERROR",
			'expiresIn must be a duration such as "1h" or a whole number of seconds, up to 7 days',
			400,
		);
	}

	try {
		const release = await new ReleaseRepository(emdash.db).findById(params.id!);
		if (!release) return apiError("NOT_FOUND", "Release not found", 404);
		const { previewSecret } = await resolveSecretsCached(emdash.db);
		const token = await generateReleasePreviewToken({
			releaseId: release.id,
			expiresIn: seconds,
			secret: previewSecret,
		});
		const url = buildPreviewUrl({
			path: withBase(body.path ?? "/"),
			token,
			baseUrl: multiSiteBaseUrl(emdash.config),
		});
		return apiSuccess({ url, expiresAt: Math.floor(Date.now() / 1000) + seconds });
	} catch (error) {
		return handleError(error, "Failed to generate the release preview link", "TOKEN_ERROR");
	}
};

function multiSiteBaseUrl(
	config: { multiSite?: unknown; siteUrl?: string } | undefined,
): string | undefined {
	if (!config?.multiSite || !config.siteUrl) return undefined;
	try {
		return new URL(config.siteUrl).origin;
	} catch {
		return undefined;
	}
}
