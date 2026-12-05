import { describe, expect, it } from "vitest";

// Import source (not package `dist`) so the contract tracks edits without a prior `core` build.
import {
	COLLECTION_ACTIONS,
	type CollectionAction,
	levelForCollection,
} from "../../../core/src/multisite/custom-access.js";
import { collectionUser } from "../../src/lib/content-permissions.js";

function subsets(actions: readonly CollectionAction[]): CollectionAction[][] {
	return actions.reduce<CollectionAction[][]>(
		(all, action) => [...all, ...all.map((subset) => [...subset, action])],
		[[]],
	);
}

describe("custom role drift guard", () => {
	it("gives each request the level the server runs it at, for every grant", () => {
		for (const actions of subsets(COLLECTION_ACTIONS)) {
			for (const request of ["view", "create", "write", "publish"] as const) {
				const server =
					levelForCollection(
						{ roles: [], collections: { careers: actions }, media: "none", settings: "none" },
						"careers",
						request,
					) ?? 0;
				const admin = collectionUser(
					{ id: "u", role: 40, customRole: { collections: { careers: actions } } },
					"careers",
					request,
				).role;
				expect({ actions, request, role: admin }).toEqual({ actions, request, role: server });
			}
		}
	});

	it("leaves built-in roles unchanged", () => {
		expect(collectionUser({ id: "u", role: 30 }, "careers", "publish")).toEqual({
			id: "u",
			role: 30,
		});
	});
});
