---
"emdash": minor
"@emdash-cms/admin": minor
"@emdash-cms/cloudflare": minor
---

Adds sitemap control, `llms.txt`, and a robots.txt option for AI search crawlers.

- **Include in sitemap**: a switch in the entry's SEO panel, separate from **Hide from search engines**. An entry with it off stays indexable but is left out of `/sitemap.xml` and the generated `llms.txt`. It is stored as `noSitemap` with the other SEO values: in the content API and MCP `seo` input and output, on `entry.data.seo`, and in site transfers. A migration adds the column; existing entries stay listed.
- `getSeoMeta()` returns `sitemap`, `false` when the entry is hidden from search engines or left out of the sitemap. `getEmDashCollection(type, { seo: true })` adds each entry's SEO panel values as `data.seo` in the same query, so a site's own sitemap, RSS feed or `llms.txt` can filter its entries without reading each one again.
- `/llms.txt` and `/llms-full.txt`: a summary of the site for AI tools (llmstxt.org), listing the sitemap's entries by collection, and the same followed by each entry's text. **Settings > SEO > llms.txt** replaces the generated summary. A `src/pages/llms.txt` or `llms-full.txt` route in the project replaces EmDash's.
- **Settings > SEO > Disallow AI search and assistants** adds robots.txt rules for the crawlers behind AI search and assistants (`OAI-SearchBot`, `ChatGPT-User`, `Claude-SearchBot`, `Claude-User`, `PerplexityBot`, `Perplexity-User`, `DuckAssistBot`, `MistralAI-User`), with `ai-input=no` in the `Content-Signal` line. With only **Disallow AI training** on, robots.txt is unchanged.
- `buildRobotsTxt()` is exported from `emdash` and `emdash/seo`, so a site with its own robots.txt route can keep the settings' custom content and AI crawler rules.
