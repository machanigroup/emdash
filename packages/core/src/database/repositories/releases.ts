import { sql, type Kysely, type Selectable } from "kysely";
import { ulid } from "ulidx";

import { chunks, SQL_BATCH_SIZE } from "../../utils/chunks.js";
import type { Database, ReleaseItemTable, ReleaseTable } from "../types.js";

export type ReleaseType = "asap" | "scheduled" | "undecided";
export type ReleaseStatus = "open" | "scheduled" | "publishing" | "published" | "reverted";

/** Statuses in which a release still holds its entries' pending changes. */
export const ACTIVE_RELEASE_STATUSES: readonly ReleaseStatus[] = [
	"open",
	"scheduled",
	"publishing",
];

/** One entry's reason a release couldn't publish. */
export interface ReleaseProblem {
	collection: string;
	entryId: string;
	code: string;
	message: string;
}

/** Why the last publish attempt failed. */
export interface ReleaseFailure {
	at: string;
	message: string;
	problems: ReleaseProblem[];
}

export interface Release {
	id: string;
	name: string;
	description: string | null;
	type: ReleaseType;
	scheduledAt: string | null;
	status: ReleaseStatus;
	lastError: ReleaseFailure | null;
	createdBy: string | null;
	createdAt: string;
	updatedAt: string;
	publishedAt: string | null;
	publishedBy: string | null;
	revertedAt: string | null;
	revertedBy: string | null;
}

export interface ReleaseItem {
	releaseId: string;
	collection: string;
	entryId: string;
	addedBy: string | null;
	addedAt: string;
	previousStatus: string | null;
	previousLiveRevisionId: string | null;
	publishedRevisionId: string | null;
}

const TYPES: ReadonlySet<string> = new Set(["asap", "scheduled", "undecided"]);
const STATUSES: ReadonlySet<string> = new Set([
	"open",
	"scheduled",
	"publishing",
	"published",
	"reverted",
]);

function parseFailure(value: string | null): ReleaseFailure | null {
	if (!value) return null;
	try {
		const parsed: unknown = JSON.parse(value);
		if (parsed && typeof parsed === "object" && "message" in parsed) {
			// eslint-disable-next-line typescript/no-unsafe-type-assertion -- written by recordFailure
			return parsed as ReleaseFailure;
		}
	} catch {
		// A value that isn't JSON is shown as the message.
	}
	return { at: "", message: value, problems: [] };
}

function toRelease(row: Selectable<ReleaseTable>): Release {
	return {
		id: row.id,
		name: row.name,
		description: row.description,
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- checked against TYPES
		type: (TYPES.has(row.release_type) ? row.release_type : "undecided") as ReleaseType,
		scheduledAt: row.scheduled_at,
		// eslint-disable-next-line typescript/no-unsafe-type-assertion -- checked against STATUSES
		status: (STATUSES.has(row.status) ? row.status : "open") as ReleaseStatus,
		lastError: parseFailure(row.last_error),
		createdBy: row.created_by,
		createdAt: row.created_at,
		updatedAt: row.updated_at,
		publishedAt: row.published_at,
		publishedBy: row.published_by,
		revertedAt: row.reverted_at,
		revertedBy: row.reverted_by,
	};
}

function toItem(row: Selectable<ReleaseItemTable>): ReleaseItem {
	return {
		releaseId: row.release_id,
		collection: row.collection,
		entryId: row.entry_id,
		addedBy: row.added_by,
		addedAt: row.added_at,
		previousStatus: row.previous_status,
		previousLiveRevisionId: row.previous_live_revision_id,
		publishedRevisionId: row.published_revision_id,
	};
}

export interface ReleaseListOptions {
	status?: "active" | "published" | "reverted" | "all";
	limit: number;
	offset: number;
}

/** A site's content releases and the entries in them. */
export class ReleaseRepository {
	constructor(private db: Kysely<Database>) {}

	async create(input: {
		name: string;
		description: string | null;
		type: ReleaseType;
		scheduledAt: string | null;
		createdBy: string | null;
		now: string;
	}): Promise<Release> {
		const row: Selectable<ReleaseTable> = {
			id: ulid(),
			name: input.name,
			description: input.description,
			release_type: input.type,
			scheduled_at: input.type === "scheduled" ? input.scheduledAt : null,
			status: "open",
			last_error: null,
			created_by: input.createdBy,
			created_at: input.now,
			updated_at: input.now,
			published_at: null,
			published_by: null,
			reverted_at: null,
			reverted_by: null,
		};
		await this.db.insertInto("_emdash_releases").values(row).execute();
		return toRelease(row);
	}

	async findById(id: string): Promise<Release | null> {
		const row = await this.db
			.selectFrom("_emdash_releases")
			.selectAll()
			.where("id", "=", id)
			.executeTakeFirst();
		return row ? toRelease(row) : null;
	}

