import * as React from "react";
import { expect, it, vi } from "vitest";

import { MediaUploadDialog } from "../../src/components/MediaUploadDialog.js";
import { render } from "../utils/render.tsx";

it("settles one upload and reports queue idle once under Strict Mode", async () => {
	const upload = vi.fn().mockResolvedValue(undefined);
	const onQueueIdle = vi.fn();
	const file = new File(["pdf"], "strict.pdf", { type: "application/pdf" });
	const screen = await render(
		<React.StrictMode>
			<MediaUploadDialog
				open
				providerName="Library"
				enqueueRequest={{ id: 1, files: [file] }}
				onEnqueueRequestConsumed={vi.fn()}
				onOpenChange={vi.fn()}
				onCloseComplete={vi.fn()}
				onQueueIdle={onQueueIdle}
				upload={upload}
			/>
		</React.StrictMode>,
	);

	await vi.waitFor(() => {
		expect(upload).toHaveBeenCalledTimes(1);
		expect(onQueueIdle).toHaveBeenCalledTimes(1);
	});
	await expect.element(screen.getByText("Complete", { exact: true })).toBeInTheDocument();
});

it("shows the server's message on a failed upload", async () => {
	const upload = vi.fn().mockRejectedValue(new Error("size: File size must not exceed 50MB"));
	const file = new File(["video"], "huge.mp4", { type: "video/mp4" });
	const screen = await render(
		<MediaUploadDialog
			open
			providerName="Library"
			enqueueRequest={{ id: 1, files: [file] }}
			onEnqueueRequestConsumed={vi.fn()}
			onOpenChange={vi.fn()}
			onCloseComplete={vi.fn()}
			upload={upload}
		/>,
	);

	await expect.element(screen.getByText("Upload failed", { exact: true })).toBeInTheDocument();
	await expect
		.element(screen.getByText("size: File size must not exceed 50MB", { exact: true }))
		.toBeInTheDocument();
});

it("asks for alt text on an uploaded image before closing, and saves it", async () => {
	const upload = vi.fn().mockResolvedValue({ id: "media-1", mimeType: "image/png", alt: null });
	const saveAlt = vi.fn().mockResolvedValue(undefined);
	const onOpenChange = vi.fn();
	const file = new File(["png"], "team.png", { type: "image/png" });
	const screen = await render(
		<MediaUploadDialog
			open
			providerName="Library"
			enqueueRequest={{ id: 1, files: [file] }}
			onEnqueueRequestConsumed={vi.fn()}
			onOpenChange={onOpenChange}
			onCloseComplete={vi.fn()}
			upload={upload}
			saveAlt={saveAlt}
		/>,
	);

	const altInput = screen.getByRole("textbox", { name: "Alt text for team.png" });
	await expect.element(altInput).toBeInTheDocument();
	await expect.element(screen.getByRole("button", { name: "Done" })).toBeEnabled();
	screen.getByRole("button", { name: "Done" }).element().click();
	await expect
		.element(screen.getByText("Add alt text to 1 image, or mark it decorative."))
		.toBeInTheDocument();
	expect(onOpenChange).not.toHaveBeenCalled();
	expect(saveAlt).not.toHaveBeenCalled();

	await altInput.fill("  The team at the summit  ");
	screen.getByRole("button", { name: "Done" }).element().click();
	await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
	expect(saveAlt).toHaveBeenCalledWith("media-1", { alt: "The team at the summit" });
});

it("lets an uploaded image be marked decorative instead", async () => {
	const upload = vi.fn().mockResolvedValue({ id: "media-2", mimeType: "image/jpeg" });
	const saveAlt = vi.fn().mockResolvedValue(undefined);
	const onOpenChange = vi.fn();
	const file = new File(["jpg"], "divider.jpg", { type: "image/jpeg" });
	const screen = await render(
		<MediaUploadDialog
			open
			providerName="Library"
			enqueueRequest={{ id: 1, files: [file] }}
			onEnqueueRequestConsumed={vi.fn()}
			onOpenChange={onOpenChange}
			onCloseComplete={vi.fn()}
			upload={upload}
			saveAlt={saveAlt}
		/>,
	);

	const decorative = screen.getByRole("checkbox", { name: "divider.jpg is decorative" });
	await expect.element(decorative).toBeInTheDocument();
	decorative.element().click();
	screen.getByRole("button", { name: "Done" }).element().click();
	await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
	expect(saveAlt).toHaveBeenCalledWith("media-2", { decorative: true });
});

it("does not ask for alt text on documents", async () => {
	const upload = vi.fn().mockResolvedValue({ id: "media-3", mimeType: "application/pdf" });
	const onOpenChange = vi.fn();
	const file = new File(["pdf"], "report.pdf", { type: "application/pdf" });
	const screen = await render(
		<MediaUploadDialog
			open
			providerName="Library"
			enqueueRequest={{ id: 1, files: [file] }}
			onEnqueueRequestConsumed={vi.fn()}
			onOpenChange={onOpenChange}
			onCloseComplete={vi.fn()}
			upload={upload}
			saveAlt={vi.fn()}
		/>,
	);

	await expect.element(screen.getByText("Complete", { exact: true })).toBeInTheDocument();
	expect(screen.getByRole("textbox").query()).toBeNull();
	await expect.element(screen.getByRole("button", { name: "Done" })).toBeInTheDocument();
	screen.getByRole("button", { name: "Done" }).element().click();
	expect(onOpenChange).toHaveBeenCalledWith(false);
});
