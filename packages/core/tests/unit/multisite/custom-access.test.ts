import { Role } from "@emdash-cms/auth";
import { describe, expect, it } from "vitest";

import {
	type CustomAccess,
	ceilingLevel,
	levelForMcpTool,
	levelForRequest,
} from "../../../src/multisite/custom-access.js";

const careersEditor: CustomAccess = {
	roles: [{ id: "r1", name: "Careers editor" }],
	collections: { careers: ["view", "create", "edit", "publish"] },
	media: "upload",
	settings: "none",
};

const reviewer: CustomAccess = {
	roles: [{ id: "r2", name: "Reviewer" }],
	collections: { "*": ["view", "approve"] },
	media: "none",
	settings: "none",
};

const drafter: CustomAccess = {
	roles: [{ id: "r3", name: "Drafter" }],
	collections: { stories: ["view", "create"] },
	media: "none",
	settings: "view",
};

const api = (path: string) => `/_emdash/api/${path}`;

describe("levelForRequest", () => {
	it("lets a Careers editor read, write and publish Careers only", () => {
		expect(levelForRequest(careersEditor, api("content/careers"), "GET")).toBe(Role.CONTRIBUTOR);
		expect(levelForRequest(careersEditor, api("content/careers"), "POST")).toBe(Role.EDITOR);
		expect(levelForRequest(careersEditor, api("content/careers/01J"), "PUT")).toBe(Role.EDITOR);
		expect(levelForRequest(careersEditor, api("content/careers/01J/publish"), "POST")).toBe(
			Role.EDITOR,
		);
		expect(levelForRequest(careersEditor, api("content/careers/01J/schedule"), "DELETE")).toBe(
			Role.EDITOR,
		);
	});

	it("refuses what the grant leaves out, and collections without a grant", () => {
		expect(levelForRequest(careersEditor, api("content/careers/01J"), "DELETE")).toBeNull();
		expect(
			levelForRequest(careersEditor, api("content/careers/01J/permanent"), "DELETE"),
		).toBeNull();
		expect(
			levelForRequest(careersEditor, api("content/careers/01J/review/approve"), "POST"),
		).toBeNull();
		expect(levelForRequest(careersEditor, api("content/stories"), "GET")).toBeNull();
		expect(levelForRequest(careersEditor, api("content/stories/01J"), "PUT")).toBeNull();
		expect(levelForRequest(careersEditor, api("content/st%6Fries"), "GET")).toBeNull();
	});

	it("lets a reviewer approve in every collection without editing", () => {
		expect(levelForRequest(reviewer, api("content/posts/01J/review/approve"), "POST")).toBe(
			Role.EDITOR,
		);
		expect(levelForRequest(reviewer, api("content/posts/01J/review/request-changes"), "POST")).toBe(
			Role.EDITOR,
		);
		expect(levelForRequest(reviewer, api("content/posts/01J/review/submit"), "POST")).toBeNull();
		expect(levelForRequest(reviewer, api("content/posts/01J"), "PUT")).toBeNull();
		expect(levelForRequest(reviewer, api("content/posts/01J/threads"), "POST")).toBe(
			Role.CONTRIBUTOR,
		);
	});

	it("keeps someone who may only create to their own drafts", () => {
		expect(levelForRequest(drafter, api("content/stories"), "POST")).toBe(Role.CONTRIBUTOR);
		expect(levelForRequest(drafter, api("content/stories/01J"), "PUT")).toBe(Role.CONTRIBUTOR);
		expect(levelForRequest(drafter, api("content/stories/01J/publish"), "POST")).toBeNull();
	});

	it("narrows media to the role's media access", () => {
		expect(levelForRequest(careersEditor, api("media"), "GET")).toBe(Role.SUBSCRIBER);
		expect(levelForRequest(careersEditor, api("media"), "POST")).toBe(Role.AUTHOR);
		expect(levelForRequest(reviewer, api("media/01J"), "DELETE")).toBeNull();
	});

	it("lets settings be read only with settings access, and never changed", () => {
		expect(levelForRequest(drafter, api("settings"), "GET")).toBe(Role.EDITOR);
		expect(levelForRequest(drafter, api("settings"), "POST")).toBeNull();
		expect(levelForRequest(careersEditor, api("settings"), "GET")).toBe(Role.CONTRIBUTOR);
		expect(levelForRequest(careersEditor, api("schema/collections"), "POST")).toBeNull();
	});

	it("runs everything else at the lowest level the role needs", () => {
		expect(levelForRequest(careersEditor, api("menus"), "POST")).toBe(Role.CONTRIBUTOR);
		expect(levelForRequest(careersEditor, "/_emdash/admin/content/careers", "GET")).toBe(
			Role.CONTRIBUTOR,
		);
		expect(levelForRequest({ ...reviewer, collections: {} }, api("dashboard"), "GET")).toBe(
			Role.SUBSCRIBER,
		);
	});
});

describe("ceilingLevel", () => {
	it("is the highest built-in level any grant needs", () => {
		expect(ceilingLevel(careersEditor)).toBe(Role.EDITOR);
		expect(ceilingLevel(reviewer)).toBe(Role.EDITOR);
		expect(ceilingLevel({ ...drafter, settings: "none" })).toBe(Role.CONTRIBUTOR);
		expect(ceilingLevel({ roles: [], collections: {}, media: "upload", settings: "none" })).toBe(
			Role.AUTHOR,
		);
	});
});

describe("levelForMcpTool", () => {
	it("narrows content tools to their collection", () => {
		expect(levelForMcpTool(careersEditor, "content_get", { collection: "careers" })).toBe(
			Role.CONTRIBUTOR,
		);
		expect(levelForMcpTool(careersEditor, "content_publish", { collection: "careers" })).toBe(
			Role.EDITOR,
		);
		expect(levelForMcpTool(careersEditor, "content_get", { collection: "stories" })).toBeNull();
		expect(levelForMcpTool(careersEditor, "content_delete", { collection: "careers" })).toBeNull();
		expect(levelForMcpTool(careersEditor, "revision_restore", { revisionId: "x" })).toBeNull();
	});

	it("refuses other tools that name a collection the role can't open", () => {
		expect(
			levelForMcpTool(careersEditor, "editorial_thread_list", { collection: "stories" }),
		).toBeNull();
		expect(levelForMcpTool(careersEditor, "search", { query: "jobs" })).toBe(Role.CONTRIBUTOR);
	});

	it("narrows media and settings tools", () => {
		expect(levelForMcpTool(careersEditor, "media_upload", {})).toBe(Role.AUTHOR);
		expect(levelForMcpTool(reviewer, "media_delete", { id: "m" })).toBeNull();
		expect(levelForMcpTool(drafter, "settings_get", {})).toBe(Role.EDITOR);
		expect(levelForMcpTool(careersEditor, "settings_get", {})).toBe(Role.CONTRIBUTOR);
	});
});
