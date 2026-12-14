import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../dist/styles.css";
import { LoginButton as GoogleLoginButton } from "../../../core/src/auth/providers/google-admin.tsx";
import { AdminBrandingProvider, type AdminBranding } from "../../src/lib/admin-branding-context";
import { AuthProviderProvider, type AuthProviderModule } from "../../src/lib/auth-provider-context";
import { render } from "../utils/render";

/**
 * Every sign-in screen, light and dark, on a desktop and a phone: the side panel (or the phone's
 * short header), one h1, nothing scrolling sideways, the help contact, and the build in the
 * bottom-right corner in readable contrast. With VITE_SIGNIN_SHOTS=1, each screen is saved as
 * __signin_shots__/real-hosted-<state>-<theme>-<device>.png next to this file.
 */

const api = vi.hoisted(() => ({
	apiFetch: vi.fn(),
	fetchAuthMode: vi.fn(),
}));
vi.mock("../../src/lib/api/client", async () => ({
	...(await vi.importActual<object>("../../src/lib/api/client")),
	...api,
}));
vi.mock("../../src/lib/admin-build.js", async () => ({
	ADMIN_BUILD: { version: (await import("../../package.json")).default.version, commit: "dev" },
}));
vi.mock("@tanstack/react-router", async () => ({
	...(await vi.importActual<object>("@tanstack/react-router")),
	Link: ({ children, to, ...props }: { children: React.ReactNode; to: string }) => (
		<a href={to} {...props}>
			{children}
		</a>
	),
	useNavigate: () => vi.fn(),
}));
vi.mock("../../src/components/RouterLinkButton.js", () => ({
	RouterLinkButton: ({ children, to }: { children: React.ReactNode; to: string }) => (
		<a href={to} className="inline-flex w-full justify-center p-2 text-sm">
			{children}
		</a>
	),
}));

Object.defineProperty(window, "PublicKeyCredential", {
	value: function PublicKeyCredential() {},
	writable: true,
});

const { LoginPage } = await import("../../src/components/LoginPage");
const { MagicLinkConfirmPage } = await import("../../src/components/MagicLinkConfirmPage");
const { SetupWizard } = await import("../../src/components/SetupWizard");

/** Set VITE_SIGNIN_SHOTS=1 to save each screen under tests/components/__signin_shots__. */
const SAVE_SHOTS = import.meta.env.VITE_SIGNIN_SHOTS === "1";

const google: AuthProviderModule = {
	id: "google",
	label: "Google",
	LoginButton: GoogleLoginButton,
};

const SITES = [
	"Azara Beach House",
	"Machani Group",
	"Regalium",
	"Svasa Homes",
	"Svasa Life",
	"Tresa Motors",
	"Xarpie Labs",
];

const BRANDING: AdminBranding = {
	siteName: "Machani Group",
	copyright: "Machani Group",
	helpContact: { label: "Contact Machani Group IT" },
};

