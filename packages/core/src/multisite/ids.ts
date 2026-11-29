/**
 * Request-context site id of the control plane when it serves the shared
 * admin host. Site ids are ULIDs, so this can't collide with one.
 */
export const CONTROL_PLANE_SITE_ID = "control-plane";

/** Cookie that remembers which site the shared admin is managing. */
export const ADMIN_SITE_COOKIE = "emdash-site";
