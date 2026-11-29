import type { Kysely } from "kysely";

import type { Database } from "../../database/types.js";
import {
	loadUploadPolicy,
	saveUploadPolicy,
	type UploadPolicy,
} from "../../media/upload-policy.js";
import type { ApiResult } from "../types.js";
import { GLOBAL_UPLOAD_ALLOWLIST } from "./media-allowlist.js";

export interface UploadPolicyResponse {
	policy: UploadPolicy;
	/** Types accepted when the site has no list of its own. */
	defaultAllowedTypes: string[];
	/** The deployment-wide upload size limit in bytes, which every limit is capped by. */
	maxUploadSize: number;
}

function respond(policy: UploadPolicy, maxUploadSize: number): UploadPolicyResponse {
	return { policy, defaultAllowedTypes: [...GLOBAL_UPLOAD_ALLOWLIST], maxUploadSize };
}

export async function handleUploadPolicyGet(
	db: Kysely<Database>,
	maxUploadSize: number,
): Promise<ApiResult<UploadPolicyResponse>> {
	try {
		return { success: true, data: respond(await loadUploadPolicy(db), maxUploadSize) };
	} catch {
		return {
			success: false,
			error: { code: "UPLOAD_POLICY_READ_ERROR", message: "Failed to read upload rules" },
		};
	}
}

export async function handleUploadPolicyUpdate(
	db: Kysely<Database>,
	maxUploadSize: number,
	policy: UploadPolicy,
): Promise<ApiResult<UploadPolicyResponse>> {
	try {
		return { success: true, data: respond(await saveUploadPolicy(db, policy), maxUploadSize) };
	} catch {
		return {
			success: false,
			error: { code: "UPLOAD_POLICY_UPDATE_ERROR", message: "Failed to save upload rules" },
		};
	}
}
