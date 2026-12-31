# @wazootech/worlds-cloudflare

## 0.16.16

### Patch Changes

- c3d94aa: D1 multi-term lookups can now resume inside a term instead of reading its facts again. This reduces queries and rows read when matching many subjects or objects across all graphs in a standalone database or a shared database with world indexes.
- 3d1ed41: The packages now need `@wazootech/sparql-engine` 0.6.1 or later. Some queries return different results with it, such as those with invalid numbers, relative IRIs or annotations: read its [release notes](https://github.com/wazootech/sparql-engine/blob/main/CHANGELOG.md) and check a copy of your data first. If your app installs the engine itself, move it to 0.6.1 in the same step, so that only one copy is loaded.
- Updated dependencies [3d1ed41]
- Updated dependencies [0ed69d5]
  - @wazootech/worlds-sdk@0.16.16
  - @wazootech/worlds-sqlite@0.16.16

## 0.16.15

### Patch Changes

- e3ba1db: `backfillInference` writes only the inferred facts that are missing and removes only those that no longer follow. Before, it deleted and wrote all of them again. A run that finds nothing to change writes nothing. The `derivedRemoved` of its report now counts only facts that no longer follow, so it is 0 for such a run.
- 0d98414: `D1RdfjsStore.matchAny()` no longer reads far more than it needs when other graphs of a world hold many facts about the same subjects or objects. It compares the two with short counts, and reads that graph's facts instead if that is cheaper.
- f332e83: `D1RdfjsStore` has a new method, `matchAny()`, which finds the facts of many subjects or objects together, with about one query for each 1,000 facts. The next `@wazootech/sparql-engine` uses it so that a query that needs a few facts of a large world no longer reads every fact with the same predicate. With today's engine, nothing changes.
- 9d23163: `D1RdfjsStore` has a new method, `readsNarrowly()`. It tells a SPARQL engine whether several small matches cost less than one read of the whole world: `true` when a database that worlds share has the four world indexes, and `false` without them or in a database of its own. It sends no query, and engines that don't know the method work as before.
- 5748b74: Keyword search now finds a text that holds any word of the query, instead of requiring every word. "payment timeout" finds "a timeout may still charge the card", and texts that match more of the query rank higher. In-memory search now matches whole words too, instead of the whole query as one piece of text, and respects `topK` and `minScore`. A query searches for at most 32 distinct words.
- Updated dependencies [5748b74]
- Updated dependencies [2ba7936]
  - @wazootech/worlds-sdk@0.16.15
  - @wazootech/worlds-sqlite@0.16.15

## 0.16.14

### Patch Changes

- 5893946: `SHAPES_GRAPH` is now <https://schema.wazoo.dev/ShapesGraph>, and facts that only several graphs together entail are stored in <https://schema.wazoo.dev/DerivedGraph>. Shapes and inferred facts at the older addresses still work. Update every app that shares a database to 0.16.13 or later first: earlier versions don't check shapes at the new address, and don't remove inferred facts from it.
- Updated dependencies [5893946]
  - @wazootech/worlds-sdk@0.16.14
  - @wazootech/worlds-sqlite@0.16.14

## 0.16.13

### Patch Changes

- 826f5a0: SHACL shapes at `https://schema.wazoo.dev/ShapesGraph` are enforced like those at `https://wazoo.dev/ns/worlds#shapes`, and together with them. The new `SHAPES_GRAPHS` export lists both addresses. Inferred facts stored at `https://schema.wazoo.dev/DerivedGraph` are removed when they no longer follow, like those at `https://wazoo.dev/ns/reasoner#derived`. The older addresses are still the ones written.
- Updated dependencies [826f5a0]
  - @wazootech/worlds-sdk@0.16.13
  - @wazootech/worlds-sqlite@0.16.13

## 0.16.12

### Patch Changes

- 9a154a2: In a D1 database that worlds share, a match by graph, predicate, object or subject, or by predicate with one of the last two, no longer reads the whole world to find a few quads. A whole quad is looked up by its id, also without new indexes. The rest needs four new indexes. Opening a database adds them if `quads` has at most 5,000 rows and the database at most 100 MB. For a larger one, it logs the statements to run by hand; until then, matches read what they did before.
- @wazootech/worlds-sdk@0.16.12
  - @wazootech/worlds-sqlite@0.16.12

## 0.16.11

### Patch Changes

- ef7ac5d: A failed repair of a lost search index no longer blocks the database. Facts stay readable, search and writes say that the index is being rebuilt, and the next try comes after 1 minute instead of 10. An index that an older version created without filling it is now noticed.
- @wazootech/worlds-sdk@0.16.11
  - @wazootech/worlds-sqlite@0.16.11

## 0.16.10

### Patch Changes

- 1a1f73e: Set up a D1 database once. Opening a world used to repeat the whole setup, about 47 calls. It now makes one read, and none once the isolate has seen the database. Pass `databaseKey` if you wrap the binding for each request. A setup that stopped halfway is now finished by the next one instead of refused. A database that lost its `quads` or `chunks` table is still refused, and a lost search index is rebuilt.
- @wazootech/worlds-sdk@0.16.10
  - @wazootech/worlds-sqlite@0.16.10

## 0.16.9

### Patch Changes

- 68e0bc9: Worlds with `embeddingModels` write the first model's vector to `chunks.vector` again. worlds-api uses that column to find the chunks whose vectors its cleanup deletes; 0.16.8 left it empty for these worlds.
- @wazootech/worlds-sdk@0.16.9
  - @wazootech/worlds-sqlite@0.16.9

## 0.16.8

### Patch Changes

- da2c95b: Cloudflare worlds take `embeddingModels`: every model's vectors share the one Vectorize index, padded with zeros to its width (`vectorizeDimensions`, default 1536) and kept apart by a `model_key` metadata tag and id suffix. Search picks models with `model` or `models` and fuses the lists by rank; deletes and reindex cover every model. Worlds configured with `embeddingService` are unchanged. Filtering on `model_key` needs a Vectorize metadata index on it.
- Updated dependencies [83ae8ed]
- Updated dependencies [a5cae0e]
  - @wazootech/worlds-sdk@0.16.8
  - @wazootech/worlds-sqlite@0.16.8

## 0.16.7

### Patch Changes

- Updated dependencies
  - @wazootech/worlds-sdk@0.16.7
  - @wazootech/worlds-sqlite@0.16.7

## 0.16.6

### Patch Changes

- aee1691: Vector search no longer returns the text of a deleted fact. Its vector can stay in Vectorize for a while, or longer when deleting it fails, so search now checks that D1 still stores the fact.
- @wazootech/worlds-sdk@0.16.6
  - @wazootech/worlds-sqlite@0.16.6

## 0.16.5

### Patch Changes

- f867d71: Looking up a subject or an object reads about as many D1 rows as it returns, not every quad in the world, when an index finds it within one page (1,000 rows). Larger matches are read as before, plus at most one page of work.
- 60f467c: Keyword search no longer returns the text of a deleted fact. Its search row can stay until vector cleanup runs, so search now checks that the fact is still stored.
- 88b87bf: Hybrid search ranks keyword and vector results on one scale. Before, a weak keyword match almost always came before the best vector match. Every hybrid result is now scored by its ranks with `scoreType: "rrf"`, and a result found by only one of the two searches scores at most 0.5, so check any `minScore` above that.
- @wazootech/worlds-sdk@0.16.5
  - @wazootech/worlds-sqlite@0.16.5

## 0.16.4

### Patch Changes

- Updated dependencies [37eefa7]
- Updated dependencies [4ddaa86]
- Updated dependencies [22a37a1]
- Updated dependencies [d4af0a6]
- Updated dependencies [ff7eaca]
  - @wazootech/worlds-sdk@0.16.4
  - @wazootech/worlds-sqlite@0.16.4

## 0.16.3

### Patch Changes

- Updated dependencies [1479fc8]
  - @wazootech/worlds-sdk@0.16.3
  - @wazootech/worlds-sqlite@0.16.3

## 0.16.2

### Patch Changes

- e7c4229: Provenance is now off in every store unless the SDK is created with `provenance: { enabled: true }`, including `createMemoryWorldsSdk`, `RdfjsQuadStore` and `createIndexeddbWorldsSdk`. While it is off, `provenance()` rejects with "Provenance is not configured." and every history call with "History is not configured: turn on provenance."; IndexedDB history now survives reopening the database.
- 792b8ce: A provenance record's time is now never earlier than the record before it, so record times follow the order commits were written even when a commit waits on chunking or embedding after it was planned.
- Updated dependencies [0940f5f]
- Updated dependencies [0940f5f]
- Updated dependencies [d57d64c]
- Updated dependencies [792b8ce]
- Updated dependencies [e7c4229]
- Updated dependencies [2fb6779]
  - @wazootech/worlds-sdk@0.16.2
  - @wazootech/worlds-sqlite@0.16.2

## 0.16.1

### Patch Changes

- e0060bf: `@wazootech/worlds-sdk/search-index` exports `DEFAULT_VECTOR_DIMENSIONS` (1536), and every store uses it. `createLibsqlWorldsSdk` now defaults to it instead of 32 for a new database; a database whose chunks table already exists keeps that table's width. The SDK's `buildChunkFtsValue` now returns only the literal text, as every store indexes, and `DEFAULT_LABEL_PREDICATES`, `resolveLabelPredicates` and `BuildChunkFtsValueOptions` are deprecated.
- 5b779c6: Every store's `match()` and `removeMatches()` now return one stream class, `AsyncQuadStream` from `@wazootech/worlds-sdk/rdfjs`, which replaces `D1QuadStream` and the SQLite `MemoryStream`. A Postgres stream destroyed by a listener no longer reads another page, and SQLite streams now start on the first listener like the others instead of reading synchronously. In pull mode a stream buffers at most 16 unread quads before it stops reading, except IndexedDB, whose cursor cannot pause.
- 9f33b5e: `@wazootech/worlds-sdk/search-index` now exports `FTS_STOPWORDS`, `queryWords` and `cosineSimilarity`, and every store uses them and the SDK's `buildSearchResultId` (now synchronous everywhere) and `DEFAULT_RRF_K`. IndexedDB keyword search now drops "please" like the SQL stores, and a query of only stopwords searches all its words instead of finding nothing; `cosineSimilarity` from `@wazootech/worlds-indexeddb` and `@wazootech/tools` now throws on vectors of different lengths instead of returning 0 or comparing a prefix; IndexedDB search skips chunks embedded at another width, and `EntityResolver` compares names when two embeddings differ in width.
- Updated dependencies [1f21a69]
- Updated dependencies [e0060bf]
- Updated dependencies [fc25266]
- Updated dependencies [5b779c6]
- Updated dependencies [9f33b5e]
  - @wazootech/worlds-sqlite@0.16.1
  - @wazootech/worlds-sdk@0.16.1

## 0.16.0

### Minor Changes

- The Worlds core now releases from one repository at one version. The SDK, its
  tools and its storage packages (SQLite, libSQL, IndexedDB, Postgres and
  Cloudflare) are all 0.16.0 and are tested together before each release, so any
  set of them at the same version works together. Upgrade them together.

### Patch Changes

- Updated dependencies [3953846]
- Updated dependencies
  - @wazootech/worlds-sdk@0.16.0
  - @wazootech/worlds-sqlite@0.16.0
