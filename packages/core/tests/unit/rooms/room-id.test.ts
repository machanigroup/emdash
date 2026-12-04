import { describe, expect, it } from "vitest";

import { runWithContext } from "../../../src/request-context.js";
import { siteRoomId } from "../../../src/rooms/scope.js";
import { parseRoomId, roomId, roomIdFromPath } from "../../../src/rooms/types.js";

const SITE = "01JSITEA0000000000000000AA";
const ROOM_PATH = "/blog/_emdash/api/content/posts/01%20ID/room";

describe("room IDs", () => {
	it("gives the same entry ID on two sites two rooms, and a single site the plain ID", () => {
		const entry = { collection: "posts", id: "01ENTRY" };
		const rooms = new Set([
			roomId(entry),
			roomId({ ...entry, site: SITE }),
			roomId({ ...entry, site: "01JSITEB0000000000000000BB" }),
		]);

		expect(rooms.size).toBe(3);
		expect(roomId(entry)).toBe("posts:01ENTRY");
	});

	it("reads back the entry and site a room ID names", () => {
		for (const entry of [
			{ collection: "posts", id: "01ENTRY" },
			{ collection: "posts", id: "a:b/c", site: SITE },
		]) {
			expect(parseRoomId(roomId(entry))).toEqual(entry);
		}
		expect(parseRoomId("/posts:1")).toBeNull();
		expect(parseRoomId(`${SITE}/:1`)).toBeNull();
		expect(parseRoomId("a b/posts:1")).toBeNull();
	});

	it("takes the site from an upgrade's query, and ignores a site no room could have", () => {
		expect(roomIdFromPath(ROOM_PATH)).toBe("posts:01 ID");
		expect(roomIdFromPath(ROOM_PATH, null)).toBe("posts:01 ID");
		expect(roomIdFromPath(ROOM_PATH, SITE)).toBe(`${SITE}/posts:01 ID`);
		expect(roomIdFromPath(ROOM_PATH, "../other")).toBeNull();
		expect(roomIdFromPath("/_emdash/api/content/a%2Fposts/1/room")).toBeNull();
	});

	it("scopes an entry's room to the site the request runs as", () => {
		const entry = { collection: "posts", id: "01ENTRY" };

		expect(siteRoomId(entry)).toBe("posts:01ENTRY");
		expect(runWithContext({ editMode: false, siteId: SITE }, () => siteRoomId(entry))).toBe(
			`${SITE}/posts:01ENTRY`,
		);
		expect(
			runWithContext({ editMode: false, siteId: "control-plane" }, () => siteRoomId(entry)),
		).toBe("posts:01ENTRY");
		expect(
			runWithContext({ editMode: false, siteId: SITE }, () =>
				siteRoomId({ ...entry, site: "01JSITEB0000000000000000BB" }),
			),
		).toBe("01JSITEB0000000000000000BB/posts:01ENTRY");
	});
});
