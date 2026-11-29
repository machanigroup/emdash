import { describe, expect, it } from "vitest";

// Import source (not package `dist`) so the contract tracks edits without a prior `auth` build.
import { Permissions } from "../../../auth/src/rbac.js";
import { PERMISSION_MIN_ROLE, type AdminPermission } from "../../src/lib/permissions.js";

describe("admin permission drift guard", () => {
	it("admin minimum roles match the server permission map", () => {
		for (const [permission, minRole] of Object.entries(PERMISSION_MIN_ROLE)) {
			expect({ permission, minRole }).toEqual({
				permission,
				minRole: Permissions[permission as AdminPermission],
			});
		}
	});
});
