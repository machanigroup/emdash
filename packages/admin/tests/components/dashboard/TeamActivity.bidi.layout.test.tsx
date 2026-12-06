import * as React from "react";
import { describe, expect, it } from "vitest";

import "../../../dist/styles.css";
import { TeamActivity } from "../../../src/components/dashboard/OpsWidgets.js";
import type { DashboardActivityItem } from "../../../src/lib/api/dashboard-overview.js";
import { render } from "../../utils/render.tsx";

const ARABIC_TITLE = "دليل شامل لإعادة تصميم صفحات الشركات مع الحفاظ على جميع الروابط والتعليقات";
const ENGLISH_TITLE =
	"How the Machani Group moved forty-two company websites without losing a single comment";

function item(title: string): DashboardActivityItem {
	return {
		key: "a1",
		at: new Date().toISOString(),
		action: "media:upload",
		collection: null,
		resourceId: "m1",
		resourceType: "media",
		title,
		userId: "u1",
		userName: "Dev Admin",
	};
}

async function renderRow(title: string, dir: "ltr" | "rtl") {
	const screen = await render(
		<div dir={dir} style={{ width: 360 }}>
			<TeamActivity items={[item(title)]} loading={false} error={false} />
		</div>,
	);
	const row = screen.getByTitle(`Dev Admin uploaded ${title}`);
	await expect.element(row).toBeVisible();
	const value = row.element().querySelector("bdi")!;
	return { row: row.element(), value };
}

describe("Team activity with mixed-direction text", () => {
	it("isolates an Arabic title in an English sentence and cuts off only its end", async () => {
		const { row, value } = await renderRow(ARABIC_TITLE, "ltr");

		expect(value.textContent).toBe(ARABIC_TITLE);
		expect(getComputedStyle(value).direction).toBe("rtl");
		expect(getComputedStyle(value).textOverflow).toBe("ellipsis");
		expect(value.scrollWidth).toBeGreaterThan(value.clientWidth);
		// The sentence around the title stays whole.
		const before = row.firstElementChild as HTMLElement;
		expect(before).not.toBe(value);
		expect(before.textContent).toBe("Dev Admin uploaded ");
		expect(before.scrollWidth).toBeLessThanOrEqual(before.clientWidth + 1);
	});

	it("gives an English title its own direction in a right-to-left row", async () => {
		const { value } = await renderRow(ENGLISH_TITLE, "rtl");

		expect(getComputedStyle(value).direction).toBe("ltr");
		expect(value.scrollWidth).toBeGreaterThan(value.clientWidth);
	});
});
