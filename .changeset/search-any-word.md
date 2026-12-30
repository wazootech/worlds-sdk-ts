---
"@wazootech/worlds-sdk": patch
"@wazootech/worlds-sqlite": patch
"@wazootech/worlds-cloudflare": patch
---

Keyword search now finds a text that holds any word of the query, instead of requiring every word. "payment timeout" finds "a timeout may still charge the card", and texts that match more of the query rank higher. In-memory search now matches whole words too, instead of the whole query as one piece of text, and respects `topK` and `minScore`. A query searches for at most 32 distinct words.
