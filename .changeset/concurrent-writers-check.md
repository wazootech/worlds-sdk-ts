---
"@wazootech/worlds-sdk": patch
---

`/testing` adds `checkConcurrentWriters`, `checkHistoryAgrees` and `writeRandomCommits`, which test that a store keeps one true history while several connections write at once. `/rdfjs` adds `planStoredProvenance`, which works out a commit's records inside the store's own transaction.
