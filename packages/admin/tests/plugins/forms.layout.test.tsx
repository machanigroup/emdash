import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "../../dist/styles.css";
import { pages, widgets } from "../../../plugins/forms/src/admin.tsx";
import { FITS, layoutOverflow, MAIN_COLUMN_WIDTHS } from "../utils/layout";
import { render } from "../utils/render";

const longName =
	"Enquiry about residential and commercial property investment opportunities across all regions";
const longEmail = "very.long.email.address.for.layout@machanigroup-holdings-international.com";

const field = (id: string, type: string, label: string, name: string) => ({
	id,
	type,
	label,
	name,
	required: true,
	width: "half",
});

const forms = [
	{
		id: "f-long",
		name: longName,
		slug: "property-enquiry-for-residential-and-commercial-investments",
		status: "active",
		submissionCount: 12_345,
		lastSubmissionAt: "2026-12-04T06:00:00.000Z",
		pages: [
			{
				fields: [
					field(
						"a",
						"text",
						"Full name as it appears on your government-issued identification document",
						"fullName",
					),
					field("b", "email", "Email", "email"),
					{
						...field("c", "select", "Which property are you interested in?", "property"),
						options: [
							{
								label: "Svasa Homes, Phase 2, Tower B, three-bedroom apartments",
								value: "svasa-homes-phase-2",
							},
							{ label: "Azara Beach House", value: "azara" },
						],
					},
				],
			},
		],
		settings: {
			confirmationMessage: "Thanks",
			notifyEmails: [longEmail],
			spamProtection: "none",
			submitLabel: "Send",
		},
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	},
	{
		id: "f-contact",
		name: "Contact",
		slug: "contact",
		status: "paused",
		submissionCount: 0,
		lastSubmissionAt: null,
		pages: [{ fields: [field("a", "text", "Name", "name")] }],
		settings: {
			confirmationMessage: "Thanks",
			notifyEmails: [],
			spamProtection: "honeypot",
			submitLabel: "Send",
		},
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
	},
];

const submissions = Array.from({ length: 4 }, (_, index) => ({
	id: `s-${index}`,
	formId: "f-long",
	data: {
		fullName: `Venkata Ramana Subramanian ${index}`,
		email: longEmail,
		message: `https://example.com/${"a-very-long-url-segment-".repeat(6)}`,
	},
	status: index === 0 ? "new" : "read",
	starred: index === 1,
	createdAt: "2026-12-04T06:00:00.000Z",
	meta: { country: null },
}));

function respond(data: unknown) {
	return new Response(JSON.stringify({ success: true, data }), {
		headers: { "Content-Type": "application/json" },
	});
}

beforeEach(() => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async (input: string | URL) => {
			const url = input.toString();
			if (url.endsWith("/forms/list")) return respond({ items: forms });
			if (url.endsWith("/submissions/list")) return respond({ items: submissions });
			return respond({});
		}),
	);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

const cases = MAIN_COLUMN_WIDTHS.flatMap((width) =>
	(["ltr", "rtl"] as const).map((dir) => [width, dir] as const),
);

async function renderInColumn(width: number, dir: "ltr" | "rtl", ui: React.ReactNode) {
	const screen = await render(
		<div data-testid="column" dir={dir} style={{ width }}>
			{ui}
		</div>,
	);
	return { screen, column: screen.getByTestId("column").element() };
}

const FormsList = pages!["/"]!;
const Submissions = pages!["/submissions"]!;
const RecentSubmissions = widgets!["recent-submissions"]!;

describe("Forms plugin screens fit the admin's main column", () => {
	it.each(cases)("forms list at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(width, dir, <FormsList />);
		await expect.element(screen.getByText(longName)).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("form editor at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(width, dir, <FormsList />);
		await screen.getByRole("button", { name: longName, exact: true }).click();
		await expect.element(screen.getByRole("heading", { name: "Edit Form" })).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)("submissions at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(width, dir, <Submissions />);
		await expect.element(screen.getByText(/Venkata Ramana Subramanian 0/)).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});

	it.each(cases)(
		"the form picker and status filter don't overlap at %ipx (%s)",
		async (width, dir) => {
			const { screen } = await renderInColumn(width, dir, <Submissions />);
			const picker = screen.getByRole("combobox", { name: "Select form" });
			const status = screen.getByRole("combobox", { name: "Filter by status" });
			await expect.element(picker).toBeVisible();
			const a = picker.element().getBoundingClientRect();
			const b = status.element().getBoundingClientRect();
			const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
			const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
			expect(overlapX <= 0 || overlapY <= 0).toBe(true);
		},
	);

	it.each(cases)("Recent Submissions widget at %ipx (%s)", async (width, dir) => {
		const { screen, column } = await renderInColumn(width, dir, <RecentSubmissions />);
		await expect.element(screen.getByText("Venkata Ramana Subramanian 0")).toBeVisible();
		expect(layoutOverflow(column)).toEqual(FITS);
	});
});
