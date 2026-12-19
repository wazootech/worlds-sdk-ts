---
"@wazootech/worlds-postgres": patch
---

Fix every write failing with `cannot call json_to_recordset on a scalar` on a real Postgres server through `postgres` (postgres.js), and filtered searches finding nothing there. Several processes can now open an empty database at the same time. With provenance on, a commit no longer fails with `CommitConflictError` after losing several races. Record times no longer go back when the writers' clocks disagree.
