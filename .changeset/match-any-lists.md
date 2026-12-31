---
"@wazootech/worlds-cloudflare": patch
---

`matchAny()` with a large batch of terms takes far less time in D1. The queries and the rows they read stay the same.
