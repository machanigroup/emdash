import { z } from "zod";

const releaseDateTime = z.iso
	.datetime({ offset: true, message: "must be an ISO 8601 datetime" })
	.meta({ description: "ISO 8601 datetime with Z or an explicit offset" });

export const releaseBody = z
	.object({
		name: z.string().trim().min(1).max(120),
		description: z.string().trim().max(2000).nullish(),
		type: z.enum(["asap", "scheduled", "undecided"]).meta({
			description:
				"asap: publish as soon as someone publishes it. scheduled: publish at scheduledAt. undecided: no date yet.",
		}),
		scheduledAt: releaseDateTime.nullish(),
	})
	.meta({ id: "ReleaseBody" });

export const releaseListQuery = z.object({
	status: z.enum(["active", "published", "reverted", "all"]).optional().default("active"),
	limit: z.coerce.number().int().min(1).max(100).optional().default(20),
	cursor: z
		.string()
		.regex(/^\d{1,7}$/)
		.optional()
		.meta({ description: "The `nextCursor` of the previous page" }),
});

export const releaseEntryBody = z
	.object({
		collection: z
			.string()
			.regex(/^[a-z][a-z0-9_]*$/)
			.max(63),
		entryId: z.string().min(1).max(128),
	})
	.meta({ id: "ReleaseEntryBody" });

export const releaseScheduleBody = z
	.object({ scheduledAt: releaseDateTime })
	.meta({ id: "ReleaseScheduleBody" });

export const releasePreviewUrlBody = z
	.object({
		expiresIn: z.union([z.string(), z.number()]).optional(),
		path: z
			.string()
			.max(2000)
			.regex(/^\/(?!\/)/, "must be a path on the site, starting with /")
			.optional(),
	})
	.meta({ id: "ReleasePreviewUrlBody" });
