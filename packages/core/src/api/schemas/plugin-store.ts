import { z } from "zod";

export const pluginStoreTokenBody = z.object({ token: z.string().min(1).max(512) });

export const pluginStoreRepoBody = z.object({ repo: z.string().min(3).max(140) });

export const pluginStoreApprovalBody = z.object({ approved: z.boolean() });

export const pluginStoreCheckBody = z.object({ siteId: z.string().min(1).optional() });
