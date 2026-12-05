---
"emdash": minor
---

Adds the storage for resource-based access on multi-site deployments: relationship tuples in the style of OpenFGA, such as "this person is an editor of this collection". New control-plane migration `010_fga_tuples` adds the `_emdash_fga_tuples` table. Nothing reads the tuples yet, and site databases are not changed.
