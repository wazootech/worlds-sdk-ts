---
"@wazootech/tools": patch
---

`WorldsEntityStore` also reads, updates and deletes entities stored in the terms of <https://schema.wazoo.dev/>, and still writes the older ones. `https://schema.org/Person` and `http://schema.org/Person` count as the same class when an entity is matched. Reading one entity no longer reads the whole world.
