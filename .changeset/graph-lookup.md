---
"@wazootech/worlds-cloudflare": patch
---

In a D1 database that worlds share, a match by graph, predicate, object or subject no longer reads the whole world to find a few quads. This needs four new indexes. Opening a database adds them if `quads` has at most 5,000 rows. For a larger table, it logs the statements to run by hand; until then, matches read what they did before.
