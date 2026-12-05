import { BlockRenderer, type Block, type BlockInteraction } from "@emdash-cms/blocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../dist/styles.css";
import { render } from "../utils/render";

const HOUR = 60 * 60 * 1000;

function startOfToday() {
	const now = new Date();
	return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
}

function timeline(): Block {
	const today = startOfToday();
	return {
		type: "timeline",
		page_action_id: "older",
		next_cursor: "c2",
		items: [
			{
				id: "a",
				timestamp: new Date(today + HOUR).toISOString(),
				actor: { name: "Priya Raman" },
				text: "Priya Raman updated Annual report in Stories",
				badge: { label: "Updated" },
				changes: [{ label: "Title", before: "Draft report", after: "Annual report" }],
				changes_label: "1 field changed",
			},
			{
				id: "b",
				timestamp: new Date(today - 2 * HOUR).toISOString(),
				actor: { name: "Ravi" },
				text: "Ravi published Launch in News",
			},
			{
				id: "c",
				timestamp: new Date(today - 10 * 24 * HOUR).toISOString(),
				text: "Someone uploaded a file",
			},
		],
	};
}

afterEach(() => {
	document.documentElement.lang = "";
	document.documentElement.dir = "ltr";
});

describe("timeline block", () => {
	it("groups events under the day they happened, with initials for each person", async () => {
		const screen = await render(<BlockRenderer blocks={[timeline()]} onAction={() => {}} />);
		const days = screen
			.getByRole("heading", { level: 3 })
			.elements()
			.map((h) => h.textContent);
		expect(days.slice(0, 2)).toEqual(["Today", "Yesterday"]);
		expect(days).toHaveLength(3);
		await expect.element(screen.getByText("PR", { exact: true })).toBeVisible();
		await expect.element(screen.getByText("R", { exact: true })).toBeVisible();
	});

	it("shows a change field by field when its disclosure opens", async () => {
		const screen = await render(<BlockRenderer blocks={[timeline()]} onAction={() => {}} />);
		await userEvent.click(screen.getByRole("button", { name: "1 field changed" }));
		const before = screen.getByText("Draft report");
		await expect.element(before).toBeVisible();
		expect(before.element().tagName).toBe("DEL");
		expect(screen.getByText("Annual report", { exact: true }).element().tagName).toBe("INS");
	});

	it("asks for older events with the next cursor", async () => {
		const onAction = vi.fn<(interaction: BlockInteraction) => void>();
		const screen = await render(<BlockRenderer blocks={[timeline()]} onAction={onAction} />);
		await userEvent.click(screen.getByRole("button", { name: "Show older" }));
		expect(onAction).toHaveBeenCalledWith({
			type: "block_action",
			action_id: "older",
			block_id: undefined,
			value: { cursor: "c2" },
		});
	});

	it("names the days in the page's language", async () => {
		document.documentElement.lang = "ar";
		document.documentElement.dir = "rtl";
		const screen = await render(<BlockRenderer blocks={[timeline()]} onAction={() => {}} />);
		const days = screen
			.getByRole("heading", { level: 3 })
			.elements()
			.map((h) => h.textContent);
		expect(days.slice(0, 2)).toEqual(["اليوم", "أمس"]);
	});
});
