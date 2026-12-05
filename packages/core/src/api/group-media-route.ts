/**
 * The handler dependencies for a Group library route on the shared admin host.
 */

import type { EmDashConfig } from "../astro/integration/runtime.js";
import type { Storage } from "../storage/types.js";
import { apiError } from "./error.js";
import type { GroupLibraryDeps } from "./handlers/group-media.js";
import type { MultiSiteActor } from "./handlers/multisite.js";
import { multiSiteRequest, type MultiSiteRouteScope } from "./multisite-route.js";
import { DEFAULT_MAX_UPLOAD_SIZE } from "./schemas/media.js";

type CreateStorage = ((config: Record<string, unknown>) => Storage) | null | undefined;

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Opens the Group library's storage: the `multiSite.storages` entry that
 * `multiSite.groupLibrary.storage` names, merged over the deployment's
 * `storage` options. Null when the deployment has no Group library.
 */
export function openGroupLibraryStorage(
	config: Pick<EmDashConfig, "storage" | "multiSite">,
	createStorage: CreateStorage,
): Storage | null {
	const name = config.multiSite?.groupLibrary?.storage;
	if (!name || !createStorage) return null;
	const named = config.multiSite?.storages?.[name];
	if (!named || !Object.hasOwn(config.multiSite?.storages ?? {}, name)) {
		console.error(`[emdash:group-library] multiSite.storages has no entry named "${name}"`);
		return null;
	}
	try {
		return createStorage({
			...(isRecord(config.storage?.config) ? config.storage.config : {}),
			...named,
		});
	} catch (error) {
		console.error("[emdash:group-library] opening the Group library storage failed:", error);
		return null;
	}
}

export function groupLibraryRequest(
	locals: Parameters<typeof multiSiteRequest>[0],
	scope: MultiSiteRouteScope,
	request: Request,
	createStorage: CreateStorage,
): { deps: GroupLibraryDeps; actor: MultiSiteActor } | Response {
	const multiSite = multiSiteRequest(locals, scope, request);
	if (multiSite instanceof Response) return multiSite;
	const config = locals.emdashMultiSite!.config;
	return {
		actor: multiSite.actor,
		deps: {
			ctx: multiSite.ctx,
			storage: openGroupLibraryStorage(config, createStorage),
			maxUploadSize: config.maxUploadSize ?? DEFAULT_MAX_UPLOAD_SIZE,
		},
	};
}

/** The file in a multipart request's `file` field, with the rest of the form. */
export async function readUploadedFile(
	request: Request,
	maxUploadSize: number | undefined,
): Promise<
	{ file: { bytes: Uint8Array; filename: string; mimeType: string }; form: FormData } | Response
> {
	const length = Number(request.headers.get("Content-Length") ?? 0);
	if (maxUploadSize && length > maxUploadSize + 64 * 1024) {
		return apiError("PAYLOAD_TOO_LARGE", "Upload too large", 413);
	}
	let form: FormData;
	try {
		form = await request.formData();
	} catch {
		return apiError("VALIDATION_ERROR", "Expected a multipart form", 400);
	}
	const entry = form.get("file");
	if (!(entry instanceof File)) return apiError("NO_FILE", "No file provided", 400);
	return {
		file: {
			bytes: new Uint8Array(await entry.arrayBuffer()),
			filename: entry.name || "file",
			mimeType: entry.type,
		},
		form,
	};
}
