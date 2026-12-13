import node from "@astrojs/node";
import react from "@astrojs/react";
import { apiTestPlugin } from "@emdash-cms/plugin-api-test";
import { embedsPlugin } from "@emdash-cms/plugin-embeds";
import { defineConfig } from "astro/config";
import emdash from "emdash/astro";
import { sqlite } from "emdash/db";

export default defineConfig({
	output: "server",
	adapter: node({
		mode: "standalone",
	}),
	integrations: [
		react(),
		emdash({
			// SQLite database for demo
			database: sqlite({ url: "file:./data.db" }),

			// Register plugins - order matters for hook execution!
			plugins: [
				// 1. Embeds plugin for YouTube, Vimeo, Twitter, etc.
				embedsPlugin(),

				// 2. API Test plugin - exercises all v2 APIs
				apiTestPlugin(),
			],
		}),
	],
});
