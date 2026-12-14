import { setupI18n } from "@lingui/core";
import { I18nProvider } from "@lingui/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { loginHelp as AtprotoLoginHelp } from "../../../auth-atproto/src/admin.js";
import { AdminBrandingProvider } from "../../src/lib/admin-branding-context";
import { AuthProviderProvider } from "../../src/lib/auth-provider-context";
import type { AuthProviderModule } from "../../src/lib/auth-provider-context";
import { loadMessages } from "../../src/locales/loadMessages.js";
import { render } from "../utils/render.tsx";

// Mock router
vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, ...props }: any) => (
			<a href={to} {...props}>
				{children}
			</a>
		),
		useNavigate: () => vi.fn(),
	};
});

// Mock API — keep a reference so tests can override fetchAuthMode
const mockFetchAuthMode = vi.fn().mockResolvedValue({
	authMode: "passkey",
});

vi.mock("../../src/lib/api", async () => {
	const actual = await vi.importActual("../../src/lib/api");
	return {
		...actual,
		fetchAuthMode: (...args: unknown[]) => mockFetchAuthMode(...args),
		apiFetch: vi
			.fn()
			.mockResolvedValue(new Response(JSON.stringify({ success: true }), { status: 200 })),
	};
});

// Mock WebAuthn APIs so PasskeyLogin doesn't bail out
Object.defineProperty(window, "PublicKeyCredential", {
	value: function PublicKeyCredential() {},
	writable: true,
});

// Import after mocks
const { LoginPage } = await import("../../src/components/LoginPage");

function QueryWrapper({ children }: { children: React.ReactNode }) {
	const qc = new QueryClient({
		defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
	});
	return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
}

