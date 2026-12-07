import { test, expect } from "../fixtures";

// The Cloudflare fixture declares the block on its own plugin, since editor-extensions-test is Node only.
const blocksPluginId =
	process.env.EMDASH_E2E_TARGET === "cloudflare" ? "company-blocks-test" : "editor-extensions-test";

const csrfHeaders = (token: string) => ({
	Authorization: `Bearer ${token}`,
	"X-EmDash-Request": "1",
	"Content-Type": "application/json",
});

test.describe("company blocks in a blocks field", () => {
	test("a plugin's namespaced block type is offered, validated and edited as a section", async ({
		admin,
		page,
		serverInfo,
	}) => {
		test.setTimeout(90_000);
		await admin.devBypassAuth();
		const headers = csrfHeaders(serverInfo.token);
		const suffix = crypto.randomUUID().slice(0, 8);
		const collection = `company_sections_${suffix}`;
		let id: string | undefined;

		const post = (url: string, body: unknown) => page.request.post(url, { headers, data: body });

		const list = await page.request.get("/_emdash/api/schema/block-types", { headers });
		expect(list.ok()).toBe(true);
		const { data } = (await list.json()) as {
			data: { items: Array<{ slug: string; source: string; pluginId?: string }> };
		};
		expect(data.items.find((type) => type.slug === "e2e.feature_card")).toMatchObject({
			source: "plugin",
			pluginId: blocksPluginId,
		});

		try {
			expect(
				(
					await post("/_emdash/api/schema/collections", {
						slug: collection,
						label: "Company Sections",
						labelSingular: "Company Section",
						routable: false,
					})
				).ok(),
			).toBe(true);
			expect(
				(
					await post(`/_emdash/api/schema/collections/${collection}/fields`, {
						slug: "title",
						label: "Title",
						type: "string",
						required: true,
					})
				).ok(),
			).toBe(true);
			const unknownType = await post(`/_emdash/api/schema/collections/${collection}/fields`, {
				slug: "other",
				label: "Other",
				type: "blocks",
				validation: { allowedTypes: ["e2e.not_declared"] },
			});
			expect(unknownType.ok()).toBe(false);
			const field = await post(`/_emdash/api/schema/collections/${collection}/fields`, {
				slug: "layout",
				label: "Layout",
				type: "blocks",
				validation: { allowedTypes: ["e2e.feature_card"] },
			});
			expect(field.ok(), await field.text()).toBe(true);

			const invalid = await post(`/_emdash/api/content/${collection}`, {
				slug: `invalid-${suffix}`,
				data: { title: "Invalid", layout: [{ _type: "e2e.feature_card", tone: "loud" }] },
			});
			expect(invalid.ok()).toBe(false);

			const created = await post(`/_emdash/api/content/${collection}`, {
				slug: `page-${suffix}`,
				data: {
					title: "Company page",
					layout: [
						{
							_type: "e2e.feature_card",
							_key: "intro",
							title: "Built for the Gulf",
							tone: "accent",
						},
					],
				},
			});
			expect(created.ok(), await created.text()).toBe(true);
			const body = (await created.json()) as {
				data: { item: { id: string; data: { layout: Array<Record<string, unknown>> } } };
			};
			id = body.data.item.id;
			expect(body.data.item.data.layout).toEqual([
				{
					_type: "e2e.feature_card",
					_key: "intro",
					_version: 1,
					title: "Built for the Gulf",
					tone: "accent",
				},
			]);

			await page.goto(`/_emdash/admin/content/${collection}/${id}?field=layout.intro.title`);
			await admin.waitForShell();
			await admin.waitForLoading();
			// The fields are read-only while the entry's room joins, which takes longer on Cloudflare.
			await admin.waitForEntryEditable();
			await expect(
				page.getByRole("button", { name: "Feature card", exact: true }).first(),
			).toBeVisible();
			const title = page.locator('[id="field-layout.intro.title"]');
			await expect(title).toBeVisible();
			await expect(title).toHaveValue("Built for the Gulf");
		} finally {
			if (id) await page.request.delete(`/_emdash/api/content/${collection}/${id}`, { headers });
			await page.request.delete(`/_emdash/api/schema/collections/${collection}`, { headers });
		}
	});
});
