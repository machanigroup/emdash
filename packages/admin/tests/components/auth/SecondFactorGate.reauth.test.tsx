import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { SecondFactorGate } from "../../../src/components/auth/SecondFactorGate";
import { ApiResponseError } from "../../../src/lib/api/client";
import { render } from "../../utils/render";

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	fetchPasskeys: vi.fn(async () => []),
}));

vi.mock("../../../src/components/auth/PasskeyRegistration", () => ({
	PasskeyRegistration: ({ onError }: { onError?: (error: Error) => void }) => (
		<button
			type="button"
			onClick={() =>
				onError?.(new ApiResponseError(403, "REAUTHENTICATION_REQUIRED", "Sign in again"))
			}
		>
			Set up passkey
		</button>
	),
}));

describe("SecondFactorGate, first passkey after a stale sign-in", () => {
	it("explains that the sign-in is too old and offers signing out", async () => {
		const screen = await render(<SecondFactorGate />);
		await userEvent.click(screen.getByRole("button", { name: "Set up passkey" }));

		await expect
			.element(screen.getByRole("alert"))
			.toHaveTextContent(
				"Your sign-in is more than 5 minutes old. Sign out and sign in again to set up your passkey.",
			);
		await expect.element(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
	});
});
