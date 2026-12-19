---
"@wazootech/worlds-libsql": patch
"@wazootech/worlds-sqlite": patch
---

libSQL can record provenance and keep history: pass `provenance: { enabled: true }` to `createLibsqlWorldsSdk`, and `provenance`, `startHistory`, `stateAt` and `erase` work as they do on D1 and in memory. The records are decided and written in the commit's own batch, with SQL shared through `@wazootech/worlds-sqlite/sql-core`.
