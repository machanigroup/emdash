import { test, expect } from "../fixtures";

interface Api {
	baseUrl: string;
	headers: Record<string, string>;
}

function api(baseUrl: string, token: string): Api {
	return {
		baseUrl,
		headers: {
			"Content-Type": "application/json",
			Authorization: `Bearer ${token}`,
			"X-EmDash-Request": "1",
			Origin: baseUrl,
		},
	};
}

async function call(
	client: Api,
	method: string,
	path: string,
	body?: unknown,
): Promise<{ status: number; data: Record<string, unknown> }> {
	const response = await fetch(`${client.baseUrl}${path}`, {
		method,
		headers: client.headers,
		...(body === undefined ? {} : { body: JSON.stringify(body) }),
	});
	const json = (await response.json().catch(() => ({}))) as { data?: Record<string, unknown> };
	return { status: response.status, data: json.data ?? {} };
}

/** A published post whose title has an unpublished change. */
async function postWithDraft(client: Api, slug: string, live: string, draft: string) {
	const created = await call(client, "POST", "/_emdash/api/content/posts", {
		data: { title: live },
		slug,
	});
	expect(created.status).toBe(201);
	const id = (created.data.item as { id: string }).id;
	expect((await call(client, "POST", `/_emdash/api/content/posts/${id}/publish`, {})).status).toBe(
		200,
	);
	expect(
		(await call(client, "PUT", `/_emdash/api/content/posts/${id}`, { data: { title: draft } }))
			.status,
	).toBe(200);
	return id;
}

test.describe("Content releases", () => {
	test("groups two entries, previews them on the site, publishes them together and reverts", async ({
		admin,
		page,
		serverInfo,
	}) => {
		const client = api(serverInfo.baseUrl, serverInfo.token);
		const suffix = Date.now().toString(36);
		const firstSlug = `release-landing-${suffix}`;
		const first = await postWithDraft(client, firstSlug, "Welcome home", "Diwali at Svasa Homes");
		const second = await postWithDraft(
			client,
			`release-offer-${suffix}`,
			"Two bedroom homes",
			"Two bedroom homes, festive price",
		);

		await admin.devBypassAuth();
		await admin.goto("/releases");
		await admin.waitForShell();
		await expect(page.getByRole("heading", { name: "Releases", exact: true })).toBeVisible();
		// The window stays put; only the list and the panel scroll.
		expect(
			await page.evaluate(() => document.scrollingElement!.scrollHeight <= window.innerHeight),
		).toBe(true);

		await page.getByRole("button", { name: "New release" }).click();
		const dialog = page.getByRole("dialog", { name: "New release" });
		await dialog.getByLabel("Name").fill(`Diwali offer ${suffix}`);
		await dialog.getByRole("button", { name: "Create release" }).click();
		await expect(dialog).toBeHidden();

		const panel = page.getByRole("complementary", { name: "Release details" });
		await expect(panel.getByRole("heading", { name: `Diwali offer ${suffix}` })).toBeVisible();
		const releaseId = new URL(page.url()).searchParams.get("release");
		expect(releaseId).toBeTruthy();

		for (const entryId of [first, second]) {
			const added = await call(client, "POST", `/_emdash/api/releases/${releaseId}/entries`, {
				collection: "posts",
				entryId,
			});
			expect(added.status).toBe(200);
		}
		await page.reload();
		await expect(panel.getByRole("link", { name: "Diwali at Svasa Homes" })).toBeVisible();
		await expect(panel.getByText("Changes: title").first()).toBeVisible();

		// The release preview shows the draft; the public site is unchanged.
		const preview = await call(client, "POST", `/_emdash/api/releases/${releaseId}/preview-url`, {
			path: `/posts/${firstSlug}`,
		});
		expect(preview.status).toBe(200);
		const previewPage = await page.context().newPage();
		await previewPage.goto(new URL(String(preview.data.url), serverInfo.baseUrl).toString());
		await expect(previewPage.locator("#title")).toHaveText("Diwali at Svasa Homes");
		await previewPage.goto(`${serverInfo.baseUrl}/posts/${firstSlug}?_preview=exit`);
		await expect(previewPage.locator("#title")).toHaveText("Welcome home");
		await previewPage.close();
		const publicPage = await fetch(`${serverInfo.baseUrl}/posts/${firstSlug}`);
		expect(await publicPage.text()).toContain("Welcome home");

		await panel.getByRole("button", { name: "Publish now" }).click();
		await page
			.getByRole("alertdialog")
			.or(page.getByRole("dialog"))
			.getByRole("button", { name: "Publish now" })
			.click();
		await expect(panel.getByText("Published", { exact: true }).first()).toBeVisible();
		await expect
			.poll(async () => (await fetch(`${serverInfo.baseUrl}/posts/${firstSlug}`)).text())
			.toContain("Diwali at Svasa Homes");

		await panel.getByRole("button", { name: "Revert release" }).click();
		await page
			.getByRole("alertdialog")
			.or(page.getByRole("dialog"))
			.getByRole("button", { name: "Revert release" })
			.click();
		await expect(panel.getByText("Reverted", { exact: true }).first()).toBeVisible();
		await expect
			.poll(async () => (await fetch(`${serverInfo.baseUrl}/posts/${firstSlug}`)).text())
			.toContain("Welcome home");
	});

	test("keeps an entry in a release from publishing on its own", async ({ serverInfo }) => {
		const client = api(serverInfo.baseUrl, serverInfo.token);
		const suffix = Date.now().toString(36);
		const id = await postWithDraft(client, `release-held-${suffix}`, "Held", "Held, edited");
		const release = await call(client, "POST", "/_emdash/api/releases", {
			name: `Held ${suffix}`,
			type: "undecided",
		});
		expect(release.status).toBe(201);
		const releaseId = String(release.data.id);
		await call(client, "POST", `/_emdash/api/releases/${releaseId}/entries`, {
			collection: "posts",
			entryId: id,
		});
		const alone = await fetch(`${serverInfo.baseUrl}/_emdash/api/content/posts/${id}/publish`, {
			method: "POST",
			headers: client.headers,
			body: "{}",
		});
		expect(alone.status).toBe(409);
		await call(client, "DELETE", `/_emdash/api/releases/${releaseId}`);
	});
});
