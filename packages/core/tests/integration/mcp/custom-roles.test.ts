import { Role } from "@emdash-cms/auth";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Database } from "../../../src/database/types.js";
import type { CustomAccess } from "../../../src/multisite/custom-access.js";
import { runWithContext } from "../../../src/request-context.js";
import { connectMcpHarness, extractText, type McpHarness } from "../../utils/mcp-runtime.js";
import { setupTestDatabaseWithCollections, teardownTestDatabase } from "../../utils/test-db.js";

const USER_ID = "user_careers";

const postEditor: CustomAccess = {
	roles: [{ id: "r1", name: "Post editor" }],
	collections: { post: ["view", "create", "edit", "publish"] },
	media: "none",
	settings: "none",
};

describe("MCP tools under a custom role", () => {
	let db: Kysely<Database>;
	let harness: McpHarness;

	beforeEach(async () => {
		db = await setupTestDatabaseWithCollections();
		await db
			.insertInto("users")
			.values({
				id: USER_ID,
				email: "hr@example.com",
				name: "HR",
				role: Role.EDITOR,
				email_verified: 1,
			})
			.execute();
		harness = await connectMcpHarness({ db, userId: USER_ID, userRole: Role.EDITOR });
	});

	afterEach(async () => {
		await harness.cleanup();
		await teardownTestDatabase(db);
	});

	const call = (name: string, args: Record<string, unknown>) =>
		runWithContext({ editMode: false, customAccessFor: () => postEditor }, () =>
			harness.client.callTool({ name, arguments: args }),
		);

	it("creates and publishes in a granted collection", async () => {
		const result = await call("content_create", {
			collection: "post",
			data: { title: "Open role" },
			status: "published",
		});
		expect(result.isError).toBeFalsy();
		const listed = await call("content_list", { collection: "post" });
		expect(listed.isError).toBeFalsy();
		expect(extractText(listed)).toContain("Open role");
	});

	it("refuses a collection the role has no grant on", async () => {
		const listed = await call("content_list", { collection: "page" });
		expect(listed.isError).toBe(true);
		expect(extractText(listed)).toMatch(/role doesn't allow/i);
		const created = await call("content_create", { collection: "page", data: { title: "Story" } });
		expect(created.isError).toBe(true);
	});

	it("refuses tools the role doesn't reach, even with a higher built-in level", async () => {
		const result = await call("schema_create_collection", {
			slug: "jobs",
			label: "Jobs",
			labelSingular: "Job",
		});
		expect(result.isError).toBe(true);
	});
});
