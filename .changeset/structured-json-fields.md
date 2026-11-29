---
"emdash": minor
"@emdash-cms/admin": minor
---

A `json` field can now declare its structure in `validation.shape`, and the admin edits it as a form instead of raw JSON. A shape is built from `object` (with `fields`, each with a `key`), `list` (with `items`, `minItems`, `maxItems`), `text` (`multiline`, `minLength`, `maxLength`), `richText`, `image` (`format: "media"` or `"url"`), `link`, `number` (`integer`, `min`, `max`) and `boolean`. Any member can set `label`, `description` and `required`.

```json
{
	"slug": "content",
	"type": "json",
	"label": "Page content",
	"validation": {
		"shape": {
			"type": "object",
			"fields": [
				{ "key": "headline", "type": "text", "required": true },
				{ "key": "hero", "type": "image" },
				{
					"key": "faqs",
					"type": "list",
					"items": {
						"type": "object",
						"fields": [
							{ "key": "question", "type": "text" },
							{ "key": "answer", "type": "richText" }
						]
					}
				}
			]
		}
	}
}
```

Content writes through the REST API and MCP are checked against the shape, and errors name the path inside the value (for example `content.faqs.0.question`). Keys the shape does not declare are kept, declared keys may be missing unless `required`, and `richText`, `image` and `link` also accept the plain strings older data often holds, so adding a shape to an existing field needs no data migration. A value of the wrong kind for its part of the shape is shown as JSON rather than dropped, and "Edit as JSON" switches the whole field back to the raw editor. Shapes are checked when a field is created or updated and when a seed is validated, and `emdash types` generates a typed interface from them. JSON fields without a shape behave as before.
