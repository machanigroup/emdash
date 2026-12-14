import { z } from "zod";

import { RELATION_NAMES } from "../../multisite/fga/model.js";

const slug = z
	.string()
	.trim()
	.regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, "Use lowercase letters, numbers, and hyphens");
const name = z.string().trim().min(1).max(200);
const role = z.union([z.literal(10), z.literal(20), z.literal(30), z.literal(40), z.literal(50)]);
const hostname = z.string().trim().min(1).max(253);

export const orgCreateBody = z.object({ slug, name });

export const orgUpdateBody = z.object({ name });

export const siteCreateBody = z.object({
	slug,
	name,
	databaseRef: z.string().min(1),
	storageRef: z.string().min(1).nullable().optional(),
	hostnames: z.array(hostname).max(20).default([]),
});

export const siteUpdateBody = z
	.object({
		name: name.optional(),
		status: z.enum(["active", "disabled"]).optional(),
		hostnames: z.array(hostname).max(20).optional(),
		locales: z.array(z.string().trim().min(1).max(35)).min(1).max(100).nullable().optional(),
	})
	.refine((body) => Object.keys(body).length > 0, "Nothing to update");

export const siteLogoBody = z.object({ mediaId: z.string().min(1).max(100).nullable() });

const teamId = z.string().min(1).max(100);

export const orgMemberAddBody = z.object({
	email: z.email(),
	role,
	teamIds: z.array(teamId).max(50).optional(),
});

export const teamCreateBody = z.object({ name, slug });

export const teamUpdateBody = z
	.object({ name: name.optional(), slug: slug.optional() })
	.refine((body) => body.name !== undefined || body.slug !== undefined, "Nothing to update");

export const orgMemberUpdateBody = z.object({ role });

const collectionKey = z
	.string()
	.trim()
	.regex(/^(\*|[a-z][a-z0-9_]{0,62})$/, "Use a collection slug, or * for every collection");

export const customRoleBody = z.object({
	name,
	slug,
	description: z.string().trim().max(500).nullable().optional(),
	grants: z
		.array(
			z.object({
				collection: collectionKey,
				actions: z.array(z.enum(["view", "create", "edit", "publish", "delete", "approve"])).max(6),
			}),
		)
		.max(200),
	media: z.enum(["none", "upload", "manage"]),
	settings: z.enum(["none", "view"]),
});

const assignmentTargetId = z.string().min(1).max(100);

export const customRoleAssignBody = z
	.object({
		siteId: assignmentTargetId.nullable(),
		userId: assignmentTargetId.optional(),
		teamId: assignmentTargetId.optional(),
	})
	.refine(
		(body) => (body.userId === undefined) !== (body.teamId === undefined),
		"Give the role to one person or one team",
	);

const fgaRef = z.string().min(3).max(400);
/** A relation the access model defines on some type; the handler checks it against the object's type. */
const fgaRelation = z
	.string()
	.regex(/^[a-z][a-z_]{0,31}$/, "Unknown relation")
	.refine((relation) => RELATION_NAMES.has(relation), "Unknown relation");

/** A grant on a resource: `subject` gets `relation` on `object`, such as `user:{id}` editor on `collection:{siteId}/posts`. */
export const accessTupleBody = z.object({
	object: fgaRef,
	relation: fgaRelation,
	subject: fgaRef,
});

export const accessListQuery = z.object({
	siteId: z.string().min(1).max(200).optional(),
	object: fgaRef.optional(),
	cursor: z.string().max(20).optional(),
	limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const accessCheckQuery = z.object({
	userId: z.string().min(1).max(200),
	relation: fgaRelation,
	object: fgaRef,
});

export const inviteEmailPreviewQuery = z.object({
	role: z.coerce.number().pipe(role),
	email: z.email().optional(),
});

export const inviteEmailTestBody = z.object({ role });

/** A site role: a role level, or 0 for no access to the site. */
export const siteRoleBody = z.object({ role: z.union([role, z.literal(0)]) });

const invitationRoleKey = z.enum([
	"viewer",
	"contributor",
	"author",
	"editor",
	"site_admin",
	"company_admin",
]);

export const invitationBody = z.object({
	orgId: z.string().min(1).max(100),
	role: invitationRoleKey,
	sites: z
		.array(
			z.object({
				siteId: z.string().min(1).max(100),
				role: z.union([invitationRoleKey, z.literal("no_access")]).nullable(),
			}),
		)
		.max(50)
		.optional(),
	grants: z
		.array(
			z.object({
				object: z.string().min(1).max(300),
				relation: z.string().refine((relation) => RELATION_NAMES.has(relation), "Unknown relation"),
			}),
		)
		.max(50)
		.optional(),
	grantsMode: z.enum(["merge", "replace"]).default("merge"),
	teamIds: z.array(teamId).max(50).optional(),
	notify: z.enum(["on_change", "always", "never"]).default("on_change"),
	source: z
		.object({ app: z.literal("console"), workspaceUserId: z.string().min(1).max(200).optional() })
		.optional(),
});

export const invitationListQuery = z.object({
	state: z.enum(["pending", "member", "expired", "all"]).default("pending"),
	orgId: z.string().min(1).max(100).optional(),
	q: z.string().trim().max(200).optional(),
	cursor: z.string().max(500).optional(),
	limit: z.coerce.number().int().min(1).max(100).default(50),
});

const auditBound = z.iso
	.datetime({ offset: true, message: "must be an ISO 8601 datetime" })
	.transform((value) => new Date(value).toISOString());
const auditFilter = z.string().trim().min(1).max(200).optional();

export const crossSiteAuditQuery = z
	.object({
		orgId: auditFilter,
		siteId: auditFilter,
		userId: auditFilter,
		collection: auditFilter,
		action: auditFilter,
		from: auditBound.optional(),
		to: auditBound.optional(),
		cursor: z.string().max(2048).optional(),
		limit: z.coerce.number().int().min(1).max(500).optional().default(100),
		format: z.enum(["json", "csv"]).optional().default("json"),
	})
	.refine((query) => !query.from || !query.to || query.from < query.to, {
		message: "to must be after from",
		path: ["to"],
	});

export const peopleListQuery = z.object({
	cursor: z.string().max(2048).optional(),
	limit: z.coerce.number().int().min(1).max(100).optional(),
	search: z.string().trim().max(200).optional(),
});

/** Without any of these, the organizations list returns every organization, as before. */
export const orgListQuery = z.object({
	cursor: z.string().max(2048).optional(),
	limit: z.coerce.number().int().min(1).max(100).optional(),
	search: z.string().trim().max(200).optional(),
});
