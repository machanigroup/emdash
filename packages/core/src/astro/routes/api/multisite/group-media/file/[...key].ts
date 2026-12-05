/**
 * GET /_emdash/api/multisite/group-media/file/:key
 *
 * Serves a Group library file from the admin host, for a deployment whose
 * Group library storage has no public URL of its own.
 */

import type { APIRoute } from "astro";
// @ts-ignore - virtual module
import { createStorage } from "virtual:emdash/storage";

import { apiError } from "#api/error.js";
import { openGroupLibraryStorage } from "#api/group-media-route.js";
import { storedMediaProtectionHeaders } from "#media/image-endpoint.js";

export const prerender = false;

const GROUP_KEY = /^group\/[A-Za-z0-9]+\.[a-z0-9]{1,8}$/;

export const GET: APIRoute = async ({ params, locals }) => {
	const key = params.key;
	const config = locals.emdashMultiSite?.config;
	if (!key || !config || !GROUP_KEY.test(key)) return apiError("NOT_FOUND", "File not found", 404);
	const storage = openGroupLibraryStorage(config, createStorage);
	if (!storage) return apiError("NOT_FOUND", "File not found", 404);
	try {
		const file = await storage.download(key);
		return new Response(file.body, {
			headers: {
				"Content-Type": file.contentType,
				"Content-Length": String(file.size),
				"Cache-Control": "public, max-age=0, must-revalidate",
				...storedMediaProtectionHeaders(file.contentType),
			},
		});
	} catch {
		return apiError("NOT_FOUND", "File not found", 404);
	}
};
