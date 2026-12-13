/**
 * A test stand-in for the audit log plugin (now in machanigroup/emdash-plugins).
 * It records publishing and version restores in the `audit-log` plugin's
 * `entries` collection, in the shape the cross-site history reads.
 */

import type { PluginContext, SandboxedPlugin } from "../../src/plugin-types.js";
import { adaptSandboxEntry } from "../../src/plugins/adapt-sandbox-entry.js";
import type { ResolvedPlugin } from "../../src/plugins/types.js";

async function record(
	action: string,
	event: { content: Record<string, unknown>; collection: string; actor?: { id: string } },
	ctx: PluginContext,
	extra: Record<string, unknown> = {},
): Promise<void> {
	const contentId = typeof event.content.id === "string" ? event.content.id : null;
	if (!contentId) return;
	const liveRevisionId =
		action === "publish" && typeof event.content.liveRevisionId === "string"
			? event.content.liveRevisionId
			: undefined;
	await ctx.storage.entries!.put(`${Date.now()}-${contentId}-${action}-${Math.random()}`, {
		timestamp: new Date().toISOString(),
		action,
		collection: event.collection,
		resourceId: contentId,
		resourceType: "content",
		...(event.actor ? { userId: event.actor.id } : {}),
		metadata: { ...(liveRevisionId ? { revisionId: liveRevisionId } : {}), ...extra },
	});
}

const auditRecorder = {
	hooks: {
		"content:afterPublish": {
			handler: async (event, ctx) => record("publish", event, ctx),
		},
		"content:afterRevisionRestore": {
			handler: async (event, ctx) =>
				record(event.rollback ? "rollback" : "restore_version", event, ctx, {
					revisionId: event.revision.id,
					...(event.rollback
						? {
								replacedRevisionId: event.rollback.replacedRevisionId,
								published: event.rollback.publish,
							}
						: {}),
				}),
		},
	},
} satisfies SandboxedPlugin;

export function loadAuditRecorder(): ResolvedPlugin {
	return adaptSandboxEntry(auditRecorder, {
		id: "audit-log",
		version: "0.0.0-test",
		entrypoint: "audit-recorder",
		format: "standard",
		capabilities: ["content:read", "content:revisions:read"],
		allowedHosts: [],
		storage: { entries: { indexes: ["timestamp", "action", "resourceType", "collection"] } },
	});
}
