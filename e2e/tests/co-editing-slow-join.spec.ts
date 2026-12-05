/**
 * An entry whose room is slow to join: the editor stays read-only while it joins, and a new entry
 * opens editable in its room once the join completes, never as moved to Trash.
 */

import { expect, test } from "../fixtures";

const ROOM_JOIN = /\/_emdash\/api\/content\/posts\/[^/]+\/room\?/;
const JOIN_DELAY_MS = 3_000;

test("a new entry opens editable in its room after a slow join", async ({
	admin,
	page,
	serverInfo,
}) => {
	const headers = { Authorization: `Bearer ${serverInfo.token}`, "X-EmDash-Request": "1" };
	const slug = `slow-join-${crypto.randomUUID()}`;
	const created = await page.request.post("/_emdash/api/content/posts", {
		headers,
		data: { slug, data: { title: slug } },
	});
	expect(created.ok(), await created.text()).toBe(true);
	const payload = (await created.json()) as { data: { item?: { id: string }; id?: string } };
	const id = payload.data.item?.id ?? payload.data.id!;

	let joins = 0;
	await page.route(ROOM_JOIN, async (route) => {
		if (route.request().method() !== "POST") return route.continue();
		joins += 1;
		await new Promise((resolve) => setTimeout(resolve, JOIN_DELAY_MS));
		return route.continue();
	});

	try {
		await admin.devBypassAuth();
		await admin.goToEditContent("posts", id);
		await expect(page.getByRole("status").filter({ hasText: "Joining…" }).first()).toBeAttached();
		await expect(page.locator('#field-body [contenteditable="true"]')).toHaveCount(0);

		await admin.waitForEntryEditable();
		// Checked once, without waiting: the helper must not return before the room is live.
		expect(joins).toBeGreaterThan(0);
		expect(await page.locator("form[data-co-editing-room]").count()).toBe(1);
		expect(await page.locator('#field-body [contenteditable="true"]').count()).toBe(1);
		expect(await page.getByText("This entry was moved to Trash or deleted").count()).toBe(0);
	} finally {
		await page.request.delete(`/_emdash/api/content/posts/${id}?locale=en`, { headers });
		await page.request.delete(`/_emdash/api/content/posts/${id}/permanent`, { headers });
	}
});
