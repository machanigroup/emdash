---
"@emdash-cms/cloudflare": minor
---

Adds a `keyPrefix` option to the `r2()` storage adapter so several sites can share one R2 bucket, each in its own folder. With `keyPrefix: "my-site/"`, an upload with the key `photo.jpg` is stored as `my-site/photo.jpg`, and listing and deleting stay inside that folder. Media library keys and URLs built from `publicUrl` don't include the prefix, so set `publicUrl` to the folder:

```ts
storage: r2({
	binding: "MEDIA",
	keyPrefix: "my-site/",
	publicUrl: "https://media.example.com/my-site",
});
```

`multiSite.storages` entries accept the same option. With a prefix, keys with `.` or `..` segments, a leading `/` or a `\` are refused with `INVALID_KEY`. Storage without `keyPrefix` behaves as before. Setting a prefix on a bucket that already has objects at the root doesn't move them; copy them into the folder before switching.
