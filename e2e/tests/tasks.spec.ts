/**
 * Tasks and the For me inbox: assigning a task on an entry, finding it in For
 * me, closing it, and the dashboard's tasks and insights.
 */

import { test, expect } from "../fixtures";

const OPEN_TASK = /^1 open task$/;

function tomorrow(): string {
	const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
	const month = String(date.getMonth() + 1).padStart(2, "0");
	const day = String(date.getDate()).padStart(2, "0");
	return `${date.getFullYear()}-${month}-${day}`;
}

test.describe("Tasks", () => {
	let collectionSlug: string;
	let postId: string;
	let headers: Record<string, string>;
	let baseUrl: string;

	test.beforeEach(async ({ admin, serverInfo }) => {
		await admin.devBypassAuth();
		baseUrl = serverInfo.baseUrl;
		headers = {
			"Content-Type": "application/json",
			Authorization: `Bearer ${serverInfo.token}`,
			"X-EmDash-Request": "1",
			Origin: baseUrl,
		};
		collectionSlug = `tasks_${Date.now()}`;
		await fetch(`${baseUrl}/_emdash/api/schema/collections`, {
			method: "POST",
			headers,
			body: JSON.stringify({
				slug: collectionSlug,
				label: "Task Test",
				labelSingular: "Task Test",
				supports: ["revisions", "drafts"],
			}),
		});
		await fetch(`${baseUrl}/_emdash/api/schema/collections/${collectionSlug}/fields`, {
			method: "POST",
			headers,
			body: JSON.stringify({ slug: "title", type: "string", label: "Title", required: true }),
		});
		const created = await fetch(`${baseUrl}/_emdash/api/content/${collectionSlug}`, {
			method: "POST",
			headers,
			body: JSON.stringify({ data: { title: "Spring offers" }, slug: "spring-offers" }),
		});
		postId = ((await created.json()) as { data: { item: { id: string } } }).data.item.id;
	});

	test.afterEach(async () => {
		const tasks = await fetch(`${baseUrl}/_emdash/api/tasks?status=all&limit=100`, { headers });
		const body = (await tasks.json()) as { data?: { items: Array<{ id: string }> } };
		for (const task of body.data?.items ?? []) {
			await fetch(`${baseUrl}/_emdash/api/tasks/${task.id}`, { method: "DELETE", headers });
		}
		await fetch(`${baseUrl}/_emdash/api/schema/collections/${collectionSlug}`, {
			method: "DELETE",
			headers,
		}).catch(() => {});
	});

	test("assigns a task on an entry, finds it in For me, and closes it", async ({ admin, page }) => {
		await admin.goToEditContent(collectionSlug, postId);
		await admin.waitForLoading();

		await page.getByTestId("entry-tasks-button").click();
		await page.getByRole("button", { name: "Add task" }).click();
		const dialog = page.getByRole("dialog", { name: "New task" });
		await expect(dialog.getByText("Spring offers")).toBeVisible();
		await dialog.getByRole("textbox", { name: "Title" }).fill("Rewrite the intro");
		await dialog.getByLabel("Due date").fill(tomorrow());
		await dialog.getByRole("combobox", { name: "Assignee" }).click();
		await page.getByRole("option").first().click();
		await expect(dialog.getByRole("combobox", { name: "Assignee" })).toContainText("Dev Admin");
		await dialog.getByRole("button", { name: "Create task" }).click();
		await expect(dialog).toBeHidden();

		await expect(page.getByTestId("entry-tasks-button")).toHaveAccessibleName(OPEN_TASK);

		await admin.goto("/for-me");
		await admin.waitForLoading();
		const row = page.getByTestId("task-row").filter({ hasText: "Rewrite the intro" });
		await expect(row).toBeVisible();
		await expect(row.getByRole("link", { name: "Spring offers" })).toBeVisible();

		await row.getByRole("checkbox", { name: "Mark Rewrite the intro done" }).click();
		await expect(row).toBeHidden();

		await page.getByRole("tab", { name: "Done" }).click();
		await expect(
			page.getByTestId("task-row").filter({ hasText: "Rewrite the intro" }),
		).toBeVisible();
	});

	test("creates a task from the header on any screen", async ({ admin, page }) => {
		await admin.goToDashboard();
		await page.getByTestId("new-task-button").click();
		const dialog = page.getByRole("dialog", { name: "New task" });
		await dialog.getByRole("textbox", { name: "Title" }).fill("Plan the winter campaign");
		await dialog.getByRole("button", { name: "Create task" }).click();
		await expect(dialog).toBeHidden();

		const tasks = await fetch(`${baseUrl}/_emdash/api/tasks?status=open`, { headers });
		const body = (await tasks.json()) as {
			data: { items: Array<{ title: string; entry: unknown }> };
		};
		expect(body.data.items).toContainEqual(
			expect.objectContaining({ title: "Plan the winter campaign", entry: null }),
		);
	});

	test("shows open tasks and content insights on the dashboard", async ({ admin, page }) => {
		await fetch(`${baseUrl}/_emdash/api/tasks`, {
			method: "POST",
			headers,
			body: JSON.stringify({ title: "Check the prices", dueDate: "2020-01-01" }),
		});
		await admin.goToDashboard();
		const tasks = page.getByTestId("dashboard-tasks");
		await expect(tasks.getByText("1 overdue").first()).toBeVisible();
		await expect(tasks.getByText("Unassigned")).toBeVisible();
		// Insights is low in the dashboard's priority, so on a short screen it is on the More tab.
		await admin.showDashboardCard(page.getByTestId("content-insights"));
		await expect(page.getByTestId("content-insights")).toBeVisible();
		await expect(page.getByTestId("published-chart")).toBeVisible();
	});

	test("fits For me on a 360px screen without scrolling sideways", async ({ admin, page }) => {
		await page.setViewportSize({ width: 360, height: 740 });
		await admin.goto("/for-me");
		await admin.waitForLoading();
		await expect(page.getByRole("heading", { name: "For me" })).toBeVisible();
		const overflow = await page.evaluate(
			() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
		);
		expect(overflow).toBeLessThanOrEqual(0);
	});
});
