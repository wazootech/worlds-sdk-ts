---
"@wazootech/worlds-cloudflare": patch
---

A provenance record's time is now never earlier than the record before it, so record times follow the order commits were written even when a commit waits on chunking or embedding after it was planned.
