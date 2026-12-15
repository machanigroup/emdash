import { Toasty } from "@cloudflare/kumo";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import type {
	ApiTokenCreateResult,
	ApiTokenInfo,
	CreateApiTokenInput,
} from "../../../src/lib/api/api-tokens.js";
import {
	AuthProviderProvider,
	type AuthProviders,
} from "../../../src/lib/auth-provider-context.js";
import { render } from "../../utils/render.js";

const mockFetchApiTokens = vi.fn<() => Promise<ApiTokenInfo[]>>();
const mockCreateApiToken = vi.fn<(input: CreateApiTokenInput) => Promise<ApiTokenCreateResult>>();
const mockRevokeApiToken = vi.fn<(id: string) => Promise<void>>();
const mockFetchPlugins = vi.fn();
const mockFetchManifest = vi.fn();
const mockFetchAuthMode = vi.fn();
const mockFetchDeploymentTokens = vi.fn<() => Promise<ApiTokenInfo[] | null>>();
const mockCreateDeploymentToken =
	vi.fn<(input: Required<CreateApiTokenInput>) => Promise<ApiTokenCreateResult>>();

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, to, ...props }: any) => (
			<a href={to} {...props}>
				{children}
			</a>
		),
	};
});

vi.mock("../../../src/lib/api/api-tokens.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/api-tokens.js");
	return {
		...actual,
		fetchApiTokens: () => mockFetchApiTokens(),
		createApiToken: (input: CreateApiTokenInput) => mockCreateApiToken(input),
		revokeApiToken: (id: string) => mockRevokeApiToken(id),
		fetchDeploymentTokens: () => mockFetchDeploymentTokens(),
		createDeploymentToken: (input: Required<CreateApiTokenInput>) =>
			mockCreateDeploymentToken(input),
	};
});

vi.mock("../../../src/lib/api/index.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/index.js");
	return {
		...actual,
		fetchManifest: () => mockFetchManifest(),
		fetchAuthMode: () => mockFetchAuthMode(),
	};
});

// WebAuthn isn't available here: confirming stands in for a passkey sign-in that succeeded.
vi.mock("../../../src/components/auth/PasskeyLogin.js", () => ({
	PasskeyLogin: ({
		onSuccess,
		buttonText,
	}: {
		onSuccess: (r: unknown) => void;
		buttonText: string;
	}) => (
		<button type="button" onClick={() => onSuccess({})}>
			{buttonText}
		</button>
	),
}));

vi.mock("../../../src/lib/api/plugins.js", async () => {
	const actual = await vi.importActual("../../../src/lib/api/plugins.js");
	return {
		...actual,
		fetchPlugins: () => mockFetchPlugins(),
	};
});

const { ApiTokenSettings } = await import("../../../src/components/settings/ApiTokenSettings.js");
const { ApiResponseError } = await import("../../../src/lib/api/client.js");

const signInRequired = () =>
	new ApiResponseError(
		403,
		"REAUTHENTICATION_REQUIRED",
		"Sign in again, with your passkey or your sign-in provider, to create an IT dashboard token",
	);

const token: ApiTokenInfo = {
	id: "token-1",
	name: "CI token",
	prefix: "emd_abc",
	scopes: ["content:read"],
	userId: "user-1",
	expiresAt: "2027-01-01T00:00:00.000Z",
	lastUsedAt: null,
	createdAt: "2026-01-01T00:00:00.000Z",
};

const createdToken: ApiTokenCreateResult = {
	token: "emd_secret-token-value",
	info: token,
};

function Wrapper({ children }: { children: React.ReactNode }) {
	const queryClient = new QueryClient({
		defaultOptions: {
			queries: { retry: false },
			mutations: { retry: false },
		},
	});
	return (
		<Toasty>
			<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
		</Toasty>
	);
}

/** A sign-in provider's button, as the auth provider modules render it: a link that starts its sign-in. */
const google = {
	id: "google",
	label: "Google",
	LoginButton: ({ label }: { label?: string }) => (
		<a href="/_emdash/api/auth/oauth/google">{label ?? "Google"}</a>
	),
};

