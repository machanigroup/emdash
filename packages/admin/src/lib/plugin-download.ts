import type { PageQuery } from "@emdash-cms/blocks";

import { apiFetch, API_BASE } from "./api/client.js";

const FILENAME_STAR = /filename\*=UTF-8''([^;]+)/i;
const FILENAME = /filename="?([^";]+)"?/i;

/** The file name a `Content-Disposition` header gives, if any. */
export function dispositionFilename(header: string | null): string | null {
	if (!header) return null;
	const encoded = FILENAME_STAR.exec(header)?.[1];
	if (encoded) {
		try {
			return decodeURIComponent(encoded);
		} catch {
			// Falls back to the plain filename parameter.
		}
	}
	return FILENAME.exec(header)?.[1] ?? null;
}

export class PluginDownloadError extends Error {
	constructor(readonly status: number) {
		super(`Download failed with ${status}`);
	}
}

/** Requests a plugin route with `GET` and saves what it returns as a file. */
export async function downloadPluginFile(
	pluginId: string,
	download: { route: string; query?: PageQuery },
): Promise<void> {
	const search = new URLSearchParams(download.query ?? {}).toString();
	const url = `${API_BASE}/plugins/${encodeURIComponent(pluginId)}/${download.route}${search ? `?${search}` : ""}`;
	const response = await apiFetch(url);
	if (!response.ok) throw new PluginDownloadError(response.status);
	const blob = await response.blob();
	const name =
		dispositionFilename(response.headers.get("Content-Disposition")) ??
		download.route.split("/").at(-1) ??
		"download";
	const href = URL.createObjectURL(blob);
	const anchor = document.createElement("a");
	anchor.href = href;
	anchor.download = name;
	anchor.hidden = true;
	document.body.append(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(href), 0);
}
