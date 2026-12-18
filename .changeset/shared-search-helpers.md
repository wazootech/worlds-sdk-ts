---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-indexeddb": patch
"@wazootech/tools": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-libsql": patch
"@wazootech/worlds-cloudflare": patch
---

`@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.
