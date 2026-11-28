import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../../dist/styles.css";
import { ConnectedApplications } from "../../../src/components/multisite/ConnectedApplications";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({
	fetchConnectedApplications: vi.fn(),
	revokeConnectedApplication: vi.fn(),
}));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

const claude = {
	id: "conn-1",
	clientId: "https://claude.ai/oauth/mcp",
	clientName: "Claude",
	clientType: "mcp",
	site: { id: "site-svasa", name: "Svasa Life" },
	scopes: ["content:read", "content:write"],
	createdAt: "2026-11-20T10:00:00.000Z",
	expiresAt: "2027-02-18T10:00:00.000Z",
};

beforeEach(() => {
	vi.clearAllMocks();
	api.fetchConnectedApplications.mockResolvedValue([claude]);
	api.revokeConnectedApplication.mockResolvedValue(undefined);
});

describe("ConnectedApplications", () => {
	it("lists each connected application with the site it acts on", async () => {
		const screen = await render(<ConnectedApplications />);

		await expect.element(screen.getByText("Claude")).toBeInTheDocument();
		await expect.element(screen.getByText("Svasa Life")).toBeInTheDocument();
		await expect.element(screen.getByText("content:read, content:write")).toBeInTheDocument();
	});

	it("disconnects an application after confirming", async () => {
		const screen = await render(<ConnectedApplications />);

		await userEvent.click(screen.getByRole("button", { name: "Disconnect Claude" }));
		await expect
			.element(
				screen.getByText(
					"Claude can no longer work on Svasa Life. You can connect it again later.",
				),
			)
			.toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Disconnect", exact: true }).last());

		await vi.waitFor(() => expect(api.revokeConnectedApplication).toHaveBeenCalledWith("conn-1"));
	});

	it("explains the page when nothing is connected", async () => {
		api.fetchConnectedApplications.mockResolvedValue([]);
		const screen = await render(<ConnectedApplications />);

		await expect.element(screen.getByText(/No applications are connected/)).toBeInTheDocument();
	});
});