	async update(
		id: string,
		input: {
			name: string;
			description: string | null;
			type: ReleaseType;
			scheduledAt: string | null;
			now: string;
		},
	): Promise<void> {
		await this.db
			.updateTable("_emdash_releases")
			.set({
				name: input.name,
				description: input.description,
				release_type: input.type,
				scheduled_at: input.type === "scheduled" ? input.scheduledAt : null,
				updated_at: input.now,
			})
			.where("id", "=", id)
			.execute();
	}

	async delete(id: string): Promise<void> {
		await this.db.deleteFrom("_emdash_release_items").where("release_id", "=", id).execute();
		await this.db.deleteFrom("_emdash_releases").where("id", "=", id).execute();
	}

	async list(
		options: ReleaseListOptions,
	): Promise<{ items: Array<Release & { entryCount: number }>; total: number }> {
		const statuses =
			options.status === "published"
				? ["published"]
				: options.status === "reverted"
					? ["reverted"]
					: options.status === "all"
						? null
						: [...ACTIVE_RELEASE_STATUSES];
		let query = this.db.selectFrom("_emdash_releases as r");
		if (statuses) query = query.where("r.status", "in", statuses);
		const [rows, count] = await Promise.all([
			query
				.selectAll("r")
				.select((eb) =>
					eb
						.selectFrom("_emdash_release_items as i")
						.select((inner) => inner.fn.countAll<number>().as("n"))
						.whereRef("i.release_id", "=", "r.id")
						.as("entry_count"),
				)
				.orderBy("r.updated_at", "desc")
				.orderBy("r.id", "desc")
				.limit(options.limit)
				.offset(options.offset)
				.execute(),
			query.select((eb) => eb.fn.countAll<number>().as("total")).executeTakeFirst(),
		]);
		return {
			items: rows.map((row) => ({
				...toRelease(row),
				entryCount: Number(row.entry_count ?? 0),
			})),
			total: Number(count?.total ?? 0),
		};
	}

	async listItems(releaseId: string): Promise<ReleaseItem[]> {
		const rows = await this.db
			.selectFrom("_emdash_release_items")
			.selectAll()
			.where("release_id", "=", releaseId)
			.orderBy("added_at", "asc")
			.orderBy("collection", "asc")
			.orderBy("entry_id", "asc")
			.execute();
		return rows.map(toItem);
	}

	async countItems(releaseId: string): Promise<number> {
		const row = await this.db
			.selectFrom("_emdash_release_items")
			.select((eb) => eb.fn.countAll<number>().as("n"))
			.where("release_id", "=", releaseId)
			.executeTakeFirst();
		return Number(row?.n ?? 0);
	}

	/** The release that holds the entry's pending changes, if one does. */
	async findActiveForEntry(collection: string, entryId: string): Promise<Release | null> {
		const row = await this.db
			.selectFrom("_emdash_release_items as i")
			.innerJoin("_emdash_releases as r", "r.id", "i.release_id")
			.selectAll("r")
			.where("i.collection", "=", collection)
			.where("i.entry_id", "=", entryId)
			.where("r.status", "in", [...ACTIVE_RELEASE_STATUSES])
			.orderBy("r.created_at", "asc")
			.executeTakeFirst();
		return row ? toRelease(row) : null;
	}

	async addItem(input: {
		releaseId: string;
		collection: string;
		entryId: string;
		addedBy: string | null;
		now: string;
	}): Promise<void> {
		await this.db
			.insertInto("_emdash_release_items")
			.values({
				release_id: input.releaseId,
				collection: input.collection,
				entry_id: input.entryId,
				added_by: input.addedBy,
				added_at: input.now,
				previous_status: null,
				previous_live_revision_id: null,
				published_revision_id: null,
			})
			.onConflict((oc) => oc.columns(["release_id", "collection", "entry_id"]).doNothing())
			.execute();
		await this.touch(input.releaseId, input.now);
	}

	async removeItem(
		releaseId: string,
		collection: string,
		entryId: string,
		now: string,
	): Promise<boolean> {
		const result = await this.db
			.deleteFrom("_emdash_release_items")
			.where("release_id", "=", releaseId)
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.executeTakeFirst();
		const removed = Number(result.numDeletedRows) > 0;
		if (removed) await this.touch(releaseId, now);
		return removed;
	}

	async touch(id: string, now: string): Promise<void> {
		await this.db
			.updateTable("_emdash_releases")
			.set({ updated_at: now })
			.where("id", "=", id)
			.execute();
	}

	/**
	 * Moves the release from one status to another only if it is still in one
	 * of `from`. Returns false when another request moved it first.
	 */
	async transition(
		id: string,
		from: readonly ReleaseStatus[],
		to: ReleaseStatus,
		now: string,
		extra: Partial<Pick<ReleaseTable, "scheduled_at" | "release_type" | "last_error">> = {},
	): Promise<boolean> {
		const result = await this.db
			.updateTable("_emdash_releases")
			.set({ status: to, updated_at: now, ...extra })
			.where("id", "=", id)
			.where("status", "in", [...from])
			.executeTakeFirst();
		return Number(result.numUpdatedRows) > 0;
	}

