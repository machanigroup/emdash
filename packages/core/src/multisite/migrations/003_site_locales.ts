import type { Kysely } from "kysely";

export async function up(db: Kysely<unknown>): Promise<void> {
	const tables = await db.introspection.getTables();
	const sites = tables.find((table) => table.name === "_emdash_sites");
	if (sites?.columns.some((column) => column.name === "locales")) return;
	await db.schema.alterTable("_emdash_sites").addColumn("locales", "text").execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
	await db.schema.alterTable("_emdash_sites").dropColumn("locales").execute();
}