async function renderApiTokenSettings(authProviders: AuthProviders = {}) {
	return render(
		<AuthProviderProvider authProviders={authProviders}>
			<ApiTokenSettings />
		</AuthProviderProvider>,
		{ wrapper: Wrapper },
	);
}

beforeEach(() => {
	vi.clearAllMocks();
	mockFetchApiTokens.mockResolvedValue([]);
	mockFetchPlugins.mockResolvedValue([]);
	mockCreateApiToken.mockResolvedValue(createdToken);
	mockRevokeApiToken.mockResolvedValue(undefined);
	mockFetchManifest.mockResolvedValue({ collections: {}, plugins: {} });
	mockFetchAuthMode.mockResolvedValue({ authMode: "passkey" });
	mockFetchDeploymentTokens.mockResolvedValue([]);
	mockCreateDeploymentToken.mockResolvedValue({
		token: "ec_pat_it-dashboard-secret",
		info: { ...token, id: "token-it", name: "mgneb desktop", scopes: [...IT_SCOPES] },
	});
});

const IT_SCOPES = [
	"multisite:read",
	"multisite:sites",
	"multisite:people",
	"multisite:teams",
	"multisite:plugins",
	"multisite:settings",
	"multisite:webhooks",
	"audit:read",
];

const DAY = 24 * 60 * 60 * 1000;

describe("ApiTokenSettings IT dashboard preset", () => {
	it("selects exactly the deployment scopes and 30 days on a single site", async () => {
		const screen = await renderApiTokenSettings();
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		await expect
			.element(screen.getByRole("textbox", { name: "Token Name" }))
			.toHaveValue("mgneb desktop");
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));

		await vi.waitFor(() => expect(mockCreateApiToken).toHaveBeenCalled());
		const input = mockCreateApiToken.mock.calls[0]![0];
		expect(input.scopes.toSorted()).toEqual(IT_SCOPES.toSorted());
		const days = (new Date(input.expiresAt!).getTime() - Date.now()) / DAY;
		expect(days).toBeGreaterThan(29);
		expect(days).toBeLessThanOrEqual(30);
	});

	it("on a multi-site admin host, creates IT dashboard tokens in their own section", async () => {
		mockFetchManifest.mockResolvedValue({
			collections: {},
			plugins: {},
			multiSite: { siteId: null },
		});
		const screen = await renderApiTokenSettings();
		await expect
			.element(screen.getByRole("heading", { name: "IT dashboard tokens" }))
			.toBeVisible();

		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		expect(screen.getByRole("checkbox", { name: /Manage people and roles/ }).query()).toBeNull();
		await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		const section = screen.getByRole("region", { name: "IT dashboard tokens" });
		await userEvent.click(section.getByRole("button", { name: "Create Token" }));
		await vi.waitFor(() => expect(mockCreateDeploymentToken).toHaveBeenCalled());
		const input = mockCreateDeploymentToken.mock.calls[0]![0];
		expect(input).toMatchObject({ name: "mgneb desktop", scopes: IT_SCOPES });
		const days = (new Date(input.expiresAt).getTime() - Date.now()) / DAY;
		expect(days).toBeGreaterThan(29);
		expect(days).toBeLessThanOrEqual(30);
		expect(mockCreateApiToken).not.toHaveBeenCalled();

		const created = screen.getByTestId("it-dashboard-token-created");
		await expect
			.element(created)
			.toHaveTextContent(
				"Paste it into mgneb desktop. It is stored in your Keychain, never on disk.",
			);
		expect(screen.getByText("ec_pat_it-dashboard-secret").query()).toBeNull();
	});

	it("creates a Console token with the read, people and access scopes for 30 days", async () => {
		mockFetchManifest.mockResolvedValue({
			collections: {},
			plugins: {},
			multiSite: { siteId: null },
		});
		const screen = await renderApiTokenSettings();
		await userEvent.click(screen.getByRole("button", { name: "Console" }));
		const section = screen.getByRole("region", { name: "IT dashboard tokens" });
		await userEvent.click(section.getByRole("button", { name: "Create Token" }));
		await vi.waitFor(() => expect(mockCreateDeploymentToken).toHaveBeenCalled());
		const input = mockCreateDeploymentToken.mock.calls[0]![0];
		expect(input).toMatchObject({
			name: "Console",
			scopes: ["multisite:read", "multisite:people", "multisite:access"],
		});
		const days = (new Date(input.expiresAt).getTime() - Date.now()) / DAY;
		expect(days).toBeGreaterThan(29);
		expect(days).toBeLessThanOrEqual(30);
		await expect
			.element(screen.getByTestId("it-dashboard-token-created"))
			.toHaveTextContent("Paste it into Console.");
	});

	it("hides the section from people who aren't Deployment Admins", async () => {
		mockFetchManifest.mockResolvedValue({
			collections: {},
			plugins: {},
			multiSite: { siteId: null },
		});
		mockFetchDeploymentTokens.mockResolvedValue(null);
		const screen = await renderApiTokenSettings();
		await expect
			.element(screen.getByRole("heading", { name: "API Tokens", level: 1 }))
			.toBeVisible();
		await vi.waitFor(() => expect(mockFetchDeploymentTokens).toHaveBeenCalled());
		expect(screen.getByRole("heading", { name: "IT dashboard tokens" }).query()).toBeNull();
	});
});

