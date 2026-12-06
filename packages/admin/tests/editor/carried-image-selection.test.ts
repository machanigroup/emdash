import { Editor, type JSONContent } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { afterEach, describe, expect, it } from "vitest";

import {
	findImageByKey,
	imageKeyAt,
	restoreCarriedImage,
} from "../../src/components/editor/carried-image-selection";
import { PORTABLE_TEXT_KEY_ATTR } from "../../src/components/editor/portableTextIdentity";
import { portableTextExtensions } from "../../src/internal/portable-text";

const editors: Editor[] = [];
afterEach(() => {
	for (const editor of editors.splice(0)) editor.destroy();
});

const paragraph = (text: string): JSONContent => ({
	type: "paragraph",
	content: [{ type: "text", text }],
});
const image = (key: string): JSONContent => ({
	type: "image",
	attrs: { src: `https://example.test/${key}.png`, [PORTABLE_TEXT_KEY_ATTR]: key },
});

function createEditor(editable: boolean, ...content: JSONContent[]): Editor {
	const editor = new Editor({
		extensions: portableTextExtensions(),
		content: { type: "doc", content },
		editable,
	});
	editors.push(editor);
	return editor;
}

describe("carried image selection", () => {
	it("reads an image's block key and finds the image by it", () => {
		const editor = createEditor(true, paragraph("Intro"), image("first"), image("second"));
		const second = findImageByKey(editor.state.doc, "second");
		expect(second).not.toBeNull();
		expect(imageKeyAt(editor.state.doc, second!)).toBe("second");
		expect(imageKeyAt(editor.state.doc, 0)).toBeNull();
		expect(imageKeyAt(editor.state.doc, -1)).toBeNull();
		expect(findImageByKey(editor.state.doc, "missing")).toBeNull();
	});

	it("selects the carried image once the editor takes edits, and only once", () => {
		const editor = createEditor(false, paragraph("Intro"), image("hero"));
		const carry = { current: "hero" as string | null };

		expect(restoreCarriedImage(editor, carry)).toBe(false);
		expect(carry.current).toBe("hero");

		editor.setEditable(true, false);
		expect(restoreCarriedImage(editor, carry)).toBe(true);
		const { selection } = editor.state;
		expect(selection).toBeInstanceOf(NodeSelection);
		expect((selection as NodeSelection).node.attrs[PORTABLE_TEXT_KEY_ATTR]).toBe("hero");
		expect(carry.current).toBeNull();
		expect(restoreCarriedImage(editor, carry)).toBe(false);
	});

	it("waits while the document doesn't hold the image yet", () => {
		const editor = createEditor(true, paragraph("Intro"));
		const carry = { current: "late" as string | null };
		expect(restoreCarriedImage(editor, carry)).toBe(false);
		expect(carry.current).toBe("late");

		editor.commands.insertContentAt(editor.state.doc.content.size, image("late"));
		expect(restoreCarriedImage(editor, carry)).toBe(true);
	});
});
