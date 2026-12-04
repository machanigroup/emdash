import { z } from "zod";

import { MAX_NAMED_REVIEWERS, MAX_REQUIRED_APPROVALS } from "../../review/settings.js";

export const REVIEW_REASON_MAX_LENGTH = 10_000;

const optionalRev = z.string().max(512).optional().meta({
	description:
		"The entry's `_rev` the reviewer read. When sent and no longer current, the request fails with 409 CONFLICT, so nobody approves a draft they haven't seen.",
});

export const reviewApproveBody = z.object({ _rev: optionalRev }).meta({ id: "ReviewApproveBody" });

export const reviewRequestChangesBody = z
	.object({
		_rev: optionalRev,
		reason: z.string().trim().min(1).max(REVIEW_REASON_MAX_LENGTH).meta({
			description:
				"What needs to change. Posted as an editorial comment thread on the entry. Mention a user with `<@USER_ID>`.",
		}),
	})
	.meta({ id: "ReviewRequestChangesBody" });

export const reviewQueueQuery = z.object({
	limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

export const reviewSettingsBody = z
	.object({
		requiredApprovals: z.number().int().min(0).max(MAX_REQUIRED_APPROVALS),
		approverRoles: z
			.array(z.union([z.literal(20), z.literal(30), z.literal(40), z.literal(50)]))
			.max(5),
		collectionReviewers: z.record(
			z
				.string()
				.regex(/^[a-z][a-z0-9_]*$/)
				.max(63),
			z.array(z.string().min(1).max(128)).max(MAX_NAMED_REVIEWERS),
		),
		allowSelfApproval: z.boolean(),
	})
	.meta({ id: "ReviewSettingsBody" });
