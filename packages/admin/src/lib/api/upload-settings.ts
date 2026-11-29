/**
 * Upload rules API client functions
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

export interface UploadSizeLimit {
	/** A MIME type (`image/png`) or a type prefix ending in `/` (`video/`). */
	type: string;
	maxBytes: number;
}

export interface UploadPolicy {
	/** Null when the site accepts the built-in default types. */
	allowedTypes: string[] | null;
	sizeLimits: UploadSizeLimit[];
}

export interface UploadSettings {
	policy: UploadPolicy;
	defaultAllowedTypes: string[];
	/** The deployment-wide upload limit in bytes. */
	maxUploadSize: number;
}

export async function fetchUploadSettings(): Promise<UploadSettings> {
	const response = await apiFetch(`${API_BASE}/settings/uploads`);
	return parseApiResponse<UploadSettings>(response, i18n._(msg`Failed to load upload rules`));
}

export async function updateUploadSettings(policy: UploadPolicy): Promise<UploadSettings> {
	const response = await apiFetch(`${API_BASE}/settings/uploads`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(policy),
	});
	return parseApiResponse<UploadSettings>(response, i18n._(msg`Failed to save upload rules`));
}
