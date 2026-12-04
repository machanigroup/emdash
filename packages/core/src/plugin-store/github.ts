/**
 * Reads plugin releases from private GitHub repositories for the plugin store.
 *
 * Every call carries the store's read-only token. The token never leaves this
 * module: errors carry a code and a fixed message, never a response body or a
 * header, and asset downloads follow GitHub's redirect to its storage host
 * without it.
 */

const API = "https://api.github.com";
const API_VERSION = "2022-11-28";
const USER_AGENT = "emdash-plugin-store";
const RELEASES_PAGE_SIZE = 100;
/** Larger than any plugin bundle the registry verifier accepts. */
const MAX_DOWNLOAD_BYTES = 16 * 1024 * 1024;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** `owner/name` with GitHub's allowed characters; no path segments beyond those two. */
const REPO_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function isValidRepo(repo: string): boolean {
	return REPO_PATTERN.test(repo) && !repo.endsWith("/.") && !repo.endsWith("/..");
}

export type GitHubErrorCode =
	| "GITHUB_UNAUTHORIZED"
	| "GITHUB_FORBIDDEN"
	| "GITHUB_NOT_FOUND"
	| "GITHUB_RATE_LIMITED"
	| "GITHUB_TOO_LARGE"
	| "GITHUB_UNAVAILABLE";

const ERROR_MESSAGES: Record<GitHubErrorCode, string> = {
	GITHUB_UNAUTHORIZED: "GitHub rejected the token. It may have expired or been revoked.",
	GITHUB_FORBIDDEN: "The token can't read this repository. Give it read access to Contents.",
	GITHUB_NOT_FOUND: "GitHub couldn't find this repository, or the token can't see it.",
	GITHUB_RATE_LIMITED: "GitHub's rate limit was reached. Try again later.",
	GITHUB_TOO_LARGE: "The release file is too large to be a plugin bundle.",
	GITHUB_UNAVAILABLE: "GitHub couldn't be reached.",
};

export class GitHubError extends Error {
	readonly code: GitHubErrorCode;
	constructor(code: GitHubErrorCode) {
		super(ERROR_MESSAGES[code]);
		this.name = "GitHubError";
		this.code = code;
	}
}

export interface GitHubReleaseAsset {
	id: number;
	name: string;
	size: number;
	/** `sha256:<hex>` when GitHub has computed it, otherwise null. */
	digest: string | null;
}

export interface GitHubRelease {
	tagName: string;
	body: string | null;
	draft: boolean;
	prerelease: boolean;
	publishedAt: string | null;
	htmlUrl: string | null;
	assets: GitHubReleaseAsset[];
}

export interface GitHubReleasesClient {
	listReleases(repo: string): Promise<GitHubRelease[]>;
	downloadAsset(repo: string, assetId: number): Promise<Uint8Array>;
	/** A text file from the repository at a ref, or null when there is no such file. */
	readFile(repo: string, path: string, ref: string): Promise<string | null>;
}

function errorFor(response: Response): GitHubError {
	if (response.status === 401) return new GitHubError("GITHUB_UNAUTHORIZED");
	if (response.status === 404) return new GitHubError("GITHUB_NOT_FOUND");
	if (response.status === 429) return new GitHubError("GITHUB_RATE_LIMITED");
	if (response.status === 403) {
		return response.headers.get("x-ratelimit-remaining") === "0"
			? new GitHubError("GITHUB_RATE_LIMITED")
			: new GitHubError("GITHUB_FORBIDDEN");
	}
	return new GitHubError("GITHUB_UNAVAILABLE");
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

function toAsset(value: unknown): GitHubReleaseAsset | null {
	if (!isRecord(value) || typeof value.id !== "number" || typeof value.name !== "string") {
		return null;
	}
	const digest = str(value.digest);
	return {
		id: value.id,
		name: value.name,
		size: typeof value.size === "number" ? value.size : 0,
		digest: digest && digest.startsWith("sha256:") ? digest.toLowerCase() : null,
	};
}

function toRelease(value: unknown): GitHubRelease | null {
	if (!isRecord(value) || typeof value.tag_name !== "string") return null;
	const htmlUrl = str(value.html_url);
	return {
		tagName: value.tag_name,
		body: str(value.body),
		draft: value.draft === true,
		prerelease: value.prerelease === true,
		publishedAt: str(value.published_at),
		htmlUrl: htmlUrl && htmlUrl.startsWith("https://github.com/") ? htmlUrl : null,
		assets: Array.isArray(value.assets)
			? value.assets.map(toAsset).filter((asset) => asset !== null)
			: [],
	};
}

async function readLimited(response: Response): Promise<Uint8Array> {
	const declared = Number(response.headers.get("content-length"));
	if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) {
		await response.body?.cancel();
		throw new GitHubError("GITHUB_TOO_LARGE");
	}
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.byteLength > MAX_DOWNLOAD_BYTES) throw new GitHubError("GITHUB_TOO_LARGE");
	return bytes;
}

function encodePath(path: string): string {
	return path.split("/").map(encodeURIComponent).join("/");
}

export function createGitHubReleasesClient(options: {
	token: string;
	fetch?: FetchLike;
}): GitHubReleasesClient {
	const doFetch: FetchLike = options.fetch ?? ((input, init) => fetch(input, init));
	const headers = (accept: string): Record<string, string> => ({
		Accept: accept,
		Authorization: `Bearer ${options.token}`,
		"User-Agent": USER_AGENT,
		"X-GitHub-Api-Version": API_VERSION,
	});

	async function request(url: string, accept: string, redirect: RequestRedirect = "follow") {
		let response: Response;
		try {
			response = await doFetch(url, { headers: headers(accept), redirect });
		} catch {
			throw new GitHubError("GITHUB_UNAVAILABLE");
		}
		return response;
	}

	function repoUrl(repo: string): string {
		if (!isValidRepo(repo)) throw new GitHubError("GITHUB_NOT_FOUND");
		const slash = repo.indexOf("/");
		const owner = repo.slice(0, slash);
		const name = repo.slice(slash + 1);
		return `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
	}

	return {
		async listReleases(repo) {
			const response = await request(
				`${repoUrl(repo)}/releases?per_page=${RELEASES_PAGE_SIZE}`,
				"application/vnd.github+json",
			);
			if (!response.ok) throw errorFor(response);
			const body: unknown = await response.json();
			if (!Array.isArray(body)) throw new GitHubError("GITHUB_UNAVAILABLE");
			return body.map(toRelease).filter((release) => release !== null);
		},

		async downloadAsset(repo, assetId) {
			const response = await request(
				`${repoUrl(repo)}/releases/assets/${assetId}`,
				"application/octet-stream",
				"manual",
			);
			if (REDIRECT_STATUSES.has(response.status)) {
				const location = response.headers.get("location");
				if (!location || !location.startsWith("https://")) {
					throw new GitHubError("GITHUB_UNAVAILABLE");
				}
				let download: Response;
				try {
					download = await doFetch(location, {
						headers: { Accept: "application/octet-stream", "User-Agent": USER_AGENT },
					});
				} catch {
					throw new GitHubError("GITHUB_UNAVAILABLE");
				}
				if (!download.ok) throw new GitHubError("GITHUB_UNAVAILABLE");
				return readLimited(download);
			}
			if (!response.ok) throw errorFor(response);
			return readLimited(response);
		},

		async readFile(repo, path, ref) {
			const response = await request(
				`${repoUrl(repo)}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
				"application/vnd.github.raw+json",
			);
			if (response.status === 404) return null;
			if (!response.ok) throw errorFor(response);
			return new TextDecoder().decode(await readLimited(response));
		},
	};
}
