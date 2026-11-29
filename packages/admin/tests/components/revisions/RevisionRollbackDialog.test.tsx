import { Toasty } from "@cloudflare/kumo";
import * as React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import "../../../dist/styles.css";
import { RevisionRollbackDialog } from "../../../src/components/revisions/RevisionRollbackDialog";
import type { RollbackPreview } from "../../../src/lib/api/rollback";
import { render } from "../../utils/render";

const rollback = vi.hoisted(() => ({ fetchRollbackPreview: vi.fn(), rollBackToRevision: vi.fn() }));
vi.mock("../../../src/lib/api/rollback", () => rollback);

const preview = (overrides: Partial<RollbackPreview> = {}): RollbackPreview => ({
	revision: {
		id: "rev-1",
		createdAt: "2026-10-14 09:30:00",
		publishedAt: "2026-10-14 09:30:00",
		author: { id: "u-priya", name: "Priya" },
		data: { title: "Launch" },
	},
	entry: {
		collection: "posts",
		id: "p1",
		locale: "en",
		status: "published",
		liveRevisionId: "rev-2",
		draftRevisionId: null,
	},
	live: { revisionId: "rev-2", data: { title: "Relaunch" } },
	collection: {
		label: "Posts",
		labelSingular: "Post",
		fields: { title: { kind: "string", label: "Title" } },
	},
	...overrides,
});

beforeEach(() => {
	vi.clearAllMocks();
	rollback.rollBackToRevision.mockResolvedValue({ id: "p1" });
});

describe("RevisionRollbackDialog", () => {
	it("restores the version as a draft when asked", async () => {
		rollback.fetchRollbackPreview.mockResolvedValue(preview());
		const onRolledBack = vi.fn();
		const screen = await render(
			<RevisionRollbackDialog
				open
				onClose={() => {}}
				target={{ revisionId: "rev-1" }}
				onRolledBack={onRolledBack}
			/>,
			{ wrapper: Toasty },
		);
		const dialog = screen.getByRole("dialog");
		await expect.element(dialog).toHaveTextContent("Changed the title");
		await dialog.getByRole("checkbox", { name: "Restore it as a draft instead" }).click();
		await expect.element(dialog).toHaveTextContent(/becomes the draft/);
		await dialog.getByRole("button", { name: "Restore as draft" }).click();
		await vi.waitFor(() => expect(onRolledBack).toHaveBeenCalledWith({ id: "p1" }, false));
		expect(rollback.rollBackToRevision).toHaveBeenCalledWith(
			{ revisionId: "rev-1" },
			{ publish: false },
		);
	});

	it("says when the version is already what's live", async () => {
		rollback.fetchRollbackPreview.mockResolvedValue(
			preview({ live: { revisionId: "rev-1", data: { title: "Launch" } } }),
		);
		const screen = await render(
			<RevisionRollbackDialog open onClose={() => {}} target={{ revisionId: "rev-1" }} />,
			{ wrapper: Toasty },
		);
		await expect
			.element(screen.getByRole("dialog"))
			.toHaveTextContent("This version is what's live now.");
	});
});
