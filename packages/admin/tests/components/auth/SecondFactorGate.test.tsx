import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { SecondFactorGate } from "../../../src/components/auth/SecondFactorGate";
import { AdminBrandingProvider } from "../../../src/lib/admin-branding-context";
import { render } from "../../utils/render";

const api = vi.hoisted(() => ({ fetchPasskeys: vi.fn() }));

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	...api,
}));

const LOGOS = [
	{ src: "/a.svg", name: "Machani Group" },
	{ src: "/b.svg", name: "Svasa Life" },
];

function renderGate() {
	return render(
		<AdminBrandingProvider adminBranding={{ loginLogos: LOGOS }}>
			<SecondFactorGate />
		</AdminBrandingProvider>,
	);
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe("SecondFactorGate", () => {
	it("asks someone with a passkey to confirm with it, on the sign-in layout", async () => {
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
		const screen = await renderGate();
		await expect
			.element(screen.getByRole("heading", { name: "Confirm it's you" }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Continue with passkey" }))
			.toBeInTheDocument();
		await expect.element(screen.getByRole("img", { name: "Machani Group" })).toBeInTheDocument();
		await expect.element(screen.getByRole("combobox", { name: "Language" })).toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
	});

	it("asks someone without a passkey to set one up", async () => {
		api.fetchPasskeys.mockResolvedValue([]);
		const screen = await renderGate();
		await expect
			.element(screen.getByRole("heading", { name: "Set up your passkey" }))
			.toBeInTheDocument();
		await expect
			.element(screen.getByRole("button", { name: "Set up passkey" }))
			.toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Continue with passkey" }).query()).toBeNull();
	});
});
