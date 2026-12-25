---
"@wazootech/worlds-cloudflare": patch
---

`D1RdfjsStore` has a new method, `readsNarrowly()`. It tells a SPARQL engine whether several small matches cost less than one read of the whole world: `true` when a database that worlds share has the four world indexes, and `false` without them or in a database of its own. It sends no query, and engines that don't know the method work as before.
