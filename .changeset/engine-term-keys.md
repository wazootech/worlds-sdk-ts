---
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-postgres": patch
"@wazootech/worlds-indexeddb": patch
---

The sqlite, postgres and indexeddb stores now key quads with the engine's `termKey`, which escapes `\` and `|`, so a term holding those characters (or U+0000, in indexeddb) can no longer get the wrong key or share one with another term. Opening an older database re-keys the affected rows once, in one transaction, and leaves the rest as they are.
