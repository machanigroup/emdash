/**
 * The shapes editors crop an image to for one use.
 */

import { i18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import { useQuery } from "@tanstack/react-query";

import { API_BASE, apiFetch, parseApiResponse } from "./client.js";

export interface CropPreset {
	id: string;
	label: string;
	ratioWidth: number;
	ratioHeight: number;
}

export interface CropPresetInput {
	id?: string;
	label: string;
	ratioWidth: number;
	ratioHeight: number;
}

export const CROP_PRESETS_QUERY_KEY = ["media", "crop-presets"] as const;

export async function fetchCropPresets(): Promise<CropPreset[]> {
	const response = await apiFetch(`${API_BASE}/media/crop-presets`);
	const data = await parseApiResponse<{ items: CropPreset[] }>(
		response,
		i18n._(msg`Failed to load crop shapes`),
	);
	return data.items;
}

export async function saveCropPresets(items: CropPresetInput[]): Promise<CropPreset[]> {
	const response = await apiFetch(`${API_BASE}/media/crop-presets`, {
		method: "PUT",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ items }),
	});
	const data = await parseApiResponse<{ items: CropPreset[] }>(
		response,
		i18n._(msg`Failed to save crop shapes`),
	);
	return data.items;
}

/** The site's crop shapes, limited to `ids` when the field names some. */
export function useCropPresets(ids?: readonly string[], enabled = true) {
	const query = useQuery({
		queryKey: CROP_PRESETS_QUERY_KEY,
		queryFn: fetchCropPresets,
		enabled,
		staleTime: 60_000,
	});
	const all = query.data ?? [];
	const presets = ids && ids.length > 0 ? all.filter((preset) => ids.includes(preset.id)) : all;
	return { presets, isLoading: query.isLoading, error: query.error };
}
