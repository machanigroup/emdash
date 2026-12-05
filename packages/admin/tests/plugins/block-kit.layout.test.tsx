import { BlockRenderer, type Block } from "@emdash-cms/blocks";
import { describe, expect, it } from "vitest";

import "../../dist/styles.css";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render";

const longTitle =
	"Announcing the opening of our new flagship residential development in the heart of the city";

/** The audit log plugin's history page, as its admin route draws it. */
const auditHistory: Block[] = [
	{ type: "header", text: "Audit History" },
	{ type: "context", text: "Who changed what, and when." },
	{
		type: "table",
		page_action_id: "page",
		columns: [
			{ key: "time", label: "When", format: "relative_time" },
			{ key: "who", label: "Who", format: "text" },
			{ key: "action", label: "Action", format: "badge" },
			{ key: "collection", label: "Collection", format: "text" },
			{ key: "entry", label: "Entry", format: "text" },
			{ key: "version", label: "Version", format: "element" },
			{ key: "rollback", label: "Roll back", format: "element" },
		],
		rows: Array.from({ length: 3 }, (_, index) => ({
			time: new Date(Date.now() - index * 60_000).toISOString(),
			who: "Priya Venkataramana Subramanian",
			action: "publish",
			collection: "announcements_and_press_releases",
			entry: longTitle,
			version: { type: "button", label: "View version", action_id: `view-${index}` },
			rollback: { type: "button", label: "Roll back to this version", action_id: `roll-${index}` },
		})),
	},
];

/** The webhook notifier plugin's settings page. */
const webhookSettings: Block[] = [
	{ type: "header", text: "Webhook Settings" },
	{ type: "context", text: "Send notifications to external services when content changes." },
	{
		type: "form",
		block_id: "webhook-settings",
		fields: [
			{
				type: "text_input",
				action_id: "webhookUrl",
				label: "Webhook URL",
				initial_value: `https://hooks.example.com/${"a-very-long-path-segment-".repeat(6)}`,
			},
			{ type: "toggle", action_id: "enabled", label: "Enable Webhooks", initial_value: true },
		],
		submit: { label: "Save Settings", action_id: "save_settings" },
	},
	{ type: "section", text: "Payload preview" },
	{
		type: "code",
		language: "jsonc",
		code: JSON.stringify(
			{
				event: "content:create",
				timestamp: "2026-12-04T07:10:29.559Z",
				metadata: { slug: "announcing-the-opening-of-our-new-flagship-residential-development" },
			},
			null,
			2,
		),
	},
	{
		type: "actions",
		elements: [{ type: "button", label: "Test Webhook", action_id: "test_webhook" }],
	},
];

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

async function renderBlocks(width: number, dir: "ltr" | "rtl", blocks: Block[]) {
	const screen = await render(
		<div data-testid="column" dir={dir} style={{ width }}>
			<BlockRenderer blocks={blocks} onAction={() => {}} />
		</div>,
	);
	return { screen, column: screen.getByTestId("column").element() };
}

describe("Block Kit plugin pages fit the admin's main column", () => {
	it.each(cases)("audit history at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderBlocks(width, dir, auditHistory);
		await expect.element(screen.getByText(longTitle).first()).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("webhook settings at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderBlocks(width, dir, webhookSettings);
		await expect.element(screen.getByRole("button", { name: "Test Webhook" })).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it("labels each cell with its column when a narrow table lists rows as cards", async () => {
		const { screen } = await renderBlocks(312, "ltr", auditHistory);
		const cell = screen.getByText("announcements_and_press_releases").first().element();
		expect(cell.getAttribute("data-label")).toBe("Collection");
		expect(getComputedStyle(cell, "::before").content).toBe('"Collection"');
	});
});
