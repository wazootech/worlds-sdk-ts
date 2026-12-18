---
"@wazootech/worlds-postgres": patch
---

Postgres can keep durable provenance and history: pass `provenance: { enabled: true }` to `createPostgresWorldsSdk`, and each commit records what it changed in the same transaction as its quads.
