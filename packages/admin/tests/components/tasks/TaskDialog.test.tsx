import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { render } from "../../utils/render.tsx";

const state = vi.hoisted(() => ({
	requests: [] as { url: string; method: string; body?: unknown }[],
}));

vi.mock("../../../src/lib/api/client", async () => {
	const actual = await vi.importActual<typeof import("../../../src/lib/api/client")>(
		"../../../src/lib/api/client",
	);
	const json = (data: unknown, status = 200) => new Response(JSON.stringify({ data }), { status });
	return {
		...actual,
		apiFetch: vi.fn(async (url: string, init?: RequestInit) => {
			const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
			state.requests.push({ url, method: init?.method ?? "GET", body });
			if (url.includes("/tasks/assignees")) {
				return json({ items: [{ id: "user-grace", name: "Grace Hopper", avatarUrl: null }] });
			}
			if (url.endsWith("/tasks") && init?.method === "POST") {
				return json({ task: { id: "t-1", ...body } }, 201);
			}
			return json({});
		}),
	};
});

const { TaskDialog } = await import("../../../src/components/tasks/TaskDialog");

describe("TaskDialog", () => {
	beforeEach(() => {
		state.requests = [];
	});

	it("creates a task about an entry with an assignee, a due date and a note", async () => {
		const onClose = vi.fn();
		const screen = await render(
			<TaskDialog
				open
				onClose={onClose}
				entry={{ collection: "posts", id: "e-1", locale: "en", title: "Spring offers" }}
			/>,
		);
		await expect.element(screen.getByText("Spring offers")).toBeVisible();
		await screen.getByRole("textbox", { name: "Title" }).fill("Rewrite the intro");
		await screen.getByLabelText("Due date").fill("2026-12-06");
		await screen.getByRole("textbox", { name: "Note" }).fill("Shorter, please");
		await screen.getByRole("combobox", { name: "Assignee" }).click();
		await screen.getByRole("option", { name: "Grace Hopper" }).click();
		await expect
			.element(screen.getByRole("combobox", { name: "Assignee" }))
			.toHaveTextContent("Grace Hopper");
		await screen.getByRole("button", { name: "Create task" }).click();

		await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(state.requests.find((request) => request.method === "POST")?.body).toEqual({
			title: "Rewrite the intro",
			description: "Shorter, please",
			assigneeId: "user-grace",
			dueDate: "2026-12-06",
			entry: { collection: "posts", id: "e-1", locale: "en" },
		});
	});

	it("keeps Create task off until the task has a title", async () => {
		const screen = await render(<TaskDialog open onClose={() => {}} />);
		await expect.element(screen.getByRole("button", { name: "Create task" })).toBeDisabled();
		await screen.getByRole("textbox", { name: "Title" }).fill("   ");
		await expect.element(screen.getByRole("button", { name: "Create task" })).toBeDisabled();
	});
});
