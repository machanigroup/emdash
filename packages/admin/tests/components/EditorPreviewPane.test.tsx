import * as React from "react";
import { describe, expect, it, vi } from "vitest";

import {
	EditorPreviewPane,
	type PreviewMessage,
	readPreviewMessage,
} from "../../src/components/EditorPreviewPane";
import { render } from "../utils/render.tsx";

function Harness({
	resolveUrl,
	version,
	onMessage,
}: {
	resolveUrl: () => Promise<string>;
	version: string;
	onMessage?: (message: PreviewMessage) => void;
}) {
	return (
		<div style={{ display: "flex", height: 600 }}>
			<EditorPreviewPane
				id="preview"
				resolveUrl={resolveUrl}
				version={version}
				onClose={() => {}}
				onMessage={onMessage}
			/>
		</div>
	);
}

describe("EditorPreviewPane", () => {
	it("shows the signed preview, with the address but not the token", async () => {
		const resolveUrl = vi.fn(async () => "https://site.example/stories/launch?_preview=token-1");
		const screen = await render(<Harness resolveUrl={resolveUrl} version="rev-1" />);

		const frame = screen.getByTitle("Preview of this entry");
		await expect
			.element(frame)
			.toHaveAttribute("src", "https://site.example/stories/launch?_preview=token-1");
		await expect.element(screen.getByText("site.example/stories/launch")).toBeVisible();
	});

	it("reloads with a fresh preview URL after a save", async () => {
		let n = 0;
		const resolveUrl = vi.fn(
			async () => `https://site.example/stories/launch?_preview=token-${++n}`,
		);
		const screen = await render(<Harness resolveUrl={resolveUrl} version="rev-1" />);
		const frame = screen.getByTitle("Preview of this entry");
		await expect.element(frame).toHaveAttribute("src", expect.stringContaining("token-1"));

		await screen.rerender(<Harness resolveUrl={resolveUrl} version="rev-2" />);
		await expect.element(frame).toHaveAttribute("src", expect.stringContaining("token-2"));
		expect(resolveUrl).toHaveBeenCalledTimes(2);
	});

	it("says so when the preview can't be loaded", async () => {
		const resolveUrl = vi.fn(async () => {
			throw new Error("nope");
		});
		const screen = await render(<Harness resolveUrl={resolveUrl} version="rev-1" />);
		await expect.element(screen.getByRole("alert")).toHaveTextContent(/couldn’t be loaded/);
	});

	it("passes on a section the previewed page reports, from its own frame and origin only", async () => {
		const page = `<script>parent.postMessage({ type: "emdash:preview:select-section", key: "block-2" }, "*")</script>`;
		const resolveUrl = vi.fn(async () => `data:text/html,${encodeURIComponent(page)}`);
		const onMessage = vi.fn();
		await render(<Harness resolveUrl={resolveUrl} version="rev-1" onMessage={onMessage} />);
		// A data: frame has an opaque origin, so its messages are not the preview's.
		window.postMessage({ type: "emdash:preview:select-section", key: "block-9" }, "*");
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(onMessage).not.toHaveBeenCalled();
	});

	it("passes on a section clicked in the previewed page", async () => {
		const resolveUrl = vi.fn(async () => `${window.location.origin}/preview-pane-test.txt`);
		const onMessage = vi.fn();
		const screen = await render(
			<Harness resolveUrl={resolveUrl} version="rev-1" onMessage={onMessage} />,
		);
		const frame = screen.getByTitle("Preview of this entry");
		await expect
			.element(frame)
			.toHaveAttribute("src", expect.stringContaining("preview-pane-test"));
		const inner = (frame.element() as HTMLIFrameElement).contentWindow as Window & {
			eval: (code: string) => unknown;
		};
		await expect
			.poll(
				() =>
					inner.location.href.includes("preview-pane-test") &&
					inner.document.readyState === "complete",
			)
			.toBe(true);
		inner.eval(
			'parent.postMessage({ type: "emdash:preview:move-section", key: "block-2", to: 0 }, "*")',
		);
		await expect
			.poll(() => onMessage.mock.calls[0]?.[0])
			.toEqual({ type: "emdash:preview:move-section", key: "block-2", to: 0 });
	});

	it("reads only well-formed section messages", () => {
		expect(readPreviewMessage({ type: "emdash:preview:select-section", key: "k1" })).toEqual({
			type: "emdash:preview:select-section",
			key: "k1",
		});
		expect(readPreviewMessage({ type: "emdash:preview:move-section", key: "k1", to: 2 })).toEqual({
			type: "emdash:preview:move-section",
			key: "k1",
			to: 2,
		});
		expect(
			readPreviewMessage({ type: "emdash:preview:move-section", key: "k1", to: -1 }),
		).toBeNull();
		expect(
			readPreviewMessage({ type: "emdash:preview:move-section", key: "k1", to: 1.5 }),
		).toBeNull();
		expect(readPreviewMessage({ type: "emdash:preview:select-section", key: "" })).toBeNull();
		expect(readPreviewMessage({ type: "other", key: "k1" })).toBeNull();
		expect(readPreviewMessage("emdash:preview:select-section")).toBeNull();
	});
});
