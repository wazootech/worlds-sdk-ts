---
"@wazootech/worlds-postgres": patch
---

Postgres can keep durable provenance and history: pass `provenance: { enabled: true }` to `createPostgresWorldsSdk`, and each commit records what it changed in the same transaction as its quads. `PostgresRdfjsStore.addQuad` and `removeQuad` now commit like any other write, so they also update search chunks.
