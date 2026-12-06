/**
 * An image someone selects in an entry's editor while its co-editing room is joining. Until the
 * room is live the editor is read-only, and the room's editor then replaces it, so the selection
 * is kept here by the image's block key and made again in the room's editor once it holds that
 * image.
 */

import type { Editor } from "@tiptap/core";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection } from "@tiptap/pm/state";
import * as React from "react";

import { PORTABLE_TEXT_KEY_ATTR } from "./portableTextIdentity.js";

/** The block key of the image to select once the editor takes edits, or null. */
export interface CarriedImageSelection {
	current: string | null;
}

/** The block key of the image at `pos`, or null when there is no keyed image there. */
export function imageKeyAt(doc: ProseMirrorNode, pos: number): string | null {
	if (pos < 0 || pos >= doc.content.size) return null;
	const node = doc.nodeAt(pos);
	if (node?.type.name !== "image") return null;
	const key: unknown = node.attrs[PORTABLE_TEXT_KEY_ATTR];
	return typeof key === "string" && key ? key : null;
}

/** The position of the image with block key `key`, or null. */
export function findImageByKey(doc: ProseMirrorNode, key: string): number | null {
	let found: number | null = null;
	doc.descendants((node, pos) => {
		if (found !== null) return false;
		if (node.type.name === "image" && node.attrs[PORTABLE_TEXT_KEY_ATTR] === key) {
			found = pos;
			return false;
		}
		return true;
	});
	return found;
}

/**
 * Selects the carried image in `editor` once the editor takes edits and holds it, and focuses the
 * editor unless the person has moved on to another control. Returns whether it did.
 */
export function restoreCarriedImage(editor: Editor, carry: CarriedImageSelection): boolean {
	if (!carry.current || editor.isDestroyed || !editor.isEditable) return false;
	const { state, view } = editor;
	const pos = findImageByKey(state.doc, carry.current);
	if (pos === null) return false;
	carry.current = null;
	view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, pos)));
	const active = document.activeElement;
	if (!active || active === document.body || view.dom.contains(active)) view.focus();
	return true;
}

function imageKeyFromPointer(editor: Editor, event: PointerEvent): number | null {
	const { view } = editor;
	if (!(event.target instanceof Node) || !view.dom.contains(event.target)) return null;
	const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
	if (!at) return null;
	for (const pos of [at.inside, at.pos, at.pos - 1]) {
		if (imageKeyAt(view.state.doc, pos)) return pos;
	}
	return null;
}

/**
 * While `editor` is read-only, a click on an image keeps its key in `carry`; a click anywhere
 * else forgets it. The read-only editor doesn't select it, as it would offer to comment on it. Once the editor takes edits, it selects the kept image as soon
 * as its document holds it.
 */
export function useCarriedImageSelection(
	editor: Editor | null,
	carry: CarriedImageSelection | undefined,
	editable: boolean,
): void {
	React.useEffect(() => {
		if (!editor || !carry || editable) return;
		const onPointerDown = (event: PointerEvent) => {
			if (event.button !== 0 || editor.isDestroyed) return;
			const pos = imageKeyFromPointer(editor, event);
			carry.current = pos === null ? null : imageKeyAt(editor.state.doc, pos);
		};
		document.addEventListener("pointerdown", onPointerDown, true);
		return () => document.removeEventListener("pointerdown", onPointerDown, true);
	}, [editor, carry, editable]);

	React.useEffect(() => {
		if (!editor || !carry || !editable) return;
		if (restoreCarriedImage(editor, carry)) return;
		let frame = 0;
		const onTransaction = () => {
			if (frame || !carry.current) return;
			frame = window.requestAnimationFrame(() => {
				frame = 0;
				if (restoreCarriedImage(editor, carry)) editor.off("transaction", onTransaction);
			});
		};
		editor.on("transaction", onTransaction);
		return () => {
			editor.off("transaction", onTransaction);
			if (frame) window.cancelAnimationFrame(frame);
		};
	}, [editor, carry, editable]);
}
