---
"@wazootech/worlds-cloudflare": patch
---

`D1RdfjsStore` has a new method, `matchAny()`, which finds the facts of many subjects or objects together, with about one query for each 1,000 facts. The next `@wazootech/sparql-engine` uses it so that a query that needs a few facts of a large world no longer reads every fact with the same predicate. With today's engine, nothing changes.
