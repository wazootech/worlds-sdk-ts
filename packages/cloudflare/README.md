# @wazootech/worlds-cloudflare

[![npm](https://img.shields.io/npm/v/%40wazootech%2Fworlds-cloudflare)](https://www.npmjs.com/package/@wazootech/worlds-cloudflare)
[![npm downloads](https://img.shields.io/npm/dm/%40wazootech%2Fworlds-cloudflare)](https://www.npmjs.com/package/@wazootech/worlds-cloudflare)

Durable backend for the Worlds client
([`@wazootech/worlds-sdk`](https://www.npmjs.com/package/@wazootech/worlds-sdk)) targeting Cloudflare-native
deployments: **D1** first, with optional **Vectorize** (semantic search) and
**Workers AI** (embeddings) integrations.

Its sibling for a local file is
[`@wazootech/worlds-sqlite`](https://github.com/wazootech/worlds-sdk-ts/tree/main/packages/sqlite). The
provider-strategy vocabulary is backend-internal (per the de-escalated seam
decision,
[worlds-sdk-ts#170](https://github.com/wazootech/worlds-sdk-ts/issues/170));
cross-backend interchangeability lives at the `@wazootech/worlds-sdk` `WorldsSdk` seam.

## Status

Active development. The D1 quad store layer ([`D1RdfjsStore`](#exports) +
`D1SchemaBuilder` + miniflare substrate), the keyword search index
(`CloudflareSearchIndex`, FTS5), the SDK factory (`createCloudflareWorldsSdk`),
and the shared parity suite (against `@wazootech/worlds-sdk/memory`'s
`createMemoryWorldsSdk`) are implemented and tested. So is semantic search with
Vectorize: pass `vectorize` and an `embeddingService`. An embedding service for
Workers AI remains planned. The phased plan is
tracked in
[worlds-cloudflare#7](https://github.com/wazootech-archive/worlds-cloudflare/issues/7).

**World scoping with Vectorize.** One Vectorize index is shared by every world,
so `createCloudflareWorldsSdk` requires `worldId` whenever `vectorize` is set
and throws otherwise. Every vector is stored with `world_id` metadata, every
vector query is filtered on it, and vector ids are namespaced per world, so
identical triple text in two worlds never shares a vector
([worlds-cloudflare#41](https://github.com/wazootech-archive/worlds-cloudflare/issues/41)).

**Filters and semantic search.** Vectorize can only filter on `world_id`. When a
search's `include` and `exclude` leave at most 100 chunks of text, the search
reads their vectors by id and scores each one, so it finds the nearest of them.
Otherwise it filters the nearest `candidateCount` chunks of the whole world, and
can miss matches. It also does that when no criterion finds the facts within
5,000 quads, or when the `vectorize` binding has no `getByIds`. Keyword matches
are always filtered first
([worlds-cloudflare#122](https://github.com/wazootech-archive/worlds-cloudflare/issues/122)).

**Vector sync is reported, not swallowed.** A failed vector upsert or
stale-vector delete never fails an import (D1 is the source of truth and keyword
search keeps serving), but it is logged as a structured `[vector-sync]` error
and counted. `CloudflareSearchIndex.reindex()` returns `vectorSync`
(`attempted`, `upserted`, `failedUpserts`, `staleDeleteFailures`, `errors`;
`embeddingFailures` is always 0, kept so report schemas keep parsing), and
rerunning reindex repairs the drift
([worlds-cloudflare#40](https://github.com/wazootech-archive/worlds-cloudflare/issues/40)).

**An embedding failure throws.** Like every `worlds-*` backend, a commit or
reindex whose embedding service fails (or returns vectors of the wrong length)
rejects before anything is written, so the caller can retry. Writes therefore
fail while the embedding service is down; there is no keyword-only fallback and
no stale marker.

**Commit path.** Commits run through the shared `commitSqlPatch` and reindex
through `rebuildSqlSearchIndex` from `@wazootech/worlds-sqlite/sql-core`; this package
only supplies a D1 driver and dialect (`src/cloudflare/commit/`). Differences
from the shared behavior, each forced by the platform or kept for hosted
consumers:

- **Atomicity is bounded by one `batch()` call.** D1's atomic unit is a single
  `batch()`. A commit that fits in one batch under both limits, at most
  `maxWriteBatchSize` statements (default 2,000) and at most `maxBatchWeight`
  estimated serialized bytes (default 16 MiB, `DEFAULT_D1_MAX_BATCH_WEIGHT`), is
  one atomic batch, including its chunk rows, and a failed replace import keeps
  the old graph. A larger commit takes the core's chunked fallback, which fills
  each batch up to both limits: not atomic, a failure removes the quads written
  so far, and a replace import that fails after its wipe leaves an empty graph.
  Each quad costs about two statements (a quad row and a chunk row). By the
  estimate below, an import stays atomic up to about 1,000 quads with 384-dim
  vectors (the count limit binds) and about 640 quads with 1,536-dim vectors
  (the byte budget binds); beyond that it takes the chunked fallback. Raise or
  lower either limit through the `maxWriteBatchSize` and `maxBatchWeight`
  options, mindful of the payload limit below. The default was 100 before the
  first real-D1 measurement (imports of 50 or more quads took the non-atomic
  fallback) and 750 in an unreleased build; this release replaces it with the
  2,000 count plus the byte guard. Cloudflare documents no per-batch statement
  cap (read 2026-11-22,
  <https://developers.cloudflare.com/d1/platform/limits/>): a `db.batch()`
  "counts as a single query" against the 1000 (paid) / 50 (free) queries per
  invocation, the 30 second query duration "also applies to the entire batch
  call", and the 100 bound parameters and 100,000 byte statement length are
  per-statement limits that still apply inside a batch (the lookup chunk size
  stays 100). The binding has one more limit, found by measurement: **the
  Worker-to-D1 RPC rejects a `batch()` whose serialized arguments exceed 32
  MiB**
  (`D1_ERROR: Serialized RPC arguments or return values are limited to
32MiB`).
  It is a byte limit, so the safe statement count depends on row size.
  - **Measured on a real D1 throwaway database, 2026-11-22** (Worker binding,
    `wrangler dev --remote`, the repo's `quads`/`chunks` schema with the 7 quad
    indexes, the chunk index, the FTS5 table and its triggers; one run each, so
    timings are indicative, not statistical). "Mixed" alternates a quad row and
    a chunk row, as an import does; "chunks" is chunk rows only (a reindex).
    Chunk rows carry a float32 BLOB vector and about 200 characters of text.

    | statements | row kind                  | payload (raw) | wall ms (Worker) | result                                |
    | ---------- | ------------------------- | ------------- | ---------------- | ------------------------------------- |
    | 100        | mixed, 384-dim            | 0.11 MB       | 99 (87 on rerun) | ok                                    |
    | 500        | mixed, 384-dim            | 0.57 MB       | 268              | ok                                    |
    | 1,000      | mixed, 384-dim            | 1.1 MB        | 387              | ok                                    |
    | 2,000      | mixed, 384-dim            | 2.3 MB        | 710              | ok                                    |
    | 4,000      | mixed, 384-dim            | 4.6 MB        | 1,411            | ok                                    |
    | 2,000      | chunks, 384-dim           | 4.0 MB        | 1,034            | ok                                    |
    | 3,000      | chunks, 384-dim           | 6.0 MB        | 2,044            | ok                                    |
    | 4,000      | chunks, 384-dim           | 8.0 MB        | 3,243            | ok                                    |
    | 100        | mixed, 1,536-dim          | 0.34 MB       | 121              | ok                                    |
    | 500        | mixed, 1,536-dim          | 1.7 MB        | 391              | ok                                    |
    | 1,000      | mixed, 1,536-dim          | 3.4 MB        | 870              | ok                                    |
    | 2,000      | mixed, 1,536-dim          | 6.9 MB        | 1,425            | ok (about 22.7 MB serialized)         |
    | 4,000      | mixed, 1,536-dim          | 13.8 MB       | n/a              | rejected, 45.3 MB serialized > 32 MiB |
    | 1,000      | chunks, 1,536-dim         | 6.6 MB        | 1,511            | ok                                    |
    | 1,400      | chunks, 1,536-dim         | 9.2 MB        | 1,707            | ok                                    |
    | 1,500      | chunks, 1,536-dim         | 9.9 MB        | 2,584            | ok                                    |
    | 1,510      | chunks, 1,536-dim         | 10.0 MB       | n/a              | rejected, 33.6 MB serialized > 32 MiB |
    | 2,000      | chunks, 1,536-dim (heavy) | 13.2 MB       | n/a              | rejected, 44.5 MB serialized > 32 MiB |

    A 1,536-dim chunk row serializes to about 22 KB (3.6x its raw BLOB bytes),
    so pure heavy-chunk batches top out near 1,500 statements, while 2,000
    statements were accepted at every other measured shape. Time was never the
    constraint: every accepted batch finished in under 3 s against the
    documented 30 s, and D1 reported under 0.6 s of summed SQL time for every
    batch up to 2,000 statements (1.7 s at 4,000 chunk rows). **Atomic
    rollback** was verified on real D1: a batch whose last statement duplicated
    an earlier primary key (after 500, then 2,000 statements, 384-dim and
    1,536-dim) failed with `UNIQUE constraint failed` and left zero rows in
    `quads` and `chunks`; a last statement against a missing table did the same
    (rejected before any row was written).

  - **The byte estimate is an ESTIMATE, calibrated from those points.** The
    commit driver weighs each statement as its SQL text length, 64 bytes of
    overhead, and its bound parameters: strings by UTF-16 code units, BLOBs (the
    float32 vector) at 4 bytes per raw byte (measured about 3.6, rounded up to
    err high), numbers, booleans and null at 8 bytes. It puts a 1,536-dim chunk
    row near 25 KB, a 768-dim one near 13 KB and a 384-dim one near 7 KB, so
    2,000 heavy chunk rows estimate well over 16 MiB and 2,000 mixed 384-dim
    rows do not. The unit tests check that the estimate is not below the
    serialized sizes measured above, using the repo's own statement builders; no
    real D1 call checked the estimator itself. The 16 MiB budget leaves 2x
    headroom under 32 MiB for its error. Both are exported and overridable
    (`d1StatementWeight`, `DEFAULT_D1_MAX_BATCH_WEIGHT`, the `maxBatchWeight`
    option).
  - **This change was not re-verified on a real D1.** The measurements above
    predate the byte budget; the budget, the 2,000 default and the estimator are
    tested on miniflare and with fakes only, and miniflare enforces no 32 MiB
    limit.
  - **Not measured:** the estimator and the 16 MiB budget on a real D1 after
    this change, concurrent writers or load, production latency under realistic
    contention (this was an idle new database from one location, WNAM), batches
    above 4,000 statements of 384-dim rows (the 32 MiB bound suggests about
    6,000 chunk rows of 384 dimensions), chunk text far longer than 200
    characters (a larger `value`/`fts_value` shrinks the safe count), and
    databases with large existing tables. Production batch timing and the
    `Too many API requests by single Worker invocation` limit were not
    exercised.
- **Vectorize is outside D1.** Vectors sync after the D1 write lands, so a
  Vectorize failure is logged drift (above), never a rollback.
- **Deleting a quad leaves its chunk rows** until a reindex or the hosted API's
  orphan cleanup, because those rows are the only record of the Vectorize ids to
  remove.
- **`searchIndexOnImport` defaults to `"incremental"`**, the shared default: an
  import projects chunks and embeds only the quads it writes, so a failed
  embedding throws before anything is written. `"deferred"` (persist quads, then
  rebuild the whole world's index) is an option, not the default. Measured on
  miniflare (worlds-cloudflare#92), `incremental` issues the same number of
  statements and about the same number of `batch()` calls as `deferred`, embeds
  fewer texts when merging into a populated world, and leaves nothing behind
  when embedding fails; `deferred` leaves quads without chunk rows.

This package consumes the shared, driver-free SQL plan layer from
[`@wazootech/worlds-sqlite/sql-core`](https://www.npmjs.com/package/@wazootech/worlds-sqlite) — the FTS5
sanitizer/stopwords, `buildChunkFtsValue`, `buildSearchResultId`, the
`chunks_fts` DDL/triggers emitters, filter-clause helpers, and the keyword
branch plan. The D1-specific pieces stay local: the `chunks` table's `F32_BLOB`
vector column reserved for Vectorize sync, the blob-bind chunk insert, and the
empty-query fallback statement.

## D1 schema rollout

The D1 store creates its canonical schema on an empty database and verifies an
existing canonical schema before serving traffic. It does not migrate older
UID-era tables or preserve their rows. Reset only a D1 that still has those tables;
startup rejects an incompatible schema instead of changing it in place.

The one change made in place is `quads.o_direction`, the base direction of an
RDF 1.2 literal such as `"x"@ar--rtl` (#138). Opening a store adds this nullable
column if the table lacks it. Rows already stored read NULL, which means no
direction, so they read back as before. A directional literal written before the
column existed lost its direction then, and reads back without one.

Setup runs once per database. When every step has succeeded, it is recorded in
`worlds_data_plane_setup`, by setup version and by the options that change the
schema. Opening a store then costs one read, which also checks that the tables,
indexes, triggers and added columns are still there. A setup that stopped halfway
has no record, so the next one finishes it.

`createCloudflareWorldsSdk` also remembers the answer in the isolate, so later
SDKs for the same binding make no setup call. If you wrap the binding for each
request, pass the binding itself as `databaseKey`:

```ts
await createCloudflareWorldsSdk({
  database: metered(env.DB),
  databaseKey: env.DB,
  worldId,
});
```

If the schema changes, raise `D1_SCHEMA_SETUP_VERSION`. A test fails until you do.
Setup only creates what is missing, by name, so give a changed index or trigger a
new name.

**World indexes.** A database that worlds share has four indexes that begin with the
world: `idx_quads_world_object`, `_subject`, `_predicate` and `_graph`. With them, a
match on one of those terms, or on a predicate with an object or subject, reads about
as many rows as it returns. Without them it is correct, but can read the whole world.
Opening a database adds the missing ones only while `quads` has at most 5,000 rows
and the database at most 100 MB, because D1 answers nothing else during a build and
stops one after 30 seconds. For a larger one it logs a warning with the statements.
Run them one at a time when the database is quiet:

```sql
CREATE INDEX IF NOT EXISTS idx_quads_world_object ON quads(world_id, o, p, quad_id);
CREATE INDEX IF NOT EXISTS idx_quads_world_subject ON quads(world_id, s, p, quad_id);
CREATE INDEX IF NOT EXISTS idx_quads_world_predicate ON quads(world_id, p, g, quad_id);
CREATE INDEX IF NOT EXISTS idx_quads_world_graph ON quads(world_id, g, quad_id);
```

Each writes one row per quad, for each quad stored later too. Isolates that are
already running use the indexes less well until they are replaced, for example by a
deploy. So:

- Before dropping an index, deploy a version that doesn't use it. An isolate that
  expects it can read far more than the world without it.
- After a Time Travel restore to before the build, deploy again, for the same reason.
- If the database has no statistics (`sqlite_stat1`), don't run `ANALYZE` or `PRAGMA
optimize`, as Cloudflare suggests. With statistics, queries that are not written for
  the indexes read up to 11.5 times more rows.
- If it has them, send each statement in one batch with `ANALYZE` of that index, in the
  order above. SQLite otherwise prefers the new index, and reads a whole world for
  matches that took 14 rows. Deleting the statistics makes reads slower too. One
  `--command` with both statements is one batch, and two commands are not:

  ```sh
  wrangler d1 execute <database> --remote --command "CREATE INDEX IF NOT EXISTS idx_quads_world_object ON quads(world_id, o, p, quad_id); ANALYZE idx_quads_world_object"
  ```

**Many terms at once.** `D1RdfjsStore.matchAny()` is `match()` with a list of
subjects or objects. It looks up to 1,000 of them up in one query, so that a SPARQL
join doesn't read every fact with a predicate. It reads a term with more facts in
pages. It reads the whole pattern once instead if a shared database lacks the world
indexes, or if other graphs have more than twice as many facts about the terms as
the pattern has.

**Lost tables.** If `quads` or `chunks` is gone but other tables show that it held
facts, opening fails with an error instead of showing an empty world.

**Lost search index.** If `chunks_fts` or one of its triggers is gone, or the oldest
or newest chunk is not in the index, the next open repairs it from `chunks`. Setup also
notices a gap in the middle. A repair covers every world in the database and writes
about one row per chunk (0.14 seconds for 100,000 short chunks in a local D1).

- It is one atomic batch, so a failure changes nothing, and a lost reply is recognized.
- One isolate does it. After a failure the next try is 1 minute later, then 2, 4, 8 and 10.
- Until it is done, facts can be read, and search fails with
  `D1SearchRepairingError`. Each search asks for this with one small query more.
- Writes fail with the same error when `chunks_fts` is gone. When only the triggers
  are missing, writes are accepted, and the repair indexes them.
- D1 runs one query at a time, so reads wait while the repair itself runs.

## Inference (opt-in, experimental)

A world can opt in to OWL 2 RL materialization with
[`@wazootech/reasoner`](https://www.npmjs.com/package/@wazootech/reasoner). It is off by default; a
world that does not set `inference` behaves exactly as before.

```ts
const sdk = await createCloudflareWorldsSdk({
  database: env.DB,
  worldId,
  inference: { enabled: true }, // graphs: "per-graph" (default) | "union"
});
```

- **Storage.** Inferred quads are stored in `quads` with `derived = 1`; asserted
  quads have `derived = 0`. A quad that is both is stored once, as asserted.
  Inferred quads are visible to SPARQL and export like any other. They are not
  chunked for search on commit.
- **Write path.** Each commit loads the world's asserted quads, rebuilds a
  `Reasoner`, then uses `update` to get exactly the inferred rows to remove and
  add, including those that only move to another graph. Removal only ever deletes
  `derived = 1` rows. Retracting an asserted quad that is still entailed keeps
  it as a derived row.
- **Named graphs.** Default `"per-graph"`: entailment sees every graph; an
  inferred quad is listed in the graph(s) that entail it alone, else in
  `https://schema.wazoo.dev/DerivedGraph`. `"union"` lists everything in the
  default graph. Inferred rows that earlier versions stored at that graph's older
  address, `https://wazoo.dev/ns/reasoner#derived`, are also removed when they no
  longer follow.
- **Limits.** The reasoner has no serialize/restore, so every commit costs a
  read and run over all asserted quads. The options below bound that. A commit that
  would exceed one fails with `InferenceSizeGuardError`, and nothing of it is
  written; the error's `limit` and `maximum` say which one. Commits that go
  through `D1RdfjsStore` directly (not the SDK or SPARQL update) do not infer.
  `include`/`exclude` filters narrow the patch, not the reasoning input.

  | Option             |   Default | Bounds                                                           |
  | ------------------ | --------: | ---------------------------------------------------------------- |
  | `maxAssertedQuads` |     8,000 | asserted quads in the world                                      |
  | `maxAssertedBytes` | 2,000,000 | UTF-8 bytes of their terms                                       |
  | `maxDerivedQuads`  |    45,000 | inferred quads, including the reasoner's own                     |
  | `maxDerivedSize`   | 3,000,000 | characters of the inferred quads                                 |
  | `maxWork`          | 4,000,000 | reasoning steps in one commit (three times that when it deletes) |

  With the defaults, the largest worlds measured write and delete in under 96 MB
  of heap, with provenance and SHACL shapes on. A patch that only deletes may
  list twice the inferred quads, because what it took back can move to the
  derived graph. A world with 200 classes, 900 instances (5,200 asserted quads)
  and SHACL shapes infers about 19,000 quads. With more than one graph, each graph
  is also reasoned over alone, which counts toward `maxDerivedQuads` too. Every
  named graph costs about 5,000 steps, so many small graphs reach `maxWork`
  first. The same quads written twice count once.

  A world that is already over a limit refuses deletions too. To make it smaller:
  turn `inference` off for it, delete what it doesn't need, turn `inference` on
  again, and call `backfillInference`.

- **Shared databases.** Before 0.12.0 a world-scoped `quads` table keyed rows by
  `quad_id` alone, so two worlds holding the same triple shared one row (#60).
  Existing databases need `migrations/0002-quads-world-scoped-key.sql`, run
  after `0001`; new databases get the `(world_id, quad_id)` key.
- **Enabling on an existing world.** Add the column with
  `migrations/0001-quads-derived-column.sql` (or start from an empty database).
  Enabling alone does not back-fill: inferred rows appear only for later
  changes. To materialize inference for data already stored, call
  `backfillInference({ database, worldId, inference })`. It runs the reasoner
  once over the asserted quads, adds the inferred rows that are missing, removes
  those that no longer follow, and reports counts and inconsistencies. It is
  idempotent, honors the limits before any write, and never touches asserted
  rows. A run that finds nothing to change writes nothing. Many changes take
  several batches, so after a failure run it again.
  Writes may go on while it runs: when one gets in, it runs again (see
  [Simultaneous writes](#simultaneous-writes)).
- **Inconsistencies.** `backfillInference` returns the reasoner's
  `inconsistencies`; a commit does not report them and they do not block the
  write. SHACL shapes do, and they see inferred quads.

## SHACL shapes

A world can hold its own rules as [SHACL](https://www.w3.org/TR/shacl/) shapes, in
the named graph `https://schema.wazoo.dev/ShapesGraph`. Its older address,
`https://wazoo.dev/ns/worlds#shapes`, works the same: shapes at both are one
shapes graph, and all of them are enforced. Imports and SPARQL updates that would
break them are rejected before anything is written. This is on by default and does
nothing for a world without shapes.

```ts
import { ShaclViolationError } from "@wazootech/worlds-sdk/shacl";

try {
  await sdk.sparql({ query: "INSERT DATA { <urn:bob> a <urn:Person> }" });
} catch (error) {
  if (error instanceof ShaclViolationError) console.log(error.violations);
}
```

- **What is rejected.** Only new violations, so shapes can be added to data that
  already breaks them. The rules of
  [`validateWrite`](https://github.com/wazootech/worlds-sdk-ts/blob/main/ARCHITECTURE.md)
  apply. Shapes that can't be used are refused with `InvalidShapesError`, and so is
  a write that leaves more than 10,000 quads of them, counting both addresses.
- **Who can change shapes.** Anyone who can write to the world. A replace import
  replaces the shapes too.
- **Opting out.** `shacl: { enabled: false }` stores every write unchecked.
- **Inference.** With inference on, the quads a write adds or removes by inference
  are checked with it. Shapes themselves are never inferred.
- **Cost.** A world without shapes pays one indexed read per commit, and the
  validator isn't loaded. Otherwise a check reads the shapes and the facts they
  look at, up to `shacl.maxCheckedFacts` (default 50,000). A write that needs more
  fails with `ShaclLimitError`. In a shared database without the
  [world indexes](#d1-schema-rollout), every write also reads what other worlds have
  at the new address, so build the indexes before you move shapes there.
- **Not checked.** Writes that go through `D1RdfjsStore` directly.
- **Existing databases.** Opening a world in a database that worlds share adds the
  small index `idx_quads_shapes`, which holds the older address only. No migration is
  needed.

## Simultaneous writes

SHACL checks and inference read the world before they write, and D1 has no
transaction that could hold both. So each world's writes are counted in the
`world_versions` table. If another write got in between, the commit writes nothing
and is planned again, with the other write in view.

- **Which worlds.** Those with shapes or inference. Other worlds only check that no
  shapes have appeared, and their writes don't hold each other up.
- **Giving up.** After 8 attempts the write fails with `ConcurrentWriteError`. With
  inference, the attempts together may take three times `maxWork`, so a commit close
  to that limit gives up sooner.
  Nothing was written, so it can be sent again.
- **Cost.** One more row written per commit, and one more small read when inference
  is on or the write adds shapes. Writes sent together to a world with shapes or
  inference follow one another: 16 at once had a median of 1.2 to 1.9 seconds in a
  local `worlds-api`, instead of 0.4 to 0.5.
- **Large commits.** One that doesn't fit in a batch checks only before its first
  batch. A write between its batches can still break a shape with it or leave an
  inferred fact wrong.
- **Backfills.** `backfillInference` starts to write only if nothing was
  written since it read the world, and each of its later batches counts as a write.
  If the count at the end isn't its own, another write got in, and it runs again.
  After 8 attempts it fails with `ConcurrentWriteError`.
- **Not covered.** Writes that go through `D1RdfjsStore` directly.
- **Existing databases.** Opening a world adds the table. No migration is needed.
  Writes from an older version aren't counted, so update every writer.

## Provenance (opt-in)

A world can keep a record of when each quad was written or removed, by what, from
what source, and what it replaced. It is off by default.

```ts
const sdk = await createCloudflareWorldsSdk({
  database: env.DB,
  worldId,
  provenance: { enabled: true },
});
await sdk.import({ source, provenance: { writer: "agent-1", source: "feed" } });
const { results } = await sdk.provenance({ subject });
```

- **Storage.** Records live in a `provenance` table beside `quads`, keyed by quad
  hash. They hold no quad content, so they show that a quad was removed, not what
  it said. Opening a world with the option on creates the table if it is missing;
  no migration is needed.
- **What is recorded.** Only real changes. Importing quads the world already holds
  adds nothing, where the SDK's in-memory store records every insertion again.
  Quads written before the option was on have no records, and none are made up.
- **Atomicity.** Records are written in the same D1 batch as their quads, and
  decided there, so overlapping writes of one fact leave the records that writes
  one after the other would. A commit too large for one batch is not atomic, with
  or without provenance. Its records go first, and if it fails partway, its cleanup
  corrects them. If another write to the same facts runs between its batches, a
  record can be missing or written twice. If the cleanup fails too, the records can
  name facts that were never stored.
- **Writers.** Imports and SPARQL updates both take `provenance`:
  `sdk.sparql({ query, provenance: { writer } })`. Without it they are recorded
  with a time only. Inferred quads have no records. Writes that go
  through `D1RdfjsStore` directly, or through an SDK without the option, are not
  recorded.
- **Cost.** Measured on miniflare with 1,000 and 10,000 short quads: 2 more rows
  written per new quad (11 instead of 9) and about 230 bytes per record. A
  replace import also reads the world twice in its batch.
- **Deletion.** `purgeWorld` removes a world's records. A replace import keeps
  them.

## Patterns in SPARQL

`REGEX` and `REPLACE` take patterns written like JavaScript's regular expressions.
They run on [`re2js`](https://www.npmjs.com/package/re2js), so the time a match
takes follows the length of the text.

- Look-ahead, look-behind, back-references and very large patterns are not
  supported. A query that uses one fails with an error that names the pattern.
- `\s` matches a space, tab or line break, and not a non-breaking space. An emoji
  counts as one character.

## Install

```sh
npm install @wazootech/worlds-cloudflare
```

Use it in a Worker that has a [D1](https://developers.cloudflare.com/d1/) database
bound as `DB` and the `nodejs_compat` flag, because the SDK uses `node:events`:

```jsonc
// wrangler.jsonc
{
  "name": "my-worker",
  "main": "src/index.ts",
  "compatibility_date": "2026-07-01",
  "compatibility_flags": ["nodejs_compat"],
  "d1_databases": [
    { "binding": "DB", "database_name": "my-worlds", "database_id": "<id>" },
  ],
}
```

```ts
// src/index.ts
import { createCloudflareWorldsSdk } from "@wazootech/worlds-cloudflare";

export default {
  async fetch(_request: Request, env: { DB: D1Database }): Promise<Response> {
    const sdk = await createCloudflareWorldsSdk({
      database: env.DB,
      worldId: "world-1",
    });
    await sdk.import({
      source: {
        kind: "serialized",
        contentType: "text/turtle",
        data: `<http://example.com/alice> <http://example.com/bio> "Explores caves" .`,
      },
    });
    return Response.json(await sdk.search({ query: "caves" }));
  },
};
```

It also works in a Durable Object. The package imports nothing that only Workers
have, so it loads on Node.js 22.13 or newer, Bun and Deno too, for tests with a D1
database from [miniflare](https://developers.cloudflare.com/workers/testing/miniflare/).

Versions up to 0.15.5 were published on JSR as `@worlds/cloudflare`. Only the name,
the registry and the license changed: every import path and export is the same, and
so is the database. Move every Wazoo package in an app at once, because an app that
mixes old and new names loads two copies of the SPARQL engine, and two copies can
merge unrelated blank nodes in stored data.

## Exports

| Export           | Role                                                                      |
| ---------------- | ------------------------------------------------------------------------- |
| `.`              | Root barrel: `createCloudflareWorldsSdk`, `D1RdfjsStore`, `D1QuadStore`   |
| `./quad-store`   | `D1QuadStore` (import/export/transaction over D1)                         |
| `./search-index` | `CloudflareSearchIndex`, `D1SearchIndexProjector`, `D1SearchQueryBuilder` |
| `./rdfjs-store`  | `D1RdfjsStore` (RDF/JS Store over D1)                                     |
| `./schema`       | `D1SchemaBuilder` (idempotent D1 DDL: quads, chunks, FTS5 + triggers)     |

## Local examples

After `bun install` and `bun run build` at the repository root, run either
example from this folder. Both use
Miniflare for a temporary D1 database and need no Cloudflare account.

- [Hello world](examples/hello-world/main.ts) writes two names to D1 and
  reads them in alphabetical order with SPARQL. Run `bun run example:hello-world`.
- [Hybrid search](examples/hybrid-search/main.ts) imports three triples and
  searches for `bike`. D1 finds `mountain bike` by keyword. An in-memory
  Vectorize stand-in uses toy embeddings to find `road bicycle` too. SPARQL
  then identifies the rider. Run `bun run example:hybrid-search`.

To run the examples with Deno, from this folder:

```sh
deno run --allow-all examples/hello-world/main.ts
deno run --allow-all examples/hybrid-search/main.ts
```

## Development

At the repository root, `bun install` sets up and `bun run ci` runs every check
on the source. `bun run build && bun run check:package` builds the npm packages,
installs each in an empty project, and uses it on Node.js, Bun and Deno, which must all be on your
PATH, and in a Worker. Everything runs on your machine, without a Cloudflare
account. CI runs both on Linux, and the package check on Windows too.

## Releases

This package releases with the rest of the Worlds core at one shared version;
see [Releases](../sdk/README.md#releases).
Versions before 0.16.0 were published from the old `wazootech-archive/worlds-cloudflare` repository.

## License

[MIT](LICENSE). Versions up to 0.15.5, on JSR, are WTFPL.
