import type { Kysely } from "kysely";

import { columnExists } from "../dialect-helpers.js";

/**
 * Binds OAuth authorization codes and tokens to a site. On a multi-site
 * deployment's shared admin host, people approve a client for one of their
 * sites, and requests with the token run as that site. Null everywhere else.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
	if (!(await columnExists(db, "_emdash_authorization_codes", "site_id"))) {
		await db.schema
			.alterTable("_emdash_authorization_codes")
			.addColumn("site_id", "text")
			.execute();
	}
	if (!(await columnExists(db, "_emdash_oauth_tokens", "site_id"))) {
		await db.schema.alterTable("_emdash_oauth_tokens").addColumn("site_id", "text").execute();
	}
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_oauth_tokens").dropColumn("site_id").execute();
	await db.schema.alterTable("_emdash_authorization_codes").dropColumn("site_id").execute();
}