	async recordFailure(id: string, failure: ReleaseFailure): Promise<void> {
		await this.db
			.updateTable("_emdash_releases")
			.set({ last_error: JSON.stringify(failure) })
			.where("id", "=", id)
			.execute();
	}

	async recordItemPublished(
		item: Pick<ReleaseItem, "releaseId" | "collection" | "entryId">,
		previous: { status: string; liveRevisionId: string | null },
		publishedRevisionId: string | null,
	): Promise<void> {
		await this.db
			.updateTable("_emdash_release_items")
			.set({
				previous_status: previous.status,
				previous_live_revision_id: previous.liveRevisionId,
				published_revision_id: publishedRevisionId,
			})
			.where("release_id", "=", item.releaseId)
			.where("collection", "=", item.collection)
			.where("entry_id", "=", item.entryId)
			.execute();
	}

	async markPublished(id: string, by: string | null, now: string): Promise<void> {
		await this.db
			.updateTable("_emdash_releases")
			.set({
				status: "published",
				published_at: now,
				published_by: by,
				last_error: null,
				updated_at: now,
			})
			.where("id", "=", id)
			.execute();
	}

	async markReverted(id: string, by: string | null, now: string): Promise<void> {
		await this.db
			.updateTable("_emdash_releases")
			.set({ status: "reverted", reverted_at: now, reverted_by: by, updated_at: now })
			.where("id", "=", id)
			.execute();
	}

	/** Scheduled releases whose time has come, earliest first. */
	async listDue(now: string, limit: number): Promise<Release[]> {
		const rows = await this.db
			.selectFrom("_emdash_releases")
			.selectAll()
			.where("status", "=", "scheduled")
			.where("scheduled_at", "is not", null)
			.where("scheduled_at", "<=", now)
			.orderBy("scheduled_at", "asc")
			.orderBy("id", "asc")
			.limit(limit)
			.execute();
		return rows.map(toRelease);
	}

	/** The earliest scheduled release after `after` and no later than `until`. */
	async findNextScheduledAt(after: string, until: string): Promise<string | null> {
		const row = await this.db
			.selectFrom("_emdash_releases")
			.select("scheduled_at")
			.where("status", "=", "scheduled")
			.where("scheduled_at", ">", after)
			.where("scheduled_at", "<=", until)
			.orderBy("scheduled_at", "asc")
			.executeTakeFirst();
		return row?.scheduled_at ?? null;
	}

	/** Releases scheduled or published within a time range, for the calendar. */
	async listInRange(
		from: string,
		to: string,
		limit: number,
	): Promise<Array<Release & { entryCount: number }>> {
		const rows = await this.db
			.selectFrom("_emdash_releases as r")
			.selectAll("r")
			.select((eb) =>
				eb
					.selectFrom("_emdash_release_items as i")
					.select((inner) => inner.fn.countAll<number>().as("n"))
					.whereRef("i.release_id", "=", "r.id")
					.as("entry_count"),
			)
			.where((eb) =>
				eb.or([
					eb.and([
						eb("r.status", "=", "scheduled"),
						eb("r.scheduled_at", ">=", from),
						eb("r.scheduled_at", "<", to),
					]),
					eb.and([
						eb("r.status", "in", ["published", "reverted"]),
						eb("r.published_at", ">=", from),
						eb("r.published_at", "<", to),
					]),
				]),
			)
			.orderBy(sql`COALESCE(r.published_at, r.scheduled_at)`)
			.orderBy("r.id")
			.limit(limit)
			.execute();
		return rows.map((row) => ({ ...toRelease(row), entryCount: Number(row.entry_count ?? 0) }));
	}

	/** Items of the given releases, keyed by release ID. */
	async listItemsFor(releaseIds: string[]): Promise<Map<string, ReleaseItem[]>> {
		const byRelease = new Map<string, ReleaseItem[]>();
		for (const batch of chunks(releaseIds, SQL_BATCH_SIZE)) {
			const rows = await this.db
				.selectFrom("_emdash_release_items")
				.selectAll()
				.where("release_id", "in", batch)
				.orderBy("added_at", "asc")
				.execute();
			for (const row of rows) {
				const list = byRelease.get(row.release_id) ?? [];
				list.push(toItem(row));
				byRelease.set(row.release_id, list);
			}
		}
		return byRelease;
	}

	async deleteForCollection(collection: string): Promise<void> {
		await this.db
			.deleteFrom("_emdash_release_items")
			.where("collection", "=", collection)
			.execute();
	}

	async deleteForEntry(collection: string, entryId: string): Promise<void> {
		await this.db
			.deleteFrom("_emdash_release_items")
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.where((eb) =>
				eb(
					"release_id",
					"in",
					eb
						.selectFrom("_emdash_releases")
						.select("id")
						.where("status", "in", [...ACTIVE_RELEASE_STATUSES]),
				),
			)
			.execute();
	}
}