describe("LoginPage", () => {
	beforeEach(() => {
		// Clean URL params
		window.history.replaceState({}, "", window.location.pathname);
		// Reset auth mode mock to the default passkey response
		mockFetchAuthMode.mockReset();
		mockFetchAuthMode.mockResolvedValue({ authMode: "passkey" });
	});

	it("shows passkey login button when authMode is passkey", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		await expect.element(screen.getByRole("button", { name: "Use a passkey" })).toBeInTheDocument();
	});

	it("shows the 'Email me a sign-in link' button", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		await expect
			.element(screen.getByRole("button", { name: "Email me a sign-in link" }))
			.toBeInTheDocument();
	});

	it("clicking email link button switches to magic link form", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		const emailButton = screen.getByRole("button", { name: "Email me a sign-in link" });
		await emailButton.click();
		// Heading should change
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Email me a sign-in link" }))
			.toBeInTheDocument();
	});

	it("magic link form has email input and submit button", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		// Switch to magic link
		await screen.getByRole("button", { name: "Email me a sign-in link" }).click();
		// Check for email input (by placeholder)
		await expect.element(screen.getByPlaceholder("you@example.com")).toBeInTheDocument();
		// Check for submit button
		await expect
			.element(screen.getByRole("button", { name: "Send sign-in link" }))
			.toBeInTheDocument();
	});

	it("'Other ways to sign in' from the email form returns to the start", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		// Switch to magic link
		await screen.getByRole("button", { name: "Email me a sign-in link" }).click();
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Email me a sign-in link" }))
			.toBeInTheDocument();
		// Click back
		await screen.getByRole("button", { name: "Other ways to sign in" }).click();
		// Should see passkey button again
		await expect.element(screen.getByRole("button", { name: "Use a passkey" })).toBeInTheDocument();
	});

	it("hides sign up link when signup is not enabled", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		// Wait for manifest to load (passkey button appears)
		await expect.element(screen.getByRole("button", { name: "Use a passkey" })).toBeInTheDocument();
		// Sign up link should NOT be present
		expect(screen.getByText("Sign up").query()).toBeNull();
	});

	it("shows sign up link when signup is enabled", async () => {
		mockFetchAuthMode.mockResolvedValueOnce({
			authMode: "passkey",
			signupEnabled: true,
		});

		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		await expect.element(screen.getByText("Sign up")).toBeInTheDocument();
	});

	// Regression test for #639 / PR #705: the login page must reflect the
	// configured admin.logo/siteName (white-label branding), not the stock
	// hardcoded EmDash mark — same as the Sidebar and SetupWizard already do.
	it("renders the configured admin logo and site name instead of the stock EmDash mark", async () => {
		const screen = await render(
			<QueryWrapper>
				<AdminBrandingProvider
					adminBranding={{ logo: "https://example.com/logo.png", siteName: "Acme CMS" }}
				>
					<LoginPage />
				</AdminBrandingProvider>
			</QueryWrapper>,
		);
		const logoImg = screen.getByRole("img", { name: "Acme CMS" });
		await expect.element(logoImg).toBeInTheDocument();
		expect(logoImg.element().getAttribute("src")).toBe("https://example.com/logo.png");
		// The stock lockup must not also be rendered
		expect(screen.getByRole("img", { name: "EmDash" }).query()).toBeNull();
	});

	it("falls back to the stock EmDash mark when no admin branding is configured", async () => {
		const screen = await render(
			<QueryWrapper>
				<LoginPage />
			</QueryWrapper>,
		);
		await expect.element(screen.getByRole("img", { name: "EmDash" })).toBeInTheDocument();
	});

	it("shows no help text for providers without a loginHelp export", async () => {
		const passwordProvider: AuthProviderModule = {
			id: "password",
			label: "Email & Password",
			LoginButton: () => <button type="button">Email & Password</button>,
			LoginForm: () => (
				<form data-testid="password-form">
					<input />
				</form>
			),
		};

		const screen = await render(
			<QueryWrapper>
				<AuthProviderProvider authProviders={{ password: passwordProvider }}>
					<LoginPage />
				</AuthProviderProvider>
			</QueryWrapper>,
		);

		await screen.getByRole("button", { name: "Email & Password" }).click();
		await expect
			.element(screen.getByRole("heading", { level: 1, name: "Sign in with Email & Password" }))
			.toBeInTheDocument();
		await expect.element(screen.getByTestId("password-form")).toBeInTheDocument();
		expect(screen.getByText("Enter your handle to sign in.").query()).toBeNull();
	});

	it("shows a provider's exported loginHelp string on its LoginForm", async () => {
		const handleProvider: AuthProviderModule = {
			id: "atproto-mock",
			label: "Mock Atmosphere",
			LoginButton: () => <button type="button">Mock Atmosphere</button>,
			LoginForm: () => (
				<form data-testid="handle-form">
					<input />
				</form>
			),
			loginHelp: "Enter your handle to sign in.",
		};

		const screen = await render(
			<QueryWrapper>
				<AuthProviderProvider authProviders={{ "atproto-mock": handleProvider }}>
					<LoginPage />
				</AuthProviderProvider>
			</QueryWrapper>,
		);

		await screen.getByRole("button", { name: "Mock Atmosphere" }).click();
		await expect.element(screen.getByText("Enter your handle to sign in.")).toBeInTheDocument();
		expect(screen.getByText("Continue with Mock Atmosphere.").query()).toBeNull();
	});

	it("renders AT Protocol help in the active admin locale", async () => {
		const i18n = setupI18n({
			locale: "ar",
			messages: {
				ar: await loadMessages("ar"),
				en: {},
			},
		});
		const provider: AuthProviderModule = {
			id: "atproto",
			label: "Atmosphere",
			LoginButton: () => <button type="button">Atmosphere</button>,
			LoginForm: () => <input aria-label="Handle" />,
			loginHelp: AtprotoLoginHelp,
		};
		const screen = await render(
			<I18nProvider i18n={i18n}>
				<AuthProviderProvider authProviders={{ atproto: provider }}>
					<LoginPage />
				</AuthProviderProvider>
			</I18nProvider>,
		);

		await screen.getByRole("button", { name: "Atmosphere" }).click();
		await expect.element(screen.getByText("أدخل معرّفك لتسجيل الدخول.")).toBeInTheDocument();
		expect(screen.getByText("Enter your handle to sign in.").query()).toBeNull();

		i18n.activate("en");
		await expect.element(screen.getByText("Enter your handle to sign in.")).toBeInTheDocument();
	});

	it("supports loginHelp exported as a component", async () => {
		function CustomHelp() {
			return <>Custom provider help.</>;
		}

		const customProvider: AuthProviderModule = {
			id: "custom",
			label: "Custom Provider",
			LoginButton: () => <button type="button">Custom Provider</button>,
			LoginForm: () => (
				<form data-testid="custom-form">
					<input />
				</form>
			),
			loginHelp: CustomHelp,
		};

		const screen = await render(
			<QueryWrapper>
				<AuthProviderProvider authProviders={{ custom: customProvider }}>
					<LoginPage />
				</AuthProviderProvider>
			</QueryWrapper>,
		);

		await screen.getByRole("button", { name: "Custom Provider" }).click();
		await expect.element(screen.getByText("Custom provider help.")).toBeInTheDocument();
		expect(screen.getByText("Continue with Custom Provider.").query()).toBeNull();
	});

	describe("on a shared admin that signs in through providers only", () => {
		const google: AuthProviderModule = {
			id: "google",
			label: "Google",
			LoginButton: () => <button type="button">Google</button>,
		};
		const branding = {
			siteName: "Machani Group",
			loginLogos: [
				{ src: "/a.svg", name: "Machani Group" },
				{ src: "/b.svg", name: "Svasa Life" },
			],
		};
		const renderShared = () =>
			render(
				<QueryWrapper>
					<AdminBrandingProvider adminBranding={branding}>
						<AuthProviderProvider authProviders={{ google }}>
							<LoginPage />
						</AuthProviderProvider>
					</AdminBrandingProvider>
				</QueryWrapper>,
			);

		beforeEach(() => {
			mockFetchAuthMode.mockResolvedValue({ authMode: "passkey", providersOnly: true });
		});

		it("shows the company logos, the provider button and no other sign-in method", async () => {
			const screen = await renderShared();
			await expect.element(screen.getByRole("button", { name: "Google" })).toBeVisible();
			await expect.element(screen.getByRole("img", { name: "Machani Group" })).toBeVisible();
			await expect
				.element(screen.getByRole("heading", { level: 1, name: "Sign in" }))
				.toBeInTheDocument();
			expect(screen.getByRole("button", { name: "Use a passkey" }).query()).toBeNull();
			expect(screen.getByRole("button", { name: "Email me a sign-in link" }).query()).toBeNull();
			const text = screen.container.textContent ?? "";
			expect(text).not.toContain("{");
		});

		it("lists the websites the server reports, and none it doesn't", async () => {
			mockFetchAuthMode.mockResolvedValue({
				authMode: "passkey",
				providersOnly: true,
				sites: ["Svasa Homes", "Tresa Motors"],
			});
			const screen = await renderShared();
			const sites = screen.getByTestId("sign-in-sites");
			await expect.element(sites).toHaveTextContent("Svasa Homes");
			await expect.element(sites).toHaveTextContent("Tresa Motors");
			expect(sites.element().textContent).not.toContain("Svasa Life");
		});

		it("shows the single brand logo when no login logos are configured", async () => {
			const screen = await render(
				<QueryWrapper>
					<AdminBrandingProvider
						adminBranding={{ logo: "https://example.com/logo.png", siteName: "Acme CMS" }}
					>
						<AuthProviderProvider authProviders={{ google }}>
							<LoginPage />
						</AuthProviderProvider>
					</AdminBrandingProvider>
				</QueryWrapper>,
			);
			await expect.element(screen.getByRole("img", { name: "Acme CMS" })).toBeVisible();
			await expect.element(screen.getByRole("button", { name: "Google" })).toBeVisible();
			expect(screen.container.textContent ?? "").not.toContain("Sign in to");
		});

		it("explains a refused sign-in by its error code, not the server's wording", async () => {
			window.history.replaceState(
				{},
				"",
				"?error=signup_not_allowed&message=Self-signup%20is%20not%20allowed",
			);
			const screen = await renderShared();
			const alert = screen.getByRole("alert");
			await expect.element(alert).toHaveTextContent("There's no invitation for that account");
			await expect.element(alert).toHaveTextContent("ask your administrator to invite you.");
			expect(alert.element().textContent).not.toContain("Self-signup");
		});

		it("falls back to the server's message for an error it doesn't know", async () => {
			window.history.replaceState(
				{},
				"",
				"?error=something_new&message=Something%20new%20went%20wrong",
			);
			const screen = await renderShared();
			await expect.element(screen.getByRole("alert")).toHaveTextContent("Something new went wrong");
		});
	});
});
