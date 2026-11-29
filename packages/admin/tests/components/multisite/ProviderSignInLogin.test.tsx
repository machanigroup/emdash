import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AdminBrandingProvider } from "../../../src/lib/admin-branding-context";
import { AuthProviderProvider } from "../../../src/lib/auth-provider-context";
import { render } from "../../utils/render.tsx";

vi.mock("../../../src/lib/api", async () => ({
	...(await vi.importActual<object>("../../../src/lib/api")),
	fetchAuthMode: vi.fn(async () => ({ authMode: "passkey", providersOnly: true })),
}));

Object.defineProperty(window, "PublicKeyCredential", {
	value: function PublicKeyCredential() {},
	writable: true,
});

const { LoginPage } = await import("../../../src/components/LoginPage");

const google = {
	id: "google",
	label: "Google",
	LoginButton: ({ label }: { label?: string }) => <a href="/oauth/google">{label ?? "Google"}</a>,
};

const LOGOS = [
	{ src: "/a.svg", name: "Machani Group" },
	{ src: "/b.svg", name: "Svasa Life" },
];

function renderLogin() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<AdminBrandingProvider adminBranding={{ siteName: "Machani Group", loginLogos: LOGOS }}>
				<AuthProviderProvider authProviders={{ google }}>
					<LoginPage />
				</AuthProviderProvider>
			</AdminBrandingProvider>
		</QueryClientProvider>,
	);
}

describe("LoginPage on a multi-site admin host", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("shows the logo tile, a Sign in heading, one Google button and the language selector", async () => {
		const screen = await renderLogin();

		await expect.element(screen.getByRole("heading", { name: "Sign in" })).toBeVisible();
		await expect.element(screen.getByRole("link", { name: "Continue with Google" })).toBeVisible();
		expect(screen.getByRole("link").elements()).toHaveLength(1);
		await expect.element(screen.getByRole("combobox", { name: "Language" })).toBeVisible();
		expect(screen.getByText("Sign in with Passkey").query()).toBeNull();
		expect(screen.getByText("Sign in with email link").query()).toBeNull();
	});

	it("rotates the company logos in the tile without listing company names", async () => {
		vi.useFakeTimers();
		const screen = await renderLogin();

		await expect.element(screen.getByRole("img", { name: "Machani Group" })).toBeInTheDocument();
		await expect.element(screen.getByRole("img", { name: "Svasa Life" })).not.toBeInTheDocument();
		expect(screen.getByText("Machani Group").query()).toBeNull();
		expect(screen.getByText("Svasa Life").query()).toBeNull();
		expect(screen.getByText(/Sign in to/).query()).toBeNull();

		await vi.advanceTimersByTimeAsync(2600);

		await expect.element(screen.getByRole("img", { name: "Svasa Life" })).toBeInTheDocument();
		await expect
			.element(screen.getByRole("img", { name: "Machani Group" }))
			.not.toBeInTheDocument();
	});
});
