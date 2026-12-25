---
"@wazootech/tools": patch
---

`WorldsEntityStore` writes only the terms of <https://schema.wazoo.dev/> and `https://schema.org/`. Classes such as `http://schema.org/Person` are returned with `https`. The new method `convertTerms` rewrites the entities that a world holds in older terms. Update every app that shares a world first: versions up to 0.16.12 don't see entities in the new terms and would create them again.
