---
"@wazootech/worlds-sqlite": patch
---

SQLite can record provenance and keep history: pass `provenance: { enabled: true }` to `createSqliteWorldsSdk`, and `provenance`, `startHistory`, `stateAt` and `erase` work as they do on D1, libSQL and in memory. The quads table gains a `quad_id` column (schema version 2), which an older database adds and fills the first time it opens.