describe("ApiTokenSettings IT dashboard safeguards", () => {
	const multiSiteManifest = { collections: {}, plugins: {}, multiSite: { siteId: null } };

	it("asks for a fresh sign-in, confirms with a passkey, then creates the token", async () => {
		mockFetchManifest.mockResolvedValue(multiSiteManifest);
		mockCreateDeploymentToken.mockRejectedValueOnce(signInRequired());
		const screen = await renderApiTokenSettings();
		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		const section = screen.getByRole("region", { name: "IT dashboard tokens" });
		await userEvent.click(section.getByRole("button", { name: "Create Token" }));

		const dialog = screen.getByRole("dialog", { name: "Confirm it's you" });
		await expect.element(dialog).toBeVisible();
		expect(screen.getByRole("alert").query()).toBeNull();
		await userEvent.click(dialog.getByRole("button", { name: "Continue with passkey" }));

		await expect.element(screen.getByTestId("it-dashboard-token-created")).toBeVisible();
		expect(mockCreateDeploymentToken).toHaveBeenCalledTimes(2);
		expect(mockCreateDeploymentToken.mock.calls[1]![0]).toEqual(
			mockCreateDeploymentToken.mock.calls[0]![0],
		);
	});

	it("asks for a fresh sign-in for the preset on a single site", async () => {
		mockCreateApiToken.mockRejectedValueOnce(signInRequired());
		const screen = await renderApiTokenSettings();
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));

		const dialog = screen.getByRole("dialog", { name: "Confirm it's you" });
		await userEvent.click(dialog.getByRole("button", { name: "Continue with passkey" }));
		await expect.element(screen.getByText("Token created: CI token")).toBeVisible();
		expect(mockCreateApiToken).toHaveBeenCalledTimes(2);
	});

	it("on a providers-only admin, offers the sign-in provider instead of a passkey", async () => {
		mockFetchManifest.mockResolvedValue(multiSiteManifest);
		mockFetchAuthMode.mockResolvedValue({ authMode: "passkey", providersOnly: true });
		mockCreateDeploymentToken.mockRejectedValueOnce(signInRequired());
		const screen = await renderApiTokenSettings({ google });
		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		const section = screen.getByRole("region", { name: "IT dashboard tokens" });
		await userEvent.click(section.getByRole("button", { name: "Create Token" }));

		const dialog = screen.getByRole("dialog", { name: "Confirm it's you" });
		await expect
			.element(dialog.getByRole("link", { name: "Continue with Google" }))
			.toHaveAttribute("href", "/_emdash/api/auth/oauth/google");
		expect(dialog.getByRole("button", { name: "Continue with passkey" }).query()).toBeNull();
		await expect.element(dialog).toHaveTextContent(/create the token within 5 minutes/);
		expect(screen.getByRole("alert").query()).toBeNull();
	});

	it("offers both a passkey and the sign-in provider where the deployment has both", async () => {
		mockCreateApiToken.mockRejectedValueOnce(signInRequired());
		const screen = await renderApiTokenSettings({ google });
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await userEvent.click(screen.getByRole("button", { name: "IT dashboard (mgneb desktop)" }));
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));

		const dialog = screen.getByRole("dialog", { name: "Confirm it's you" });
		await expect
			.element(dialog.getByRole("button", { name: "Continue with passkey" }))
			.toBeVisible();
		await expect.element(dialog.getByRole("link", { name: "Continue with Google" })).toBeVisible();
	});

	it("shows scopes by their labels, not their identifiers", async () => {
		mockFetchManifest.mockResolvedValue(multiSiteManifest);
		mockFetchApiTokens.mockResolvedValue([{ ...token, scopes: ["content:read", "admin"] }]);
		mockFetchDeploymentTokens.mockResolvedValue([
			{ ...token, id: "token-it", name: "mgneb desktop", scopes: [...IT_SCOPES] },
		]);
		const screen = await renderApiTokenSettings();
		const section = screen.getByRole("region", { name: "IT dashboard tokens" });
		await expect.element(section.getByText(/Manage people and roles/)).toBeVisible();
		await expect.element(section.getByText(/Audit history/)).toBeVisible();
		await expect.element(screen.getByText("Content Read, Admin").first()).toBeVisible();
		expect(document.body.textContent).not.toMatch(/multisite:|audit:read|content:read/);
	});

	it("shows token names as text, never as markup", async () => {
		const name = '<img src="x" data-injected onerror="window.__tokenXss = 1">';
		mockFetchManifest.mockResolvedValue(multiSiteManifest);
		mockFetchApiTokens.mockResolvedValue([{ ...token, name }]);
		mockFetchDeploymentTokens.mockResolvedValue([
			{ ...token, id: "token-it", name, scopes: [...IT_SCOPES] },
		]);
		const screen = await renderApiTokenSettings();
		await vi.waitFor(() =>
			// The API token shows in the table and its narrow-screen card, the IT token once.
			expect(screen.getByText(name, { exact: true }).elements()).toHaveLength(3),
		);
		expect(document.querySelector("[data-injected]")).toBeNull();
		expect((window as { __tokenXss?: number }).__tokenXss).toBeUndefined();
	});
});

