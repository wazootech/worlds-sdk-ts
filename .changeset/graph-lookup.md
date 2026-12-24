---
"@wazootech/worlds-cloudflare": patch
---

In a D1 database that worlds share, a match by graph, predicate, object or subject, or by predicate with one of the last two, no longer reads the whole world to find a few quads. A whole quad is looked up by its id, also without new indexes. The rest needs four new indexes. Opening a database adds them if `quads` has at most 5,000 rows and the database at most 100 MB. For a larger one, it logs the statements to run by hand; until then, matches read what they did before.
