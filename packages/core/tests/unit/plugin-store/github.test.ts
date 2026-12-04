import { describe, expect, it } from "vitest";

import {
	createGitHubReleasesClient,
	GitHubError,
	isValidRepo,
} from "../../../src/plugin-store/github.js";
import { latestReleases } from "../../../src/plugin-store/store.js";

const TOKEN = "github_pat_secretTokenValue123";

interface Call {
	url: string;
	headers: Record<string, string>;
	redirect: RequestRedirect | undefined;
}

function fakeFetch(respond: (url: string) => Response) {
	const calls: Call[] = [];
	const fetch = async (input: string, init?: RequestInit) => {
		calls.push({
			url: input,
			headers: { ...(init?.headers as Record<string, string>) },
			redirect: init?.redirect,
		});
		return respond(input);
	};
	return { fetch, calls };
}

describe("GitHub releases client", () => {
	it("lists releases with the token and keeps only what the store reads", async () => {
		const { fetch, calls } = fakeFetch(() =>
			Response.json([
				{
					tag_name: "audit-log@0.3.0",
					body: "Notes",
					draft: false,
					prerelease: false,
					published_at: "2026-12-01T00:00:00Z",
					html_url: "https://github.com/machanigroup/emdash-plugins/releases/tag/audit-log%400.3.0",
					assets: [{ id: 7, name: "audit-log-0.3.0.tar.gz", size: 10, digest: "SHA256:ABC" }],
					author: { login: "someone" },
				},
				{ tag_name: "x", html_url: "javascript:alert(1)", assets: [] },
			]),
		);
		const client = createGitHubReleasesClient({ token: TOKEN, fetch });
		const releases = await client.listReleases("machanigroup/emdash-plugins");
		expect(calls[0]).toMatchObject({
			url: "https://api.github.com/repos/machanigroup/emdash-plugins/releases?per_page=100",
			headers: { Authorization: `Bearer ${TOKEN}` },
		});
		expect(releases[0]).toEqual({
			tagName: "audit-log@0.3.0",
			body: "Notes",
			draft: false,
			prerelease: false,
			publishedAt: "2026-12-01T00:00:00Z",
			htmlUrl: "https://github.com/machanigroup/emdash-plugins/releases/tag/audit-log%400.3.0",
			assets: [{ id: 7, name: "audit-log-0.3.0.tar.gz", size: 10, digest: null }],
		});
		expect(releases[1]?.htmlUrl).toBeNull();
	});

	it("follows the asset redirect without sending the token to the storage host", async () => {
		const { fetch, calls } = fakeFetch((url) =>
			url.startsWith("https://api.github.com/")
				? new Response(null, {
						status: 302,
						headers: { location: "https://release-assets.githubusercontent.com/signed?x=1" },
					})
				: new Response(new Uint8Array([1, 2, 3])),
		);
		const client = createGitHubReleasesClient({ token: TOKEN, fetch });
		const bytes = await client.downloadAsset("machanigroup/emdash-plugins", 7);
		expect([...bytes]).toEqual([1, 2, 3]);
		expect(calls[0]).toMatchObject({
			url: "https://api.github.com/repos/machanigroup/emdash-plugins/releases/assets/7",
			redirect: "manual",
			headers: { Authorization: `Bearer ${TOKEN}`, Accept: "application/octet-stream" },
		});
		expect(calls[1]?.url).toBe("https://release-assets.githubusercontent.com/signed?x=1");
		expect(JSON.stringify(calls[1])).not.toContain(TOKEN);
	});

	it("reports GitHub failures by code, without the token or GitHub's response", async () => {
		for (const [status, code, headers] of [
			[401, "GITHUB_UNAUTHORIZED", {}],
			[403, "GITHUB_FORBIDDEN", {}],
			[403, "GITHUB_RATE_LIMITED", { "x-ratelimit-remaining": "0" }],
			[404, "GITHUB_NOT_FOUND", {}],
			[502, "GITHUB_UNAVAILABLE", {}],
		] as const) {
			const { fetch } = fakeFetch(
				() => new Response(`{"message":"Bad credentials ${TOKEN}"}`, { status, headers }),
			);
			const client = createGitHubReleasesClient({ token: TOKEN, fetch });
			const error = await client.listReleases("machanigroup/emdash-plugins").catch((e) => e);
			expect(error).toBeInstanceOf(GitHubError);
			expect(error.code).toBe(code);
			expect(String(error.message)).not.toContain(TOKEN);
		}
	});

	it("never sends the token outside a valid owner/name repository path", async () => {
		const { fetch, calls } = fakeFetch(() => Response.json([]));
		const client = createGitHubReleasesClient({ token: TOKEN, fetch });
		for (const repo of ["../../user", "owner/name/extra", "https://evil.example/x", "owner/.."]) {
			await expect(client.listReleases(repo)).rejects.toBeInstanceOf(GitHubError);
		}
		expect(calls).toEqual([]);
		expect(isValidRepo("machanigroup/emdash-plugins")).toBe(true);
	});

	it("reads a file at a tag, and null when it doesn't exist", async () => {
		const { fetch, calls } = fakeFetch((url) =>
			url.includes("missing") ? new Response("", { status: 404 }) : new Response('{"slug":"x"}'),
		);
		const client = createGitHubReleasesClient({ token: TOKEN, fetch });
		expect(
			await client.readFile(
				"machanigroup/emdash-plugins",
				"plugins/x/emdash-plugin.jsonc",
				"x@1.0.0",
			),
		).toBe('{"slug":"x"}');
		expect(calls[0]?.url).toBe(
			"https://api.github.com/repos/machanigroup/emdash-plugins/contents/plugins/x/emdash-plugin.jsonc?ref=x%401.0.0",
		);
		expect(
			await client.readFile("machanigroup/emdash-plugins", "missing.jsonc", "x@1.0.0"),
		).toBeNull();
	});
});

describe("latestReleases", () => {
	const release = (tagName: string, extra: Record<string, boolean> = {}) => ({
		tagName,
		body: null,
		draft: false,
		prerelease: false,
		publishedAt: null,
		htmlUrl: null,
		assets: [],
		...extra,
	});

	it("takes the highest published version of each plugin", () => {
		const latest = latestReleases([
			release("audit-log@0.10.0"),
			release("audit-log@0.9.0"),
			release("audit-log@1.0.0", { draft: true }),
			release("audit-log@0.11.0", { prerelease: true }),
			release("webhook-notifier@0.3.0"),
			release("v1.0.0"),
		]);
		expect(latest.map(({ slug, version }) => [slug, version])).toEqual([
			["audit-log", "0.10.0"],
			["webhook-notifier", "0.3.0"],
		]);
	});
});