describe("ApiTokenSettings", () => {
	it("shows the shared frame while tokens load", async () => {
		mockFetchApiTokens.mockReturnValue(new Promise(() => undefined));
		const screen = await renderApiTokenSettings();

		await expect
			.element(screen.getByRole("heading", { name: "API Tokens", level: 1 }))
			.toBeInTheDocument();
		await expect.element(screen.getByText("Loading...")).toBeInTheDocument();
		expect(screen.getByRole("button", { name: "Create Token" }).query()).toBeNull();
	});

	it("shows a load failure without token actions", async () => {
		mockFetchApiTokens.mockRejectedValue(new Error("Token service unavailable"));
		const screen = await renderApiTokenSettings();

		await expect.element(screen.getByRole("alert")).toHaveTextContent("An error occurred");
		await expect.element(screen.getByRole("alert")).toHaveTextContent("Token service unavailable");
		expect(screen.getByRole("button", { name: "Create Token" }).query()).toBeNull();
	});

	it("shows the empty state and opens the creation form", async () => {
		const screen = await renderApiTokenSettings();

		await expect
			.element(screen.getByText("No API tokens yet. Create one to get started."))
			.toBeInTheDocument();
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await expect.element(screen.getByRole("textbox", { name: "Token Name" })).toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Create Token" })).toBeDisabled();
	});

	it("creates a token and preserves its one-time reveal flow", async () => {
		const clipboardWrite = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
		const screen = await renderApiTokenSettings();
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await screen.getByRole("textbox", { name: "Token Name" }).fill(" CI token ");
		await userEvent.click(screen.getByRole("checkbox", { name: /Content Read/ }));
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));

		await vi.waitFor(() => {
			expect(mockCreateApiToken).toHaveBeenCalledWith(
				expect.objectContaining({
					name: "CI token",
					scopes: ["content:read"],
					expiresAt: expect.any(String),
				}),
			);
		});
		await expect.element(screen.getByText("Token created: CI token")).toBeInTheDocument();
		expect(screen.getByText("emd_secret-token-value").query()).toBeNull();

		await userEvent.click(screen.getByRole("button", { name: "Show token" }));
		await expect.element(screen.getByText("emd_secret-token-value")).toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Hide token" })).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "Copy token" }));
		expect(clipboardWrite).toHaveBeenCalledWith("emd_secret-token-value");
		await expect.element(screen.getByText("Copied to clipboard")).toBeInTheDocument();
		clipboardWrite.mockRestore();
	});

	it("keeps the one-time token visible when the token list refetch fails", async () => {
		mockFetchApiTokens
			.mockResolvedValueOnce([])
			.mockRejectedValueOnce(new Error("Token list refetch failed"));
		const screen = await renderApiTokenSettings();

		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));
		await screen.getByRole("textbox", { name: "Token Name" }).fill("CI token");
		await userEvent.click(screen.getByRole("checkbox", { name: /Content Read/ }));
		await userEvent.click(screen.getByRole("button", { name: "Create Token" }));

		await vi.waitFor(() => expect(mockFetchApiTokens.mock.calls.length).toBeGreaterThanOrEqual(2));
		await expect.element(screen.getByText("Token created: CI token")).toBeInTheDocument();
		await expect.element(screen.getByRole("button", { name: "Show token" })).toBeInTheDocument();
		expect(screen.getByRole("alert").query()).toBeNull();
	});

	it("shows the created date from the stored UTC instant, not the viewer's local zone", async () => {
		const storedCreatedAt = "2026-05-20 02:00:00";
		const format = new Intl.DateTimeFormat("en", { dateStyle: "medium" });
		const correct = format.format(new Date(Date.UTC(2026, 4, 20, 2, 0, 0)));
		const localMisread = format.format(new Date(storedCreatedAt));
		expect(correct).not.toBe(localMisread);

		mockFetchApiTokens.mockResolvedValue([{ ...token, createdAt: storedCreatedAt }]);
		const screen = await renderApiTokenSettings();

		await expect.element(screen.getByText("CI token").first()).toBeInTheDocument();
		await expect.element(screen.getByText(correct).first()).toBeInTheDocument();
		expect(screen.getByText(localMisread).query()).toBeNull();
	});

	it("requires confirmation before revoking a token", async () => {
		mockFetchApiTokens.mockResolvedValue([token]);
		const screen = await renderApiTokenSettings();
		await expect.element(screen.getByText("CI token").first()).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "Revoke token CI token" }).first());
		await expect.element(screen.getByRole("heading", { name: "Revoke?" })).toBeInTheDocument();
		expect(mockRevokeApiToken).not.toHaveBeenCalled();
		screen.getByRole("button", { name: "Confirm" }).element().click();

		await vi.waitFor(() => {
			expect(mockRevokeApiToken).toHaveBeenCalledWith("token-1");
		});
	});

	it("keeps the revoke dialog open and displays mutation errors", async () => {
		mockFetchApiTokens.mockResolvedValue([token]);
		mockRevokeApiToken.mockRejectedValue(new Error("Token is still in use"));
		const screen = await renderApiTokenSettings();
		await expect.element(screen.getByText("CI token").first()).toBeInTheDocument();

		await userEvent.click(screen.getByRole("button", { name: "Revoke token CI token" }).first());
		screen.getByRole("button", { name: "Confirm" }).element().click();

		await expect.element(screen.getByRole("alert")).toHaveTextContent("Token is still in use");
		await expect.element(screen.getByRole("heading", { name: "Revoke?" })).toBeInTheDocument();
	});
});
