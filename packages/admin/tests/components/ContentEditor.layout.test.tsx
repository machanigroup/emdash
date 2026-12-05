import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page } from "vitest/browser";

import "../../dist/styles.css";
import { ContentEditor, type FieldDescriptor } from "../../src/components/ContentEditor";
import type { ContentItem } from "../../src/lib/api";
import { render } from "../utils/render.tsx";

vi.mock("../../src/components/PortableTextEditor", async (importOriginal) => ({
	...(await importOriginal<typeof import("../../src/components/PortableTextEditor")>()),
	PortableTextEditor: () => <div data-testid="portable-text-editor" />,
}));

vi.mock("../../src/components/RevisionHistory", () => ({ RevisionHistory: () => null }));

vi.mock("../../src/components/TaxonomySidebar", () => ({
	TaxonomySidebar: () => null,
	useHasApplicableTaxonomies: () => false,
}));

vi.mock("@tanstack/react-router", async () => {
	const actual = await vi.importActual("@tanstack/react-router");
	return {
		...actual,
		Link: ({ children, search: _search, ...props }: any) => <a {...props}>{children}</a>,
		useBlocker: () => ({ status: "idle" }),
	};
});

vi.mock("../../src/lib/api", async () => {
	const actual = await vi.importActual("../../src/lib/api");
	return {
		...actual,
		getPreviewUrl: vi.fn().mockResolvedValue({ url: "about:blank" }),
		fetchBylines: vi.fn(async () => ({ items: [], nextCursor: null })),
		fetchReferenceChildren: vi.fn(async () => ({ children: [] })),
		fetchRevisionEditors: vi.fn(async () => []),
		fetchRevisions: vi.fn(async () => ({ items: [], total: 0 })),
	};
});

vi.mock("../../src/lib/api/editorial-threads.js", async () => {
	const actual = await vi.importActual("../../src/lib/api/editorial-threads.js");
	return {
		...actual,
		fetchEditorialThreads: vi.fn(async () => []),
		fetchEditorialMentionable: vi.fn(async () => []),
	};
});

const fields: Record<string, FieldDescriptor> = {
	title: { kind: "string", label: "Title", required: true },
	summary: { kind: "string", label: "Summary" },
};

const item: ContentItem = {
	id: "item-1",
	type: "pages",
	slug: "retrofit-calculator",
	status: "draft",
	data: { title: "Retrofit calculator", summary: "Keep the truck, change what drives it." },
	authorId: null,
	createdAt: "2026-12-01T10:30:00Z",
	updatedAt: "2026-12-01T10:30:00Z",
	publishedAt: null,
	scheduledAt: null,
	liveRevisionId: null,
	draftRevisionId: null,
};

afterEach(async () => {
	localStorage.removeItem("emdash-editor-preview-pane");
	await page.viewport(1280, 800);
});

describe("Content editor layout with the site beside it", () => {
	// The editor's width once the admin's navigation takes its share, at 1280px and 1920px windows.
	it.each([
		[1280, 1020, "ltr"],
		[1280, 1020, "rtl"],
		[1920, 1660, "ltr"],
	] as const)(
		"keeps the form readable and the settings in view at a %ipx window (%s)",
		async (viewport, width, dir) => {
			await page.viewport(viewport, 900);
			const screen = await render(
				<div dir={dir} style={{ width, height: 860, display: "flex", flexDirection: "column" }}>
					<ContentEditor
						collection="pages"
						collectionLabel="Page"
						fields={fields}
						isNew={false}
						item={item}
						supportsPreview
						onSave={vi.fn()}
					/>
				</div>,
				{ wrapper: Toasty },
			);
			await screen.getByRole("button", { name: /Show the site beside the editor/ }).click();
			await vi.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull());

			// A squeezed form sets sections one letter per line; the form keeps 20rem beside the site.
			const canvas = document.querySelector<HTMLElement>("[data-emdash-editor-canvas]")!;
			const form = canvas.getBoundingClientRect();
			expect(form.width).toBeGreaterThanOrEqual(318);
			const title = screen.getByLabelText("Title").element().getBoundingClientRect();
			expect(title.left).toBeGreaterThanOrEqual(form.left - 1);
			expect(title.right).toBeLessThanOrEqual(form.right + 1);
			const root = screen.container.firstElementChild as HTMLElement;
			const edge = root.getBoundingClientRect();
			const outside = [...root.querySelectorAll<HTMLElement>("input, button, h2, h3, iframe")]
				.filter((element) => {
					const box = element.getBoundingClientRect();
					return box.width > 0 && (box.right > edge.right + 1 || box.left < edge.left - 1);
				})
				.map(
					(element) =>
						element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.tagName,
				);
			expect(outside).toEqual([]);
		},
	);
});
