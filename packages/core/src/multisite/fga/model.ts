/**
 * The resource access model, the same as `model.fga` (OpenFGA DSL, schema
 * 1.1), as data the evaluator reads. Keep the two in step: the model tests
 * check that they match.
 */

export const OBJECT_TYPES = [
	"user",
	"team",
	"organization",
	"site",
	"collection",
	"folder",
	"entry",
	"media_folder",
] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

/** One way a relation is granted: by a stored tuple, by another relation on the same object, or by a relation on a related object. */
export type RelationRewrite =
	| { kind: "direct"; types: readonly string[] }
	| { kind: "computed"; relation: string }
	| { kind: "from"; tupleset: string; relation: string };

export type FgaModel = Record<ObjectType, Readonly<Record<string, readonly RelationRewrite[]>>>;

const direct = (...types: string[]): RelationRewrite => ({ kind: "direct", types });
const computed = (relation: string): RelationRewrite => ({ kind: "computed", relation });
const from = (relation: string, tupleset: string): RelationRewrite => ({
	kind: "from",
	tupleset,
	relation,
});

const PRINCIPALS = ["user", "team#member"];

export const FGA_MODEL: FgaModel = {
	user: {},
	team: {
		member: [direct("user")],
	},
	organization: {
		admin: [direct(...PRINCIPALS)],
		member: [direct(...PRINCIPALS), computed("admin")],
	},
	site: {
		organization: [direct("organization")],
		admin: [direct(...PRINCIPALS), from("admin", "organization")],
		editor: [direct(...PRINCIPALS), computed("admin")],
		approver: [direct(...PRINCIPALS), computed("admin")],
		viewer: [direct(...PRINCIPALS), computed("editor"), from("member", "organization")],
	},
	collection: {
		site: [direct("site")],
		editor: [direct(...PRINCIPALS), from("editor", "site")],
		creator: [direct(...PRINCIPALS), computed("editor")],
		publisher: [direct(...PRINCIPALS), from("admin", "site")],
		deleter: [direct(...PRINCIPALS), computed("publisher")],
		approver: [direct(...PRINCIPALS), from("approver", "site")],
		viewer: [direct(...PRINCIPALS), computed("editor"), from("viewer", "site")],
	},
	folder: {
		parent: [direct("collection", "folder")],
		editor: [direct(...PRINCIPALS), from("editor", "parent")],
		publisher: [direct(...PRINCIPALS), from("publisher", "parent")],
		deleter: [direct(...PRINCIPALS), computed("publisher"), from("deleter", "parent")],
		approver: [direct(...PRINCIPALS), from("approver", "parent")],
		viewer: [direct(...PRINCIPALS), computed("editor"), from("viewer", "parent")],
	},
	entry: {
		parent: [direct("collection", "folder")],
		owner: [direct("user")],
		editor: [direct(...PRINCIPALS), computed("owner"), from("editor", "parent")],
		publisher: [direct(...PRINCIPALS), from("publisher", "parent")],
		deleter: [direct(...PRINCIPALS), computed("publisher"), from("deleter", "parent")],
		approver: [direct(...PRINCIPALS), from("approver", "parent")],
		viewer: [direct(...PRINCIPALS), computed("editor"), from("viewer", "parent")],
	},
	media_folder: {
		site: [direct("site")],
		uploader: [direct(...PRINCIPALS), from("editor", "site")],
		viewer: [direct(...PRINCIPALS), computed("uploader"), from("viewer", "site")],
	},
};

/** An object such as `collection:01SITE/posts`. */
export interface FgaObject {
	type: ObjectType;
	id: string;
}

/** Who a tuple is about: an object, or a userset such as `team:01TEAM#member`. */
export interface FgaSubject {
	type: ObjectType;
	id: string;
	relation?: string;
}

export interface FgaTuple {
	object: FgaObject;
	relation: string;
	subject: FgaSubject;
}

/**
 * How many `/`-separated parts each type's id has. Ids inside a site start
 * with the site id, so the site an object belongs to never needs a lookup:
 * `collection:{site}/{slug}`, `folder:{site}/{folder}`,
 * `entry:{site}/{collection}/{entry}` and `media_folder:{site}/{folder}`.
 */
const ID_PARTS: Record<ObjectType, number> = {
	user: 1,
	team: 1,
	organization: 1,
	site: 1,
	collection: 2,
	folder: 2,
	entry: 3,
	media_folder: 2,
};

const SITE_SCOPED: ReadonlySet<ObjectType> = new Set([
	"site",
	"collection",
	"folder",
	"entry",
	"media_folder",
]);

const ID_PART = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;
const RELATION_NAME = /^[a-z][a-z_]{0,31}$/;

export function isObjectType(value: string): value is ObjectType {
	return (OBJECT_TYPES as readonly string[]).includes(value);
}

