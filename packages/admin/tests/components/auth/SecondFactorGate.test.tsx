import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { SecondFactorGate } from "../../../src/components/auth/SecondFactorGate";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({ fetchPasskeys: vi.fn() }));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

beforeEach(() => {
	vi.clearAllMocks();
});

describe("SecondFactorGate", () => {
	it("asks an Admin with a passkey to confirm with it", async () => {
		api.fetchPasskeys.mockResolvedValue([
			{
				id: "p1",
				name: "MacBook",
				deviceType: "multiDevice",
				backedUp: true,
				createdAt: "2026-01-01T00:00:00.000Z",
				lastUsedAt: "2026-01-01T00:00:00.000Z",
			},
		]);
		const screen = await render(<SecondFactorGate />);
		await expect
			.element(screen.getByRole("heading", { name: "Confirm it's you" }))
			.toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
	});

	it("asks an Admin without a passkey to add one", async () => {
		api.fetchPasskeys.mockResolvedValue([]);
		const screen = await render(<SecondFactorGate />);
		await expect
			.element(screen.getByRole("heading", { name: "Add a passkey to continue" }))
			.toBeInTheDocument();
	});
});
