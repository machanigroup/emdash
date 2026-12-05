/**
 * Blocks from a plugin a site installed from the internal plugin store reach
 * that site's slash menu only, and leave saved content intact once removed.
 */

import type { Editor } from "@tiptap/react";
import { describe, expect, it, vi } from "vitest";

import { PortableTextEditor } from "../../src/components/PortableTextEditor";
import type { AdminManifest } from "../../src/lib/api";
import { getPluginBlocks } from "../../src/lib/pluginBlocks";
import { render } from "../utils/render";

import "../../src/styles.css";

vi.mock("../../src/components/MediaPickerModal", () => ({
	MediaPickerModal: () => null,
}));

vi.mock("../../src/components/SectionPickerModal", () => ({
	SectionPickerModal: () => null,
}));

vi.mock("../../src/components/editor/DragHandleWrapper", () => ({
	DragHandleWrapper: () => null,
}));

const vehicleSpec = {
	type: "tresa.vehicle_spec",
	label: "Vehicle spec",
	category: "Tresa",
	description: "Range and price for one model",
	fields: [
		{ type: "text_input" as const, action_id: "model", label: "Model" },
		{ type: "number_input" as const, action_id: "range_km", label: "Range (km)" },
	],
};

function siteManifest(plugins: AdminManifest["plugins"]): AdminManifest {
	// eslint-disable-next-line typescript/no-unsafe-type-assertion -- only plugins matter to getPluginBlocks
	return { plugins } as unknown as AdminManifest;
}

const tresaSite = siteManifest({
	"tresa-blocks": {
		version: "1.0.0",
		enabled: true,
		sandboxed: true,
		adminMode: "none",
		portableTextBlocks: [vehicleSpec],
	},
});
const azaraSite = siteManifest({});
const tresaSiteAfterDisable = siteManifest({
	"tresa-blocks": {
		version: "1.0.0",
		enabled: false,
		sandboxed: true,
		adminMode: "none",
		portableTextBlocks: [vehicleSpec],
	},
});

async function renderEditor(manifest: AdminManifest, value: unknown[] = []) {
	let editor: Editor | undefined;
	const onChange = vi.fn();
	const screen = await render(
		<PortableTextEditor
			value={value as never}
			onChange={onChange}
			pluginBlocks={getPluginBlocks(manifest)}
			onEditorReady={(instance) => {
				editor = instance;
			}}
		/>,
	);
	await vi.waitFor(() => expect(editor).toBeDefined(), { timeout: 3000 });
	return { screen, editor: editor!, onChange };
}

async function slashMenuTitles(editor: Editor): Promise<string[]> {
	editor.commands.focus("end");
	editor.commands.insertContent("/");
	let menu: HTMLElement | null = null;
	await vi.waitFor(
		() => {
			menu = document.querySelector<HTMLElement>("[data-slash-command-menu]");
			expect(menu).toBeTruthy();
		},
		{ timeout: 3000 },
	);
	return Array.from(
		menu!.querySelectorAll("button[data-index] [data-slash-item-title]"),
		(title) => title.textContent ?? "",
	);
}

describe("plugin store blocks in the editor", () => {
	it("shows a store-installed plugin's block in the slash menu of the site that installed it", async () => {
		const { editor } = await renderEditor(tresaSite);
		expect(await slashMenuTitles(editor)).toContain("Vehicle spec");
	});

	it("doesn't show it on another site", async () => {
		const { editor } = await renderEditor(azaraSite);
		const titles = await slashMenuTitles(editor);
		expect(titles).toContain("Paragraph");
		expect(titles).not.toContain("Vehicle spec");
	});

	it("drops the block from the menu once the plugin is removed from the site", async () => {
		expect(getPluginBlocks(tresaSiteAfterDisable)).toEqual([]);
		const { editor } = await renderEditor(tresaSiteAfterDisable);
		expect(await slashMenuTitles(editor)).not.toContain("Vehicle spec");
	});

	it("keeps a saved block's values as JSON after the plugin is removed", async () => {
		const saved = {
			_type: "tresa.vehicle_spec",
			_key: "spec-1",
			model: "Nexon EV",
			range_km: 465,
		};
		const paragraph = {
			_type: "block",
			_key: "paragraph-1",
			style: "normal",
			children: [{ _type: "span", _key: "span-1", text: "Before", marks: [] }],
			markDefs: [],
		};
		const { screen, editor, onChange } = await renderEditor(azaraSite, [saved, paragraph]);
		await expect
			.element(
				screen.getByText("No editor is available for this block type. Its content is preserved."),
			)
			.toBeVisible();

		editor.chain().focus("end").insertContent(" and after").run();
		await vi.waitFor(() => {
			const blocks = onChange.mock.lastCall?.[0] as Array<Record<string, unknown>> | undefined;
			expect(blocks?.find((block) => block._key === "spec-1")).toEqual(saved);
		});
	});
});
