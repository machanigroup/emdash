import type { Kysely, Selectable } from "kysely";
import { monotonicFactory } from "ulidx";

import type { Database, ReviewRequestTable } from "../types.js";

const ulid = monotonicFactory();

export type ReviewRequestState = "in_review" | "changes_requested";

export interface ReviewRequest {
	collection: string;
	entryId: string;
	state: ReviewRequestState;
	revisionKey: string;
	submittedBy: string | null;
	submittedAt: string;
	threadId: string | null;
	updatedAt: string;
}

export interface ReviewApproval {
	id: string;
	approverId: string;
	revisionKey: string;
	createdAt: string;
}

function toRequest(row: Selectable<ReviewRequestTable>): ReviewRequest {
	return {
		collection: row.collection,
		entryId: row.entry_id,
		state: row.state === "changes_requested" ? "changes_requested" : "in_review",
		revisionKey: row.revision_key,
		submittedBy: row.submitted_by,
		submittedAt: row.submitted_at,
		threadId: row.thread_id,
		updatedAt: row.updated_at,
	};
}

/** Review requests and approvals for entries on this site. */
export class ReviewRepository {
	constructor(private db: Kysely<Database>) {}

	async findRequest(collection: string, entryId: string): Promise<ReviewRequest | null> {
		const row = await this.db
			.selectFrom("_emdash_review_requests")
			.selectAll()
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.executeTakeFirst();
		return row ? toRequest(row) : null;
	}

	async submit(input: {
		collection: string;
		entryId: string;
		revisionKey: string;
		submittedBy: string;
		now: string;
	}): Promise<void> {
		await this.db
			.insertInto("_emdash_review_requests")
			.values({
				collection: input.collection,
				entry_id: input.entryId,
				state: "in_review",
				revision_key: input.revisionKey,
				submitted_by: input.submittedBy,
				submitted_at: input.now,
				thread_id: null,
				updated_at: input.now,
			})
			.onConflict((oc) =>
				oc.columns(["collection", "entry_id"]).doUpdateSet({
					state: "in_review",
					revision_key: input.revisionKey,
					submitted_by: input.submittedBy,
					submitted_at: input.now,
					updated_at: input.now,
				}),
			)
			.execute();
	}

	async requestChanges(input: {
		collection: string;
		entryId: string;
		threadId: string;
		now: string;
	}): Promise<void> {
		await this.db
			.updateTable("_emdash_review_requests")
			.set({ state: "changes_requested", thread_id: input.threadId, updated_at: input.now })
			.where("collection", "=", input.collection)
			.where("entry_id", "=", input.entryId)
			.execute();
		await this.clearApprovals(input.collection, input.entryId);
	}

	async listApprovals(collection: string, entryId: string): Promise<ReviewApproval[]> {
		const rows = await this.db
			.selectFrom("_emdash_review_approvals")
			.select(["id", "approver_id", "revision_key", "created_at"])
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.orderBy("created_at", "asc")
			.orderBy("id", "asc")
			.execute();
		return rows.map((row) => ({
			id: row.id,
			approverId: row.approver_id,
			revisionKey: row.revision_key,
			createdAt: row.created_at,
		}));
	}

	/** Records an approval. Returns false when this approver already approved this draft. */
	async approve(input: {
		collection: string;
		entryId: string;
		revisionKey: string;
		approverId: string;
		now: string;
	}): Promise<boolean> {
		const result = await this.db
			.insertInto("_emdash_review_approvals")
			.values({
				id: ulid(),
				collection: input.collection,
				entry_id: input.entryId,
				revision_key: input.revisionKey,
				approver_id: input.approverId,
				created_at: input.now,
			})
			.onConflict((oc) =>
				oc.columns(["collection", "entry_id", "revision_key", "approver_id"]).doNothing(),
			)
			.executeTakeFirst();
		return (result.numInsertedOrUpdatedRows ?? 0n) > 0n;
	}

	async clearApprovals(collection: string, entryId: string): Promise<void> {
		await this.db
			.deleteFrom("_emdash_review_approvals")
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.execute();
	}

	/** Ends the review cycle for an entry, as publishing does. */
	async deleteForEntry(collection: string, entryId: string): Promise<void> {
		await this.clearApprovals(collection, entryId);
		await this.db
			.deleteFrom("_emdash_review_requests")
			.where("collection", "=", collection)
			.where("entry_id", "=", entryId)
			.execute();
	}

	async deleteForCollection(collection: string): Promise<void> {
		await this.db
			.deleteFrom("_emdash_review_approvals")
			.where("collection", "=", collection)
			.execute();
		await this.db
			.deleteFrom("_emdash_review_requests")
			.where("collection", "=", collection)
			.execute();
	}

	/** Entries waiting for review, oldest submission first. */
	async listInReview(limit: number): Promise<ReviewRequest[]> {
		const rows = await this.db
			.selectFrom("_emdash_review_requests")
			.selectAll()
			.where("state", "=", "in_review")
			.orderBy("submitted_at", "asc")
			.orderBy("collection", "asc")
			.orderBy("entry_id", "asc")
			.limit(limit)
			.execute();
		return rows.map(toRequest);
	}
}
