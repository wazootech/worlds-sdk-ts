---
"@wazootech/worlds-sdk": patch
---

`@wazootech/worlds-sdk/testing` adds `checkConcurrentWriters`, `checkHistoryAgrees` and `writeRandomCommits`, which test that a store keeps one true history while several connections write at once.
