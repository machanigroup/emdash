/**
 * Adding a passkey from Settings, Security needs a sign-in from the last 5 minutes, so a stolen
 * session can't add a passkey of its own and then use it to pass "Confirm it's you". Removing one
 * needs the same, so a stolen session can't lock the owner out.
 */

import { test, expect } from "../fixtures";
import { createUser, Role } from "../fixtures/users";
import { addVirtualWebAuthnAuthenticator } from "../fixtures/virtual-authenticator";

test.describe("Adding a passkey", () => {
	test("a session without a recent sign-in is asked to sign in again and adds nothing", async ({
		admin,
		page,
	}) => {
		await admin.devBypassAuth();
		const removeAuthenticator = await addVirtualWebAuthnAuthenticator(page);
		try {
			await admin.goto("/settings/security");
			await admin.waitForShell();
			await expect(page.getByText("No passkeys registered yet.")).toBeVisible({ timeout: 15000 });

			await page.getByRole("button", { name: "Add Passkey" }).click();
			const options = page.waitForResponse(
				(response) =>
					new URL(response.url()).pathname === "/_emdash/api/auth/passkey/register/options",
			);
			await page.getByRole("button", { name: "Register Passkey" }).click();
			expect((await options).status()).toBe(403);

			const confirm = page.getByRole("dialog", { name: "Confirm it's you" });
			await expect(confirm).toBeVisible({ timeout: 10000 });
			await expect(
				confirm.getByText("Adding a passkey needs a sign-in from the last 5 minutes."),
			).toBeVisible();
			await page.keyboard.press("Escape");

			const passkeys = await page.request.get("/_emdash/api/auth/passkey");
			expect(((await passkeys.json()) as { data: { items: unknown[] } }).data.items).toEqual([]);
		} finally {
			await removeAuthenticator();
		}
	});

	test("someone who just signed in with a passkey adds another one and removes it", async ({
		browser,
	}) => {
		test.setTimeout(120_000);
		const context = await createUser(browser, { role: Role.EDITOR, name: "Second Key" });
		try {
			await context.request.post("/_emdash/api/auth/me", {
				headers: { "X-EmDash-Request": "1" },
				data: { action: "dismissWelcome" },
			});
			const page = context.pages()[0]!;
			const removeAuthenticator = await addVirtualWebAuthnAuthenticator(page);
			try {
				await page.goto("/_emdash/admin/settings/security");
				await page.getByRole("button", { name: "Add Passkey" }).click();
				await page.getByRole("button", { name: "Register Passkey" }).click();
				await expect(page.getByText("Passkey added successfully")).toBeVisible({
					timeout: 15000,
				});

				const passkeys = await page.request.get("/_emdash/api/auth/passkey");
				expect(((await passkeys.json()) as { data: { items: unknown[] } }).data.items).toHaveLength(
					2,
				);

				const remove = page.getByRole("button", { name: /^Remove / }).first();
				await remove.click();
				const removed = page.waitForResponse(
					(response) =>
						response.request().method() === "DELETE" &&
						new URL(response.url()).pathname.startsWith("/_emdash/api/auth/passkey/"),
				);
				await page.getByRole("button", { name: "Remove", exact: true }).click();
				expect((await removed).status()).toBe(200);
				await expect(page.getByText("Passkey removed")).toBeVisible({ timeout: 15000 });
				await expect(page.getByRole("dialog", { name: "Confirm it's you" })).toHaveCount(0);

				const after = await page.request.get("/_emdash/api/auth/passkey");
				expect(((await after.json()) as { data: { items: unknown[] } }).data.items).toHaveLength(1);
			} finally {
				await removeAuthenticator();
			}
		} finally {
			await context.close();
		}
	});
});