/** Whether `id` is a well-formed id for objects of `type`. */
export function isObjectId(type: ObjectType, id: string): boolean {
	const parts = id.split("/");
	return parts.length === ID_PARTS[type] && parts.every((part) => ID_PART.test(part));
}

/** Parses `type:id`, or returns null when it isn't a well-formed object. */
export function parseObject(value: string): FgaObject | null {
	const colon = value.indexOf(":");
	if (colon <= 0) return null;
	const type = value.slice(0, colon);
	const id = value.slice(colon + 1);
	if (!isObjectType(type) || !isObjectId(type, id)) return null;
	return { type, id };
}

/** Parses `type:id` or `type:id#relation`, or returns null. */
export function parseSubject(value: string): FgaSubject | null {
	const hash = value.indexOf("#");
	const object = parseObject(hash === -1 ? value : value.slice(0, hash));
	if (!object) return null;
	if (hash === -1) return object;
	const relation = value.slice(hash + 1);
	if (!RELATION_NAME.test(relation)) return null;
	return { ...object, relation };
}

export function formatObject(object: FgaObject): string {
	return `${object.type}:${object.id}`;
}

export function formatSubject(subject: FgaSubject): string {
	return subject.relation
		? `${subject.type}:${subject.id}#${subject.relation}`
		: `${subject.type}:${subject.id}`;
}

/** The site an object belongs to, or null for users, teams and organizations. */
export function siteOf(object: FgaObject): string | null {
	if (!SITE_SCOPED.has(object.type)) return null;
	return object.id.split("/")[0] ?? null;
}

export function relationsOf(type: ObjectType): string[] {
	return Object.keys(FGA_MODEL[type]);
}

/**
 * How a relation on objects of `type` is granted, or undefined when the model
 * doesn't define it. Only the model's own keys count, so names such as
 * `constructor` or `__proto__` are never read off the prototype.
 */
export function rewritesOf(
	type: ObjectType,
	relation: string,
): readonly RelationRewrite[] | undefined {
	const relations = FGA_MODEL[type];
	if (!relations || !Object.hasOwn(relations, relation)) return undefined;
	return relations[relation];
}

/** Whether the model defines `relation` on objects of `type`. */
export function hasRelation(type: ObjectType, relation: string): boolean {
	return rewritesOf(type, relation) !== undefined;
}

/** Every relation name the model defines on any type. */
export const RELATION_NAMES: ReadonlySet<string> = new Set(
	OBJECT_TYPES.flatMap((type) => relationsOf(type)),
);

/**
 * Relations that follow from where an object is, and are never stored: a
 * site's organization, a collection's or media folder's site, and an entry's
 * collection. The evaluator derives them.
 */
export function isStructuralRelation(type: ObjectType, relation: string): boolean {
	return (
		(type === "site" && relation === "organization") ||
		(type === "collection" && relation === "site") ||
		(type === "media_folder" && relation === "site")
	);
}

/** The collection an entry is in, from its id. */
export function collectionOfEntry(entry: FgaObject): FgaObject {
	const [site, collection] = entry.id.split("/");
	return { type: "collection", id: `${site}/${collection}` };
}

function subjectTypeKey(subject: FgaSubject): string {
	return subject.relation ? `${subject.type}#${subject.relation}` : subject.type;
}

/** Whether the model lets `relation` on objects of `type` be stored for this kind of subject. */
export function allowsDirect(type: ObjectType, relation: string, subject: FgaSubject): boolean {
	const rewrites = rewritesOf(type, relation);
	if (!rewrites) return false;
	const key = subjectTypeKey(subject);
	return rewrites.some((rewrite) => rewrite.kind === "direct" && rewrite.types.includes(key));
}

/** Why a tuple can't be stored, or null when it can. */
export function tupleProblem(tuple: FgaTuple): string | null {
	const { object, relation, subject } = tuple;
	if (!isObjectType(object.type) || !isObjectId(object.type, object.id)) return "Unknown object";
	if (!isObjectType(subject.type) || !isObjectId(subject.type, subject.id))
		return "Unknown subject";
	if (!hasRelation(object.type, relation)) return `${object.type} has no relation ${relation}`;
	if (subject.relation !== undefined && !hasRelation(subject.type, subject.relation)) {
		return `${subject.type} has no relation ${subject.relation}`;
	}
	if (object.type === "team") return "Team members are managed on the team";
	if (isStructuralRelation(object.type, relation))
		return "This relation follows from where the object is";
	if (!allowsDirect(object.type, relation, subject)) {
		return `${formatSubject(subject)} can't hold ${relation} on ${object.type}`;
	}
	if (relation === "parent") {
		if (object.type === "entry" && subject.type === "collection") {
			return "An entry's collection follows from its id";
		}
		if (siteOf(subject) !== siteOf(object)) return "A parent must be in the same site";
		if (subject.type === "folder" && subject.id === object.id && object.type === "folder") {
			return "A folder can't be its own parent";
		}
	}
	return null;
}
