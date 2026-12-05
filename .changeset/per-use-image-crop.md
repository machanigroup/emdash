---
"emdash": minor
"@emdash-cms/admin": minor
---

Image fields can now be cropped for one use without changing the media item or making a copy. **Crop** on an image field opens a dialog with a crop frame, the site's crop shapes, a focus point, and a live preview of each shape. The crop is saved on the field's value as `crop` (`{ top, left, bottom, right }`, the fraction trimmed from each edge); the focus point stays in `focalX` and `focalY`, so existing content renders unchanged.

The `Image` component shows only the cropped part of a value with a crop, wrapping it in a `span.emdash-image-crop` that takes the `class` you pass. `cloudflareImageUrl()` from `emdash` builds a Cloudflare image resizing URL that applies the crop and focus point with `format=auto`, for templates that crop on the image server.

Admins manage crop shapes under **Settings > Crop shapes**, and an image field can limit its crop dialog to some of them (`options.cropPresets`). New site migration `109_image_crop_presets` adds the `_emdash_image_crop_presets` table, starting with Landscape (16:9), Square (1:1) and Portrait (4:5).
