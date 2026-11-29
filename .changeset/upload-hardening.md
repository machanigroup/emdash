---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds upload rules per site and checks every upload's contents.

- **Allowed file types per site.** Under Settings > Upload rules, an administrator can replace the built-in list of accepted types with the site's own, as MIME types (`image/png`) or type groups (`video/`). The site's list also bounds the types a field allows for itself. A site without its own list keeps accepting the built-in types.
- **Size limits per type.** Each type or type group can get its own limit. The most specific rule applies, and every limit is capped by the deployment's `maxUploadSize`.
- **Contents are checked against the claimed type.** An upload is refused with `INVALID_TYPE` when its bytes are an executable, are web markup under a non-text type, or carry another format's signature, such as a PNG uploaded as a PDF. Files whose bytes have no recognisable signature are still accepted. Signed uploads are checked when they are confirmed: a mismatch marks the item as failed and deletes the stored object.
- **SVG files are sanitized.** An SVG that a site or field allows is rebuilt from an allow-list of elements and attributes as it is stored. Scripts, `foreignObject`, animation elements, event handlers, `javascript:` links, references to other sites, and doctypes that declare entities are removed. Signed SVG uploads are sanitized when they are confirmed and may be at most 8 MB. SVGs are still served as downloads by the media file route.

The rules are read and changed with `GET` and `PUT /_emdash/api/settings/uploads`, which need `settings:manage`. They live in each site's own database, so on a multi-site deployment each site has its own rules. No migration is needed.
