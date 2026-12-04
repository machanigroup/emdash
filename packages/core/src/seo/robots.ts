/**
 * robots.txt
 *
 * Builds the robots.txt EmDash serves from the site's SEO settings. Exported
 * so a site with its own `robots.txt` route can keep the settings' custom
 * content and AI crawler rules.
 */

import type { SeoSettings } from "../settings/types.js";

/** AI training crawlers and opt-out tokens, as listed in Cloudflare's managed robots.txt. */
export const AI_TRAINING_CRAWLERS: readonly string[] = [
	"Amazonbot",
	"Applebot-Extended",
	"Bytespider",
	"CCBot",
	"ClaudeBot",
	"Google-Extended",
	"GPTBot",
	"meta-externalagent",
];

/**
 * Crawlers that fetch pages for AI search results and for assistants
 * answering a person's request, as opposed to training.
 */
export const AI_SEARCH_CRAWLERS: readonly string[] = [
	"ChatGPT-User",
	"Claude-SearchBot",
	"Claude-User",
	"DuckAssistBot",
	"MistralAI-User",
	"OAI-SearchBot",
	"Perplexity-User",
	"PerplexityBot",
];

export interface RobotsTxtOptions {
	/** The site's SEO settings: `robotsTxt`, `disallowAiTraining` and `disallowAiSearch` apply. */
	seo?: Pick<SeoSettings, "robotsTxt" | "disallowAiTraining" | "disallowAiSearch"> | null;
	/** Absolute URL of the sitemap index. */
	sitemapUrl: string;
	/**
	 * Paths the default robots.txt disallows for every crawler. Ignored when
	 * the settings hold custom content.
	 * @default ["/_emdash/"]
	 */
	disallow?: readonly string[];
}

/**
 * The AI crawler block, or null when neither option is on. `Content-Signal`
 * is not a rule, so the empty `Disallow:` is what closes the `*` group;
 * without a rule, crawlers merge it with the next group and apply
 * `Disallow: /` to everyone.
 */
export function buildAiCrawlerRules(
	seo: Pick<SeoSettings, "disallowAiTraining" | "disallowAiSearch"> | null | undefined,
): string | null {
	const training = seo?.disallowAiTraining === true;
	const search = seo?.disallowAiSearch === true;
	if (!training && !search) return null;
	const heading =
		training && search
			? "# Disallow AI training, AI search and AI assistants"
			: training
				? "# Disallow AI training"
				: "# Disallow AI search and AI assistants";
	const signals = ["search=yes", search && "ai-input=no", training && "ai-train=no"].filter(
		Boolean,
	);
	const crawlers = [
		...(training ? AI_TRAINING_CRAWLERS : []),
		...(search ? AI_SEARCH_CRAWLERS : []),
	];
	return [
		heading,
		"User-agent: *",
		`Content-Signal: ${signals.join(", ")}`,
		"Disallow:",
		...crawlers.flatMap((agent) => ["", `User-agent: ${agent}`, "Disallow: /"]),
	].join("\n");
}

/**
 * The robots.txt for a site: the settings' custom content, or a default that
 * allows everything except `disallow`, followed by any AI crawler rules and
 * a `Sitemap:` line when the content has none.
 */
export function buildRobotsTxt(options: RobotsTxtOptions): string {
	const { seo, sitemapUrl } = options;
	const aiRules = buildAiCrawlerRules(seo);

	if (seo?.robotsTxt) {
		let content = seo.robotsTxt;
		if (aiRules) {
			content = `${content.trimEnd()}\n\n${aiRules}\n`;
		}
		if (!content.toLowerCase().includes("sitemap:")) {
			content = `${content.trimEnd()}\n\nSitemap: ${sitemapUrl}\n`;
		}
		return content;
	}

	const disallow = options.disallow ?? ["/_emdash/"];
	return [
		"User-agent: *",
		"Allow: /",
		"",
		...(disallow.length > 0
			? ["# Disallow admin and API routes", ...disallow.map((path) => `Disallow: ${path}`), ""]
			: []),
		...(aiRules ? [aiRules, ""] : []),
		`Sitemap: ${sitemapUrl}`,
		"",
	].join("\n");
}