function json(data: unknown, status = 200) {
	return new Response(JSON.stringify({ data }), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function failure(code: string, status = 400) {
	return new Response(JSON.stringify({ error: { code, message: code } }), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

let verifyResponse: () => Response = () => json({ success: true });

beforeEach(() => {
	api.fetchAuthMode.mockResolvedValue({ authMode: "passkey" });
	api.apiFetch.mockImplementation(async (url: string) => {
		if (url.includes("/setup/status"))
			return json({ needsSetup: true, multiSite: { signInDomains: ["machanigroup.com"] } });
		if (url.includes("/magic-link/send")) return json({ success: true });
		if (url.includes("/magic-link/verify")) return verifyResponse();
		if (url.includes("/passkey/options"))
			return json({ options: { challenge: "AAAA", rpId: "localhost" } });
		return json({});
	});
	verifyResponse = () => json({ success: true });
	window.history.replaceState({}, "", window.location.pathname);
});

afterEach(() => {
	document.documentElement.removeAttribute("data-mode");
	vi.restoreAllMocks();
});

type Screen = Awaited<ReturnType<typeof render>>;

interface State {
	name: string;
	hosted?: boolean;
	ui: () => React.ReactElement;
	/** Moves the rendered page into the state. */
	reach?: (screen: Screen) => Promise<void>;
	heading: string;
	/** A first run has no websites to list yet. */
	noSites?: boolean;
}

const hostedMode = { authMode: "passkey", providersOnly: true, sites: SITES };

const STATES: State[] = [
	{ name: "google", hosted: true, ui: () => <LoginPage />, heading: "Sign in" },
	{
		name: "no-invitation",
		hosted: true,
		ui: () => {
			window.history.replaceState({}, "", "?error=signup_not_allowed&message=x");
			return <LoginPage />;
		},
		heading: "Sign in",
	},
	{
		name: "first-run-setup",
		hosted: true,
		ui: () => <SetupWizard />,
		heading: "Set up your organizations",
		noSites: true,
	},
	{ name: "start", ui: () => <LoginPage />, heading: "Sign in" },
	{
		name: "email-link",
		ui: () => <LoginPage />,
		reach: async (screen) => {
			await screen.getByRole("button", { name: "Email me a sign-in link" }).click();
		},
		heading: "Email me a sign-in link",
	},
	{
		name: "check-email",
		ui: () => <LoginPage />,
		reach: async (screen) => {
			await screen.getByRole("button", { name: "Email me a sign-in link" }).click();
			await screen.getByLabelText("Email address").fill("priya@machanigroup.com");
			await screen.getByRole("button", { name: "Send sign-in link" }).click();
		},
		heading: "Check your email",
	},
	{
		name: "finish-from-link",
		ui: () => <MagicLinkConfirmPage token="token" redirectUrl="/_emdash/admin" />,
		heading: "Finish signing in",
	},
	{
		name: "link-expired",
		ui: () => <MagicLinkConfirmPage token="token" redirectUrl="/_emdash/admin" />,
		reach: async (screen) => {
			verifyResponse = () => failure("TOKEN_EXPIRED");
			await screen.getByRole("button", { name: "Continue" }).click();
			await expect.element(screen.getByRole("alert")).toBeVisible();
		},
		heading: "Finish signing in",
	},
	{
		name: "passkey",
		ui: () => <LoginPage />,
		reach: async (screen) => {
			Object.defineProperty(navigator, "credentials", {
				configurable: true,
				value: {
					get: () => Promise.reject(new DOMException("cancelled", "NotAllowedError")),
				},
			});
			await screen.getByRole("button", { name: "Use a passkey" }).click();
			await expect.element(screen.getByText(/Authentication was cancelled/)).toBeVisible();
		},
		heading: "Sign in",
	},
];

const DEVICES = [
	{ name: "desktop", width: 1440, height: 900 },
	{ name: "phone", width: 390, height: 844 },
] as const;

/** An opaque CSS colour as sRGB channels, read back from a canvas so any colour syntax works. */
function rgb(color: string): [number, number, number, number] {
	const canvas = document.createElement("canvas");
	canvas.width = canvas.height = 1;
	const context = canvas.getContext("2d")!;
	context.fillStyle = color;
	context.fillRect(0, 0, 1, 1);
	const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data;
	return [r!, g!, b!, a!];
}

function backgroundOf(element: Element): string {
	for (let node: Element | null = element; node; node = node.parentElement) {
		const background = getComputedStyle(node).backgroundColor;
		if (rgb(background)[3] === 255) return background;
	}
	return getComputedStyle(document.body).backgroundColor;
}

function luminance([r, g, b]: [number, number, number, number]) {
	const channel = (value: number) => {
		const c = value / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(element: Element): number {
	const fg = luminance(rgb(getComputedStyle(element).color));
	const bg = luminance(rgb(backgroundOf(element)));
	return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
}

describe.each(DEVICES)("sign-in screens on a $name", (device) => {
	describe.each(["light", "dark"] as const)("%s", (theme) => {
		it.each(STATES.map((state) => [state.name, state] as const))("%s", async (_name, state) => {
			await page.viewport(device.width, device.height);
			document.documentElement.setAttribute("data-mode", theme);
			api.fetchAuthMode.mockResolvedValue(state.hosted ? hostedMode : { authMode: "passkey" });

			const screen = await render(
				<AdminBrandingProvider adminBranding={BRANDING}>
					<AuthProviderProvider authProviders={state.hosted ? { google } : { google }}>
						{state.ui()}
					</AuthProviderProvider>
				</AdminBrandingProvider>,
			);
			await expect.element(screen.getByRole("heading", { level: 1 })).toBeVisible();
			await state.reach?.(screen);
			await expect
				.element(screen.getByRole("heading", { level: 1, name: state.heading }))
				.toBeVisible();

			expect(screen.container.querySelectorAll("h1")).toHaveLength(1);
			const root = document.documentElement;
			expect(root.scrollWidth, "scrolls sideways").toBeLessThanOrEqual(root.clientWidth);

			const story = screen.container.querySelector('[data-testid="sign-in-story"]');
			const phoneHeader = screen.container.querySelector('[data-testid="sign-in-phone-header"]');
			if (device.name === "desktop") {
				expect(story).not.toBeNull();
				expect(phoneHeader).toBeNull();
				expect(story!.textContent).toContain("What happens when you sign in");
				if (state.hosted) {
					expect(story!.textContent).toContain(
						"Every company's website, written and published in one place.",
					);
					if (!state.noSites) for (const site of SITES) expect(story!.textContent).toContain(site);
				}
			} else {
				expect(story).toBeNull();
				expect(phoneHeader).not.toBeNull();
			}
			expect(screen.container.textContent).not.toMatch(/production|staging|data mode/i);

			const help = screen.getByTestId("sign-in-help");
			await expect.element(help).toHaveTextContent("Can't sign in? Contact Machani Group IT");
			expect(help.element().querySelector("a")).toBeNull();

			const version = screen.getByTestId("sign-in-version").element();
			expect(version.textContent).toMatch(/^Version \d+\.\d+\.\d+/);
			expect(contrast(version), "version contrast").toBeGreaterThanOrEqual(4.5);
			const copyright = screen.getByTestId("sign-in-copyright").element();
			expect(copyright.textContent).toBe(
				`© ${new Date().getFullYear()} Machani Group. All rights reserved.`,
			);
			expect(contrast(copyright), "copyright contrast").toBeGreaterThanOrEqual(4.5);

			const box = version.getBoundingClientRect();
			const pageHeight = Math.max(root.scrollHeight, window.innerHeight);
			expect(window.innerWidth - box.right, "version at the right").toBeLessThanOrEqual(48);
			expect(
				pageHeight - (box.bottom + window.scrollY),
				"version at the bottom",
			).toBeLessThanOrEqual(48);

			if (SAVE_SHOTS) {
				await page.screenshot({
					path: `__signin_shots__/real-hosted-${state.name}-${theme}-${device.name}.png`,
					element: screen.container,
				});
			}
		});
	});
});

describe("sign-in keyboard and help contact", () => {
	it("reaches every control with Tab and shows a focus ring", async () => {
		await page.viewport(1440, 900);
		const screen = await render(
			<AdminBrandingProvider adminBranding={BRANDING}>
				<AuthProviderProvider authProviders={{ google }}>
					<LoginPage />
				</AuthProviderProvider>
			</AdminBrandingProvider>,
		);
		await expect.element(screen.getByRole("button", { name: "Use a passkey" })).toBeVisible();
		const seen: string[] = [];
		for (let i = 0; i < 8; i++) {
			await userEvent.tab();
			const active = document.activeElement as HTMLElement;
			if (!active.matches("a, button, input, select, [role=combobox]")) continue;
			seen.push((active.textContent ?? "").trim());
			const style = getComputedStyle(active);
			expect(
				style.outlineStyle !== "none" || style.boxShadow !== "none",
				`focus ring on ${active.textContent}`,
			).toBe(true);
		}
		expect(seen).toEqual(
			expect.arrayContaining(["Continue with Google", "Email me a sign-in link", "Use a passkey"]),
		);
	});

	it("links the help contact only to a mailto: or https: address", async () => {
		for (const [href, linked] of [
			["mailto:it@example.com", true],
			["https://example.com/help", true],
			["javascript:alert(1)", false],
		] as const) {
			const screen = await render(
				<AdminBrandingProvider
					adminBranding={{ ...BRANDING, helpContact: { label: "Contact IT", href } }}
				>
					<LoginPage />
				</AdminBrandingProvider>,
			);
			await expect.element(screen.getByTestId("sign-in-help")).toBeVisible();
			const link = screen.getByTestId("sign-in-help").element().querySelector("a");
			expect(link?.getAttribute("href") ?? null).toBe(linked ? href : null);
			await screen.unmount();
		}
	});

	it("hides the help line and the copyright when they aren't configured, but always shows the build", async () => {
		const screen = await render(<LoginPage />);
		await expect.element(screen.getByTestId("sign-in-version")).toBeVisible();
		expect(screen.getByTestId("sign-in-help").query()).toBeNull();
		expect(screen.getByTestId("sign-in-copyright").query()).toBeNull();
	});
});
