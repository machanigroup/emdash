---
"emdash": minor
"@emdash-cms/admin": minor
---

Adds three media and preview improvements.

**Preview on the site's own hostname.** In multi-site mode, `POST /_emdash/api/content/{collection}/{id}/preview-url` now returns an absolute URL on the site's primary hostname, so Preview from the editor and the calendar opens the entry on the site that renders it, with a fresh signed token. Single-site deployments still get a root-relative URL. A collection URL pattern that ends in `/`, such as `/blog/{slug}/`, now keeps its trailing slash in preview links. Each site sets its URL patterns in its own content type settings.

**Alt text on images.** Media items have a new `decorative` flag, added by migration `099_media_alt_decorative` with existing media unmarked. Marking an image decorative clears its alt text, and giving it alt text removes the mark. After an image uploads in the Media library, the upload dialog asks for its alt text, or for it to be marked decorative, before the dialog closes. The library shows a "No alt text" badge on images that have neither, and the type filter has an "Images missing alt text" option. `GET /_emdash/api/media` accepts `missingAlt=1`, and `PUT /_emdash/api/media/{id}` accepts `decorative`. Site transfer packages don't carry the flag yet, so imported images arrive unmarked.

**Focal points.** The media details panel shows whether an image has a focal point and opens the focal-point picker from there. When an image value is saved without a focal point and the save looks the image up in the library, the value takes the library's focal point. `focalPointToObjectPosition(focalX, focalY)` is now exported from `emdash`, so a site can set `object-position` from an image field value.
