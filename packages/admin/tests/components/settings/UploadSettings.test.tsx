import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import type {
	UploadPolicy,
	UploadSettings as UploadSettingsData,
} from "../../../src/lib/api/upload-settings";
import { render } from "../../utils/render";

const mockFetchUploadSettings = vi.fn<() => Promise<UploadSettingsData>>();
const mockUpdateUploadSettings = vi.fn<(policy: UploadPolicy) => Promise<UploadSettingsData>>();

vi.mock("../../../src/lib/api/upload-settings", async () => {
	const actual = await vi.importActual("../../../src/lib/api/upload-settings");
	return {
		...actual,
		fetchUploadSettings: () => mockFetchUploadSettings(),
		updateUploadSettings: (policy: UploadPolicy) => mockUpdateUploadSettings(policy),
	};
});

const { UploadSettings } = await import("../../../src/components/settings/UploadSettings");

const MB = 1024 * 1024;
const defaults: UploadSettingsData = {
	policy: { allowedTypes: null, sizeLimits: [] },
	defaultAllowedTypes: ["image/png", "image/jpeg", "application/pdf"],
	maxUploadSize: 50 * MB,
};

function renderUploadSettings() {
	return render(<UploadSettings />, {
		wrapper: ({ children }: { children: React.ReactNode }) => <Toasty>{children}</Toasty>,
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	mockFetchUploadSettings.mockResolvedValue(defaults);
	mockUpdateUploadSettings.mockImplementation(async (policy) => ({ ...defaults, policy }));
});

describe("UploadSettings", () => {
	it("shows the default types read-only until the site picks its own", async () => {
		const screen = await renderUploadSettings();

		const types = screen.getByLabelText("File types", { exact: true });
		await expect.element(types).toHaveValue("image/png\nimage/jpeg\napplication/pdf");
		await expect.element(types).toBeDisabled();
		await expect.element(screen.getByText("No size limits yet.")).toBeInTheDocument();
	});

	it("saves the site's own types and a size limit in bytes", async () => {
		const screen = await renderUploadSettings();

		await screen.getByRole("switch", { name: "Use the default file types" }).click();
		await userEvent.fill(screen.getByLabelText("File types", { exact: true }), "Image/PNG\nvideo/");
		await screen.getByRole("button", { name: "Add a size limit" }).click();
		await userEvent.fill(screen.getByLabelText("File type", { exact: true }), "video/");
		await userEvent.fill(screen.getByLabelText("Maximum size (MB)"), "20");
		await screen.getByRole("button", { name: "Save" }).first().click();

		await vi.waitFor(() =>
			expect(mockUpdateUploadSettings).toHaveBeenCalledWith({
				allowedTypes: ["image/png", "video/"],
				sizeLimits: [{ type: "video/", maxBytes: 20 * MB }],
			}),
		);
		await expect.element(screen.getByText("Upload rules saved")).toBeInTheDocument();
	});

	it("removes a size limit", async () => {
		mockFetchUploadSettings.mockResolvedValue({
			...defaults,
			policy: { allowedTypes: null, sizeLimits: [{ type: "image/gif", maxBytes: 2 * MB }] },
		});
		const screen = await renderUploadSettings();

		await expect.element(screen.getByLabelText("Maximum size (MB)")).toHaveValue(2);
		await screen.getByRole("button", { name: "Remove the size limit for image/gif" }).click();
		await screen.getByRole("button", { name: "Save" }).first().click();

		await vi.waitFor(() =>
			expect(mockUpdateUploadSettings).toHaveBeenCalledWith({ allowedTypes: null, sizeLimits: [] }),
		);
	});
});
