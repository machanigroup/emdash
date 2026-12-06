---
"@emdash-cms/admin": patch
---

Settings pages use the whole content width instead of a narrow centred column. Where the content area is at least 56rem wide, the Settings overview lists its sections in two columns, and the General and SEO forms place their sections side by side; narrower screens keep one column. `SettingsFrame` now defaults to the full width, and takes `width="readable"` for the previous narrower column.
