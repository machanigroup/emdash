import { z } from "zod";

import { cursorPaginationQuery } from "./common.js";

const brandRole = z.enum(["logo_light", "logo_dark", "icon", "photography"]);
const shortText = z.string().trim().max(500).nullable().optional();
const isoDate = z
	.string()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date such as 2027-01-31")
	.nullable()
	.optional();
const tagList = z.array(z.string().trim().min(1).max(60)).max(30);
const orgIdList = z.array(z.string().min(1).max(64)).max(200);

export const groupMediaListQuery = cursorPaginationQuery
	.extend({
		q: z.string().trim().min(1).max(200).optional(),
		tag: z.string().trim().min(1).max(60).optional(),
		folder: z.string().min(1).max(64).optional(),
		brandRole: z.union([brandRole, z.literal("any")]).optional(),
		expired: z.literal("1").optional(),
		mimeType: z.string().max(400).optional(),
		siteId: z.string().min(1).max(64).optional(),
	})
	.meta({ id: "GroupMediaListQuery" });

export const groupMediaUploadForm = z.object({
	orgId: z.string().min(1).max(64).nullable().optional(),
	brandRole: brandRole.nullable().optional(),
});

export const groupMediaUpdateBody = z
	.object({
		alt: shortText,
		caption: shortText,
		photographer: shortText,
		credit: shortText,
		licence: shortText,
		licenceExpiresAt: isoDate,
		orgId: z.string().min(1).max(64).nullable().optional(),
		brandRole: brandRole.nullable().optional(),
		tags: tagList.optional(),
		allowedOrgIds: orgIdList.optional(),
	})
	.meta({ id: "GroupMediaUpdateBody" });

export const groupMediaBulkBody = z
	.object({
		ids: z.array(z.string().min(1).max(64)).min(1).max(200),
		addTags: tagList.optional(),
		removeTags: tagList.optional(),
		photographer: shortText,
		credit: shortText,
		licence: shortText,
		licenceExpiresAt: isoDate,
		orgId: z.string().min(1).max(64).nullable().optional(),
		allowedOrgIds: orgIdList.optional(),
	})
	.meta({ id: "GroupMediaBulkBody" });

export const brandAdminBody = z
	.object({ email: z.string().trim().email().max(320) })
	.meta({ id: "BrandAdminBody" });

const brandToken = z.object({
	name: z.string().trim().min(1).max(60),
	value: z.string().trim().min(1).max(200),
});

export const brandKitBody = z
	.object({
		colours: z.array(brandToken).max(40),
		fonts: z.array(brandToken).max(20),
	})
	.meta({ id: "BrandKitBody" });
