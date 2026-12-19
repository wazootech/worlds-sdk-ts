---
"@wazootech/worlds-indexeddb": patch
---

Fix provenance records and past states going wrong when several tabs write one database at once: a commit's records are now worked out inside its own write transaction. An open tab no longer blocks a later release from upgrading the database. Record times no longer go back when the writers' clocks disagree.
