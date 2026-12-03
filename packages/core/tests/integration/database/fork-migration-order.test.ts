import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createDatabase } from "../../../src/database/connection.js";
import {
	createMigrator,
	getExactMigrationStatus,
	MIGRATION_NAMES,
	runMigrations,
} from "../../../src/database/migrations/runner.js";
import type { Database } from "../../../src/database/types.js";

// Migrations this fork shipped before upstream's editorial comments. Databases
// that ran them must accept every later migration without unordered mode.
const FORK_ONLY = [
	"099_revision_published_at",
	"100_media_alt_decorative",
	"101_oauth_token_site",
	"102_user_sessions",
];

describe("migration order across the fork and upstream", () => {
	let db: Kysely<Database>;

	beforeEach(() => {
		db = createDatabase({ url: ":memory:" });
	});

	afterEach(async () => {
		await db.destroy();
	});

	it("registers migrations in the order Kysely sorts them", () => {
		expect([...MIGRATION_NAMES]).toEqual(MIGRATION_NAMES.toSorted());
	});

	it("names every migration added after the fork's own so it sorts after them", () => {
		const lastForkIndex = MIGRATION_NAMES.indexOf(FORK_ONLY.at(-1)!);
		for (const name of FORK_ONLY) expect(MIGRATION_NAMES).toContain(name);
		expect(MIGRATION_NAMES.indexOf("103_editorial_comments")).toBeGreaterThan(lastForkIndex);
	});

	it("upgrades a database that already ran the fork's migrations", async () => {
		const { error } = await createMigrator(db).migrateTo(FORK_ONLY.at(-1)!);
		expect(error).toBeUndefined();

		const { pending } = await getExactMigrationStatus(db);
		expect(pending).toEqual(MIGRATION_NAMES.slice(MIGRATION_NAMES.indexOf(FORK_ONLY.at(-1)!) + 1));

		const { applied } = await runMigrations(db);
		expect(applied).toEqual(pending);
		expect((await getExactMigrationStatus(db)).pending).toEqual([]);
	});
});
