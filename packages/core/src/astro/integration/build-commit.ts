const COMMIT_SHA = /^[0-9a-f]{7,40}$/i;

/**
 * The commit a site's build reports in the admin (its About line and the sign-in
 * screens): `EMDASH_BUILD_COMMIT`, else the commit Cloudflare Workers Builds is
 * building (`WORKERS_CI_COMMIT_SHA`), else the commit EmDash itself was built
 * from. Only a hexadecimal commit hash is accepted, shortened to 8 characters,
 * so nothing else from the environment reaches the page.
 */
export function buildCommit(env: Record<string, string | undefined>, emdashCommit: string): string {
	for (const name of ["EMDASH_BUILD_COMMIT", "WORKERS_CI_COMMIT_SHA"]) {
		const value = env[name]?.trim();
		if (value && COMMIT_SHA.test(value)) return value.slice(0, 8).toLowerCase();
	}
	return emdashCommit;
}
